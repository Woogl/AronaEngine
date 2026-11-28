// 게임 썸네일 생성: dist/thumbs/<id>.png (`npm run build` 다음에 `npm run thumbs`).
//   game.json thumbnail.image 가 있으면 games/<id>/thumbnail.png 를 복사하고,
//   없으면 봇이 플레이한 입력(thumbnailPlan)을 실제 브라우저에서 재생해 캔버스를 찍는다. 헤드리스와 해시가 다르면 실패.
// 처음 한 번: npx playwright install chromium
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { thumbnailPlan } from "../engine/sim/thumbnail.ts";
import type { GameModule } from "../engine/test/contract.ts";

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

const games = process.argv[2] ? [process.argv[2]] : readdirSync("games").filter((g) => existsSync(`games/${g}/game.json`));
if (!process.argv[2]) rmSync("dist/thumbs", { recursive: true, force: true }); // 지운/이름 바꾼 게임의 옛 썸네일 제거
mkdirSync("dist/thumbs", { recursive: true });
// 렌더러는 WebGPU 하나: Windows 는 설치된 Edge, 리눅스(CI)는 Playwright Chromium 의 소프트웨어 WebGPU (browser-smoke.mjs 와 같음)
const channel = process.env.RUON_BROWSER ?? (process.platform === "win32" ? "msedge" : undefined);
// 리눅스(CI) 헤드리스의 소프트웨어 GPU 는 WebGPU 캔버스 출력에서 장치를 잃는다 → 출력만 픽셀 읽기로 (browser-smoke.mjs 와 같음)
const present = process.env.RUON_PRESENT ?? (process.platform === "linux" ? "&present=readback" : "");
const browser = await chromium.launch({ args: ["--enable-unsafe-webgpu"], ...(channel ? { channel } : {}) });
// 실패해도 브라우저를 반드시 닫는다 (남은 브라우저가 CPU·메모리·소리를 쓰지 않게)
let failed = false;
try {
for (const id of games) {
  const out = `dist/thumbs/${id}.png`;
  const game = (await import(`../games/${id}/index.ts`)) as GameModule;
  if (game.def.thumbnail.image) {
    copyFileSync(`games/${id}/${game.def.thumbnail.image}`, out);
    console.log(`${out} (games/${id}/${game.def.thumbnail.image} 복사)`);
    continue;
  }
  if (!existsSync(`dist/${id}.html`)) throw new Error(`dist/${id}.html 없음: 먼저 npm run build`);
  const plan = thumbnailPlan(game.def, game.systems, game.bots);
  const page = await browser.newPage({ viewport: { width: 1600, height: 1200 } });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text())); // WebGPU 검증 오류는 콘솔에만 나온다
  await page.goto("file://" + resolve(`dist/${id}.html`) + `?seed=${plan.seed}` + present);
  await page.waitForFunction(() => !!(window as EngineWindow).__engine && (window as EngineWindow).__engine!.renderer() !== "pending");
  const hash = await page.evaluate(({ seed, inputs }) => {
    const e = (window as EngineWindow).__engine!;
    e.pause();
    e.mute();
    e.clearSave();
    e.reset(seed);
    for (const input of inputs) e.step(1, input);
    return e.hash();
  }, plan);
  await page.waitForTimeout(100); // 마지막 프레임이 화면에 올라가게
  await page.locator("canvas").screenshot({ path: out });
  const kind = await page.evaluate(() => (window as EngineWindow).__engine!.renderer());
  if (kind !== "webgpu") errors.push(`렌더러 ${kind} (WebGPU 를 쓸 수 없다)`);
  await page.close();
  const ok = hash === plan.hash && errors.length === 0;
  failed ||= !ok;
  console.log(`${out} (봇 ${plan.bot}, 시드 ${plan.seed}, ${plan.inputs.length}틱${ok ? "" : `, 실패: 해시 ${hash} ≠ 헤드리스 ${plan.hash} ${errors.join(" ")}`})`);
}
} finally {
  await browser.close();
}
if (failed) process.exit(1);
