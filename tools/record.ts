// 봇 플레이 녹화: dist/records/<id>.webm (소리 포함) 또는 --gif (`npm run build` 다음에). 사람이 나중에 보는 용도라 CI·검사 루프에는 넣지 않는다.
//   npm run record -- <game> [--bot <이름>] [--seed 1] [--seconds 10] [--gif [--fps 20]] [--scale 1] [--out 파일]
//   봇 입력을 헤드리스로 만들고, 실제 브라우저(WebGPU)에서 같은 입력을 재생한다. 끝 상태 해시가 헤드리스와 다르면 실패.
//   WebM: 실시간 속도로 틱마다 재생하며 브라우저 MediaRecorder 로 캔버스 + 게임 소리(효과음·음악)를 담는다.
//   GIF: 프레임마다 멈춰 캔버스를 찍어 묶는다 (소리 없음, PR 미리보기용). 봇이 판을 먼저 끝내면 거기서 멈추고, 마지막 화면은 2초 보여 준다.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { parseArgs } from "node:util";
import { runHeadless } from "../engine/sim/headless.ts";
import { thumbnailBot } from "../engine/sim/thumbnail.ts";
import type { GameModule } from "../engine/test/contract.ts";
import { launchBrowser, openReplay, type EngineWindow, type Replay } from "./browser-replay.ts";
import { decodePng, encodeGif, type Rgba } from "./gif.ts";
import { gameFolder } from "../engine/test/game-dirs.ts";

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    bot: { type: "string" },
    seed: { type: "string", default: "1" },
    seconds: { type: "string", default: "10" },
    gif: { type: "boolean", default: false },
    fps: { type: "string", default: "20" },
    scale: { type: "string", default: "1" },
    out: { type: "string" },
  },
});
const id = positionals[0];
if (!id) throw new Error("사용법: npm run record -- <game> [--bot <이름>] [--seed 1] [--seconds 10] [--gif [--fps 20]] [--scale 1] [--out 파일]");
if (!existsSync(`dist/${id}.html`)) throw new Error(`dist/${id}.html 없음: 먼저 npm run build`);
const folder = gameFolder(id);
if (!folder) throw new Error(`게임 "${id}" 가 games/·community/ 에 없다`);
const game = (await import(`../${folder.dir}/index.ts`)) as GameModule;
const bot = values.bot ?? thumbnailBot(game.def, game.bots);
if (!bot || !game.bots[bot]) throw new Error(`없는 봇 "${bot}" (가능: ${Object.keys(game.bots).join(", ")})`);
const seed = Number(values.seed);
if (!Number.isInteger(seed)) throw new Error(`--seed: 정수 필요 (${values.seed})`);
for (const k of ["fps", "seconds", "scale"] as const) if (!(Number(values[k]) > 0)) throw new Error(`--${k}: 양수 필요 (${values[k]})`);
const run = runHeadless(game.def, game.systems, { seed, maxTicks: Math.round(Number(values.seconds) * game.def.tickRate), policy: game.bots[bot] });
const inputs = run.replay.inputs;
const out = values.out ?? `dist/records/${id}.${values.gif ? "gif" : "webm"}`;
const holdMs = 2000;

/** 프레임마다 멈춰 찍은 GIF. 1/100초 단위라 fps 는 tickRate 를 나눠 떨어지는 값이 정확하다 */
async function recordGif(replay: Replay): Promise<{ bytes: Uint8Array; note: string }> {
  const ticksPerFrame = Math.max(1, Math.round(game.def.tickRate / Number(values.fps)));
  const delay = Math.round((100 * ticksPerFrame) / game.def.tickRate);
  const frames: Rgba[] = [];
  const delays: number[] = [];
  const canvas = replay.page.locator("canvas");
  const capture = async (cs: number) => {
    frames.push(decodePng(await canvas.screenshot()));
    delays.push(cs);
  };
  await replay.play([]);
  await capture(delay);
  for (let t = 0; t < inputs.length; t += ticksPerFrame) {
    await replay.play(inputs.slice(t, t + ticksPerFrame));
    await capture(t + ticksPerFrame >= inputs.length ? holdMs / 10 : delay);
  }
  return { bytes: encodeGif(frames, delays), note: `${frames.length}프레임 ${frames[0].width}x${frames[0].height}` };
}

/** 실시간 재생을 MediaRecorder 로 담은 WebM (화면 + 소리) */
async function recordWebm(replay: Replay): Promise<{ bytes: Uint8Array; note: string }> {
  const r = await replay.page.evaluate(
    async ({ inputs, tickMs, holdMs }) => {
      const e = (window as EngineWindow).__engine!;
      const canvas = document.querySelector("canvas")!;
      const stream = canvas.captureStream();
      for (const t of e.audioStream().getAudioTracks()) stream.addTrack(t);
      const mimeType = ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"].find((m) => MediaRecorder.isTypeSupported(m));
      if (!mimeType) throw new Error("이 브라우저의 MediaRecorder 는 WebM 을 만들 수 없다");
      const rec = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 6_000_000 });
      const chunks: Blob[] = [];
      rec.ondataavailable = (ev) => chunks.push(ev.data);
      const stopped = new Promise((ok) => (rec.onstop = ok));
      const wait = (ms: number) => new Promise((ok) => setTimeout(ok, Math.max(0, ms)));
      rec.start();
      e.step(0, []); // 첫 화면
      await wait(300);
      const t0 = performance.now();
      for (let i = 0; i < inputs.length; i++) {
        await wait(t0 + i * tickMs - performance.now()); // 실시간 속도: 늦으면 따라잡고, 빠르면 기다린다
        e.step(1, inputs[i]);
      }
      await wait(holdMs);
      rec.stop();
      await stopped;
      const u = new Uint8Array(await new Blob(chunks).arrayBuffer());
      let s = "";
      for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
      return { b64: btoa(s), mimeType, audio: stream.getAudioTracks().length > 0 };
    },
    { inputs, tickMs: 1000 / game.def.tickRate, holdMs },
  );
  return { bytes: Buffer.from(r.b64, "base64"), note: `${r.mimeType}${r.audio ? "" : ", 소리 없음"}` };
}

const browser = await launchBrowser();
let errors: string[] = [];
let hash = "";
let result: { bytes: Uint8Array; note: string } | undefined;
try {
  const replay = await openReplay(browser, id, seed, { scale: Number(values.scale), sound: !values.gif });
  errors = replay.errors;
  if (errors.length) throw new Error(errors.join("\n"));
  result = values.gif ? await recordGif(replay) : await recordWebm(replay);
  await replay.shown();
  hash = await replay.hash();
  await replay.page.close();
} finally {
  await browser.close();
}
if (hash !== run.hash) errors.push(`해시 ${hash} ≠ 헤드리스 ${run.hash}`);
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, result.bytes);
console.log(`${out} (봇 ${bot}, 시드 ${seed}, ${(inputs.length / game.def.tickRate).toFixed(1)}초 ${run.status}, ${result.note}, ${(result.bytes.length / 1024).toFixed(0)}KB)`);
if (errors.length) {
  console.error("녹화 실패: " + errors.join("\n"));
  process.exit(1);
}
