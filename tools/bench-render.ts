// 브라우저 렌더 벤치 (`npm run bench:render`): 스프라이트 수별 실제 브라우저 프레임 속도. 실제 GPU 가 있는 PC 에서 돌려 ROADMAP M3 완료 기준을 잰다.
//   npm run bench:render            기본 크기들 (1000·5000·10000·20000), 크기마다 5초
//   npm run bench:render -- 5000    그 크기만
// 목표 (ROADMAP M3): 스프라이트 5,000개가 60fps. 게임과 같은 길(boot: step → buildFrame → WebGPU)로 그리고 requestAnimationFrame 간격을 잰다.
// Windows·macOS 는 창을 띄워(실제 GPU·수직 동기) 재고, 리눅스(CI·클라우드)는 소프트웨어 GPU 라 숫자만 보여 주고 판정하지 않는다.
// 처음 한 번: npx playwright install chromium
import { build } from "esbuild";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { launchBrowser } from "./browser-replay.ts";

const TARGET_FPS = 60;
const SECONDS = 5;
const WARMUP_MS = 1000; // 처음 1초는 버린다 (셰이더·아틀라스 준비, JIT)

interface BenchWindow {
  __raf: (cb: FrameRequestCallback) => number;
  __cpu: number[];
  __engine?: { renderer(): string; dump(): { entities: unknown[] } };
}

/** 정렬된 값의 p 분위 (0..1) */
const quantile = (sorted: number[], p: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] ?? 0;

const sizes = process.argv[2] ? [Number(process.argv[2])] : [1000, 5000, 10000, 20000];
if (sizes.some((n) => !Number.isInteger(n) || n <= 0)) throw new Error("크기는 양의 정수: npm run bench:render -- 5000");

mkdirSync("dist/bench", { recursive: true }); // dist/*.html (게임 목록·스모크 대상) 밖에 둔다
const out = await build({
  stdin: {
    contents: `import { boot } from "./engine/browser/browser.ts";
import { builtinSystems } from "./engine/sim/systems.ts";
import { renderBenchDef } from "./tools/bench-render-def.ts";
boot(renderBenchDef(Number(new URLSearchParams(location.search).get("n"))), builtinSystems, { seed: 1 });`,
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
const browser = await launchBrowser("chromium", headless);
const rows: { sprites: number; fps: number; low1: number; cpuMs: number; cpuP99: number }[] = [];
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
    await page.goto("file://" + resolve("dist/bench/render.html") + `?n=${n}` + present);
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
        fallback: !!i && "isFallbackAdapter" in i && i.isFallbackAdapter === true,
      };
    });
    if (info.renderer !== "webgpu") throw new Error(`렌더러가 ${info.renderer} 다 (WebGPU 를 쓸 수 없다)\n${errors.join("\n")}`);
    if (info.entities !== n) throw new Error(`엔티티 ${info.entities}개 (기대 ${n}개)`);
    gpu = info.gpu;
    software = info.fallback || /swiftshader|llvmpipe|software|basic render/i.test(info.gpu);
    const m = await page.evaluate(
      ({ ms, warm }) =>
        new Promise<{ gaps: number[]; cpu: number[] }>((done) => {
          const w = window as unknown as BenchWindow;
          const gaps: number[] = [];
          let start = 0, last = 0;
          const f = (now: number) => {
            if (!start) {
              if (now < warm) return void w.__raf(f);
              start = last = now;
              w.__cpu.length = 0;
              return void w.__raf(f);
            }
            gaps.push(now - last);
            last = now;
            if (now - start < ms) w.__raf(f);
            else done({ gaps, cpu: w.__cpu.slice() });
          };
          w.__raf(f);
        }),
      { ms: SECONDS * 1000, warm: WARMUP_MS },
    );
    await page.close();
    if (errors.length) throw new Error(`스프라이트 ${n}개: ${errors.join("\n")}`);
    const total = m.gaps.reduce((a, b) => a + b, 0);
    const gaps = m.gaps.slice().sort((a, b) => a - b), cpu = m.cpu.slice().sort((a, b) => a - b);
    const row = {
      sprites: n,
      fps: (m.gaps.length * 1000) / total,
      low1: 1000 / quantile(gaps, 0.99), // 가장 느린 1% 프레임의 속도
      cpuMs: cpu.reduce((a, b) => a + b, 0) / Math.max(1, cpu.length),
      cpuP99: quantile(cpu, 0.99),
    };
    rows.push(row);
    const verdict = software ? "" : row.fps >= TARGET_FPS - 1 ? " ✓" : ` ✗ (${TARGET_FPS}fps 미만)`;
    console.log(
      `${String(n).padStart(6)} 스프라이트: ${row.fps.toFixed(1)} fps (느린 1%: ${row.low1.toFixed(1)} fps), 프레임당 CPU ${row.cpuMs.toFixed(2)} ms (p99 ${row.cpuP99.toFixed(2)} ms)${verdict}`,
    );
  }
} finally {
  await browser.close();
}
console.log(`GPU: ${gpu || "알 수 없음"}${software ? " (소프트웨어 GPU: 판정하지 않는다. 실제 GPU 가 있는 PC 에서 돌린다)" : ""}`);
console.log(JSON.stringify({ gpu, software, platform: process.platform, rows }));
