// 브라우저 렌더 벤치 (`npm run bench:render`): 스프라이트 수별 실제 브라우저 프레임 속도. 실제 GPU 가 있는 PC 에서 돌려 ROADMAP M3 완료 기준을 잰다.
//   npm run bench:render            기본 크기들 (1000·5000·10000·20000), 크기마다 5초
//   npm run bench:render -- 5000    그 크기만
//   npm run bench:render -- --3d    3D 장면 (입체 n 개, 기본 크기 5000·20000·50000). 목표 (ROADMAP W1): 입체 50,000개가 60fps
// 목표 (ROADMAP M3): 스프라이트 5,000개가 60fps. 게임과 같은 길(boot: step → buildFrame → WebGPU)로 그리고 requestAnimationFrame 간격을 잰다.
// Windows·macOS 는 창을 띄워 실제 GPU 로 재고, 리눅스(CI·클라우드)는 소프트웨어 GPU 라 숫자만 보여 주고 판정하지 않는다.
// 창을 띄울 때는 수직 동기와 프레임 속도 제한을 꺼서 모니터 주사율이 아니라 엔진이 낼 수 있는 속도를 잰다.
// 판정은 60fps 한 프레임 시간(16.7ms)을 넘긴 프레임 수로 한다: 60fps 로 잰 프레임 수의 1% (5초에 3개) 까지만 봐준다.
// rAF 간격은 브라우저가 프레임을 내보낸 속도이고 GPU 가 그리기를 끝낸 때를 직접 재지는 않는다.
// 처음 한 번: npx playwright install chromium
import { build } from "esbuild";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { launchBrowser } from "./browser-replay.ts";

const TARGET_FPS = 60;
const UNIT = process.argv.includes("--3d") ? "입체" : "스프라이트";
const SECONDS = 5;
const WARMUP_MS = 1000; // 처음 1초는 버린다 (셰이더·아틀라스 준비, JIT)

interface BenchWindow {
  __raf: (cb: FrameRequestCallback) => number;
  __cpu: number[];
  __engine?: { renderer(): string; dump(): { entities: unknown[] } };
}

