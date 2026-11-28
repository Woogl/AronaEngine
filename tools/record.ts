// 봇 플레이 녹화: dist/records/<id>.gif (`npm run build` 다음에). 사람이 나중에 보는 용도라 CI·검사 루프에는 넣지 않는다.
//   npm run record -- <game> [--bot <이름>] [--seed 1] [--seconds 10] [--fps 20] [--scale 1] [--out 파일.gif]
//   봇 입력을 헤드리스로 만들고, 실제 브라우저(WebGPU)에서 같은 입력을 재생하며 프레임마다 캔버스를 찍어 GIF 로 묶는다.
//   끝 상태 해시가 헤드리스와 다르면 실패. 봇이 판을 먼저 끝내면 거기서 멈추고, 마지막 화면은 늘 2초 보여 준다.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { chromium } from "playwright";
import { runHeadless } from "../engine/sim/headless.ts";
import { thumbnailBot } from "../engine/sim/thumbnail.ts";
import type { GameModule } from "../engine/test/contract.ts";
import { decodePng, encodeGif, type Rgba } from "./gif.ts";

interface EngineApi {
  pause(): void;
  mute(): void;
  clearSave(): void;
  reset(seed: number): void;
  step(n: number, actions: string[]): unknown;
  hash(): string;
  renderer(): string;
}
type EngineWindow = Window & { __engine?: EngineApi };

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    bot: { type: "string" },
    seed: { type: "string", default: "1" },
    seconds: { type: "string", default: "10" },
    fps: { type: "string", default: "20" },
    scale: { type: "string", default: "1" },
    out: { type: "string" },
  },
});
const id = positionals[0];
if (!id) throw new Error("사용법: npm run record -- <game> [--bot <이름>] [--seed 1] [--seconds 10] [--fps 20] [--scale 1] [--out 파일.gif]");
if (!existsSync(`dist/${id}.html`)) throw new Error(`dist/${id}.html 없음: 먼저 npm run build`);
const game = (await import(`../games/${id}/index.ts`)) as GameModule;
const bot = values.bot ?? thumbnailBot(game.def, game.bots);
if (!bot || !game.bots[bot]) throw new Error(`없는 봇 "${bot}" (가능: ${Object.keys(game.bots).join(", ")})`);
const seed = Number(values.seed);
const fps = Number(values.fps);
if (!Number.isInteger(seed)) throw new Error(`--seed: 정수 필요 (${values.seed})`);
for (const k of ["fps", "seconds", "scale"] as const) if (!(Number(values[k]) > 0)) throw new Error(`--${k}: 양수 필요 (${values[k]})`);
const ticksPerFrame = Math.max(1, Math.round(game.def.tickRate / fps));
const delay = Math.round((100 * ticksPerFrame) / game.def.tickRate); // GIF 시간 단위는 1/100초
const run = runHeadless(game.def, game.systems, { seed, maxTicks: Math.round(Number(values.seconds) * game.def.tickRate), policy: game.bots[bot] });
const inputs = run.replay.inputs;
const out = values.out ?? `dist/records/${id}.gif`;

const channel = process.env.RUON_BROWSER ?? (process.platform === "win32" ? "msedge" : undefined); // thumbnails.ts 와 같은 브라우저 선택
const present = process.env.RUON_PRESENT ?? (process.platform === "linux" ? "&present=readback" : "");
const browser = await chromium.launch({ args: ["--enable-unsafe-webgpu"], ...(channel ? { channel } : {}) });
const frames: Rgba[] = [];
const delays: number[] = [];
const errors: string[] = [];
let hash = "";
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1200 }, deviceScaleFactor: Number(values.scale) });
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto("file://" + resolve(`dist/${id}.html`) + `?seed=${seed}` + present);
  await page.waitForFunction(() => !!(window as EngineWindow).__engine && (window as EngineWindow).__engine!.renderer() !== "pending");
  const kind = await page.evaluate(() => (window as EngineWindow).__engine!.renderer());
  if (kind !== "webgpu") throw new Error(`렌더러 ${kind} (WebGPU 를 쓸 수 없다)`);
  await page.evaluate((s) => {
    const e = (window as EngineWindow).__engine!;
    e.pause();
    e.mute();
    e.clearSave();
    e.reset(s);
  }, seed);
  const canvas = page.locator("canvas");
  const capture = async (ms: number) => {
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))); // 그린 프레임이 화면에 올라가게
    frames.push(decodePng(await canvas.screenshot()));
    delays.push(ms);
  };
  await capture(delay);
  for (let t = 0; t < inputs.length; t += ticksPerFrame) {
    await page.evaluate((chunk) => {
      const e = (window as EngineWindow).__engine!;
      for (const a of chunk) e.step(1, a);
    }, inputs.slice(t, t + ticksPerFrame));
    await capture(t + ticksPerFrame >= inputs.length ? 200 : delay);
  }
  hash = await page.evaluate(() => (window as EngineWindow).__engine!.hash());
  await page.close();
} finally {
  await browser.close();
}
if (hash !== run.hash) errors.push(`해시 ${hash} ≠ 헤드리스 ${run.hash}`);
mkdirSync(dirname(out), { recursive: true });
const gif = encodeGif(frames, delays);
writeFileSync(out, gif);
const { width, height } = frames[0];
console.log(`${out} (봇 ${bot}, 시드 ${seed}, ${(inputs.length / game.def.tickRate).toFixed(1)}초 ${run.status}, ${frames.length}프레임 ${width}x${height}, ${(gif.length / 1024).toFixed(0)}KB)`);
if (errors.length) {
  console.error("녹화 실패: " + errors.join("\n"));
  process.exit(1);
}
