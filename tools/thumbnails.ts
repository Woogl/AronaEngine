// 게임 썸네일 생성 + 브라우저 결정론 확인: dist/thumbs/<id>.png (`npm run build` 다음에 `npm run thumbs`).
//   게임마다 봇이 플레이한 입력(thumbnailPlan)을 Chromium(WebGPU 로 그림)과 Firefox(시뮬레이션만)에서 재생해,
//   끝 해시가 헤드리스(Node)와 셋 다 같은지 본다. 하나라도 다르면 실패.
//   game.json thumbnail.image 가 있으면 games/<id>/thumbnail.png 를 복사하고, 없으면 Chromium 캔버스를 찍는다.
// 처음 한 번: npx playwright install chromium firefox
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { thumbnailPlan } from "../engine/sim/thumbnail.ts";
import type { GameModule } from "../engine/test/contract.ts";
import type { Browser } from "playwright";
import { launchBrowser, openReplay } from "./browser-replay.ts";

const games = process.argv[2] ? [process.argv[2]] : readdirSync("games").filter((g) => existsSync(`games/${g}/game.json`));
if (!process.argv[2]) rmSync("dist/thumbs", { recursive: true, force: true }); // 지운/이름 바꾼 게임의 옛 썸네일 제거
mkdirSync("dist/thumbs", { recursive: true });
const browser = await launchBrowser();
let firefox: Browser | undefined;
// 실패해도 브라우저를 반드시 닫는다 (남은 브라우저가 CPU·메모리·소리를 쓰지 않게)
let failed = false;
try {
firefox = await launchBrowser("firefox");
for (const id of games) {
  const out = `dist/thumbs/${id}.png`;
  const game = (await import(`../games/${id}/index.ts`)) as GameModule;
  if (!existsSync(`dist/${id}.html`)) throw new Error(`dist/${id}.html 없음: 먼저 npm run build`);
  const plan = thumbnailPlan(game.def, game.systems, game.bots);
  const replay = await openReplay(browser, id, plan.seed);
  await replay.play(plan.inputs);
  const hash = await replay.hash();
  if (game.def.thumbnail.image) copyFileSync(`games/${id}/${game.def.thumbnail.image}`, out);
  else {
    await replay.page.waitForTimeout(100); // 리눅스 readback 출력은 비동기라 한 장만 찍는 썸네일은 여유를 더 둔다
    await replay.page.locator("canvas").screenshot({ path: out });
  }
  const errors = replay.errors;
  await replay.page.close();
  const ff = await openReplay(firefox, id, plan.seed);
  await ff.play(plan.inputs);
  const ffHash = await ff.hash();
  errors.push(...ff.errors.map((e) => `Firefox: ${e}`));
  await ff.page.close();
  const ok = hash === plan.hash && ffHash === plan.hash && errors.length === 0;
  failed ||= !ok;
  const from = game.def.thumbnail.image ? `games/${id}/${game.def.thumbnail.image} 복사, ` : "";
  const result = ok ? `해시 ${plan.hash} = Node·Chromium·Firefox` : `실패: Node ${plan.hash} · Chromium ${hash} · Firefox ${ffHash} ${errors.join(" ")}`;
  console.log(`${out} (${from}봇 ${plan.bot}, 시드 ${plan.seed}, ${plan.inputs.length}틱, ${result})`);
}
} finally {
  await Promise.allSettled([browser.close(), firefox?.close()]);
}
if (failed) process.exit(1);