/** 정렬된 값의 p 분위 (0..1) */
const quantile = (sorted: number[], p: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? 0;

const args = process.argv.slice(2);
const is3d = args.includes("--3d");
const given = args.filter((a) => !a.startsWith("--")).map(Number);
const sizes = given.length ? given : is3d ? [5000, 20000, 50000] : [1000, 5000, 10000, 20000];
if (sizes.some((n) => !Number.isInteger(n) || n <= 0)) throw new Error("크기는 양의 정수: npm run bench:render -- 5000");

mkdirSync("dist/bench", { recursive: true }); // dist/*.html (게임 목록·스모크 대상) 밖에 둔다
const out = await build({
  stdin: {
    contents: `import { boot } from "./engine/browser/browser.ts";
import { builtinSystems } from "./engine/sim/systems.ts";
import { renderBenchDef, renderBench3dDef } from "./tools/bench-render-def.ts";
const q = new URLSearchParams(location.search);
boot((q.has("3d") ? renderBench3dDef : renderBenchDef)(Number(q.get("n"))), builtinSystems, { seed: 1 });`,
    resolveDir: resolve("."),
    loader: "ts",
  },
  bundle: true,
  minify: true,
  format: "iife",
  write: false,
  target: "es2022",
});
writeFileSync(
  "dist/bench/render.html",
  `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>렌더 벤치</title>
<style>html,body{margin:0;height:100%;background:#020617;display:flex;align-items:center;justify-content:center}</style></head>
<body><script>${out.outputFiles[0].text.replace(/<\/script/g, "<\\/script")}</script></body></html>`,
);

const headless = process.platform === "linux";
const present = process.env.ARONA_PRESENT ?? (headless ? "&present=readback" : "");
const TIMEOUT_MS = WARMUP_MS + SECONDS * 1000 + 10000; // 창이 최소화·잠금되면 프레임이 오지 않는다: 기다리지 않고 실패
// 수직 동기를 켜 두면 60Hz 가 안 되는 모니터에서는 엔진이 빨라도 목표에 닿지 못한다
const browser = await launchBrowser("chromium", headless, headless ? [] : ["--disable-gpu-vsync", "--disable-frame-rate-limit"]);
const SLOW_MS = 1000 / TARGET_FPS;
const SLOW_ALLOWED = Math.floor(SECONDS * TARGET_FPS * 0.01);
const rows: { sprites: number; fps: number; low1: number; slow: number; cpuMs: number; cpuP99: number }[] = [];
let gpu = "";
let software = false;
// 실패해도 브라우저를 반드시 닫는다
try {
  for (const n of sizes) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    // 엔진의 프레임 콜백이 쓴 시간(틱 + 그리기 목록 + WebGPU 명령)을 잰다. 재는 쪽은 원래 함수(__raf)를 써서 섞이지 않는다
    await page.addInitScript(() => {
      const w = window as unknown as BenchWindow;
      const raf = window.requestAnimationFrame.bind(window);
      w.__raf = raf;
      w.__cpu = [];
      window.requestAnimationFrame = (cb) =>
        raf((t) => {
          const t0 = performance.now();
          cb(t);
          w.__cpu.push(performance.now() - t0);
        });
    });
    await page.goto("file://" + resolve("dist/bench/render.html") + `?n=${n}` + (is3d ? "&3d" : "") + present);
    await page.waitForFunction(() => {
      const e = (window as unknown as BenchWindow).__engine;
      return !!e && e.renderer() !== "pending";
    });
    const info = await page.evaluate(async () => {
      const e = (window as unknown as BenchWindow).__engine!;
      const adapter = await navigator.gpu?.requestAdapter();
      const i = adapter?.info;
      return {
        renderer: e.renderer(),
        entities: e.dump().entities.length,
        gpu: i ? [i.vendor, i.architecture, i.device, i.description].filter(Boolean).join(" ") : "",
        // 소프트웨어 어댑터 표시는 브라우저 버전에 따라 adapter 또는 adapter.info 에 있다
        fallback: [adapter, i].some((o) => !!o && "isFallbackAdapter" in o && o.isFallbackAdapter === true),
      };
    });
    if (info.renderer !== "webgpu") throw new Error(`렌더러가 ${info.renderer} 다 (WebGPU 를 쓸 수 없다)\n${errors.join("\n")}`);
    const expected = n + (is3d ? 1 : 0); // 3D 장면은 바닥 판 하나가 더 있다
    if (info.entities !== expected) throw new Error(`엔티티 ${info.entities}개 (기대 ${expected}개)`);
    gpu = info.gpu;
    software = info.fallback || /swiftshader|llvmpipe|software|basic render/i.test(info.gpu);
    const judged = !headless && !software; // 헤드리스(readback 출력)는 그리기가 프레임 간격에 드러나지 않는다
    const m = await page.evaluate(
      ({ ms, warm, timeout }) =>
        new Promise<{ gaps: number[]; cpu: number[]; hidden: boolean }>((done, fail) => {
          const w = window as unknown as BenchWindow;
          const gaps: number[] = [];
          let first = 0, start = 0, last = 0;
          let hidden = document.visibilityState !== "visible";
          document.addEventListener("visibilitychange", () => void (hidden = true));
          setTimeout(() => fail(new Error("프레임이 오지 않는다 (창이 최소화되었거나 화면이 잠겼다)")), timeout);
          const f = (now: number) => {
            if (!start) {
              first ||= now; // 준비 시간은 재기 시작한 때부터 센다 (페이지 로드부터가 아니다)
              if (now - first < warm) return void w.__raf(f);
              start = last = now;
              w.__cpu.length = 0;
              return void w.__raf(f);
            }
            gaps.push(now - last);
            last = now;
            if (now - start < ms) w.__raf(f);
            else done({ gaps, cpu: w.__cpu.slice(), hidden });
          };
          w.__raf(f);
        }),
      { ms: SECONDS * 1000, warm: WARMUP_MS, timeout: TIMEOUT_MS },
    );
    await page.close();
    if (errors.length) throw new Error(`${UNIT} ${n}개: ${errors.join("\n")}`);
    if (m.hidden) throw new Error("재는 동안 창이 가려졌다 (탭 전환·최소화). 창을 보이게 두고 다시 돌린다");
    const total = m.gaps.reduce((a, b) => a + b, 0);
    const gaps = m.gaps.slice().sort((a, b) => a - b), cpu = m.cpu.slice().sort((a, b) => a - b);
    const row = {
      sprites: n,
      fps: (m.gaps.length * 1000) / total,
      low1: 1000 / quantile(gaps, 0.99), // 느린 1% 경계 프레임의 속도
      slow: m.gaps.filter((g) => g > SLOW_MS).length, // 60fps 한 프레임 시간을 넘긴 프레임 수
      cpuMs: cpu.reduce((a, b) => a + b, 0) / Math.max(1, cpu.length),
      cpuP99: quantile(cpu, 0.99),
    };
    rows.push(row);
    // 주사율 제한 없이 재면 프레임이 많아 평균과 분위수가 끊김을 가린다: 느린 프레임 수로 판정. 판정은 알림용이라 종료 코드는 늘 0
    const verdict = !judged ? "" : row.slow <= SLOW_ALLOWED ? " ✓" : ` ✗ (${SLOW_MS.toFixed(1)}ms 넘긴 프레임이 ${SLOW_ALLOWED}개보다 많다)`;
    console.log(
      `${String(n).padStart(6)} ${UNIT}: ${row.fps.toFixed(1)} fps (느린 1%: ${row.low1.toFixed(1)} fps, ${SLOW_MS.toFixed(1)}ms 넘긴 프레임 ${row.slow}개), 프레임당 CPU ${row.cpuMs.toFixed(2)} ms (p99 ${row.cpuP99.toFixed(2)} ms)${verdict}`,
    );
  }
} finally {
  await browser.close();
}
console.log(`GPU: ${gpu || "알 수 없음"}${software || headless ? " (소프트웨어 GPU·헤드리스: 판정하지 않는다. 실제 GPU 가 있는 PC 에서 돌린다)" : ""}`);
console.log(JSON.stringify({ scene: is3d ? "3d" : "2d", gpu, software, headless, platform: process.platform, rows }));
