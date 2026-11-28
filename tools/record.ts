// 봇 플레이 녹화: dist/records/<id>.gif (`npm run build` 다음에). 사람이 나중에 보는 용도라 CI·검사 루프에는 넣지 않는다.
//   npm run record -- <game> [--bot <이름>] [--seed 1] [--seconds 10] [--fps 20] [--scale 1] [--out 파일.gif]
//   봇 입력을 헤드리스로 만들고, 실제 브라우저(WebGPU)에서 같은 입력을 재생하며 프레임마다 캔버스를 찍어 GIF 로 묶는다.
//   끝 상태 해시가 헤드리스와 다르면 실패. 봇이 판을 먼저 끝내면 거기서 멈추고, 마지막 화면은 늘 2초 보여 준다.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { parseArgs } from "node:util";
import { runHeadless } from "../engine/sim/headless.ts";
import { thumbnailBot } from "../engine/sim/thumbnail.ts";
import type { GameModule } from "../engine/test/contract.ts";
import { launchBrowser, openReplay } from "./browser-replay.ts";
import { decodePng, encodeGif, type Rgba } from "./gif.ts";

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

const browser = await launchBrowser();
const frames: Rgba[] = [];
const delays: number[] = [];
let errors: string[] = [];
let hash = "";
try {
  const replay = await openReplay(browser, id, seed, Number(values.scale));
  errors = replay.errors;
  if (errors.length) throw new Error(errors.join("\n"));
  const canvas = replay.page.locator("canvas");
  const capture = async (ms: number) => {
    frames.push(decodePng(await canvas.screenshot()));
    delays.push(ms);
  };
  await replay.play([]);
  await capture(delay);
  for (let t = 0; t < inputs.length; t += ticksPerFrame) {
    await replay.play(inputs.slice(t, t + ticksPerFrame));
    await capture(t + ticksPerFrame >= inputs.length ? 200 : delay);
  }
  hash = await replay.hash();
  await replay.page.close();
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
