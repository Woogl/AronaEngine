// 실제 브라우저(Chromium)에서 빌드 결과를 열어 __engine API로 조작하고 스크린샷을 남긴다.
//   node tools/browser-smoke.mjs dodge
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright"); // 처음 한 번: npx playwright install chromium
import { resolve } from "node:path";
const game = process.argv[2] ?? "dodge";
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 520, height: 680 } });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
await page.goto("file://" + resolve(`dist/${game}.html`) + "?seed=42");
await page.waitForFunction(() => window.__engine);
const r = await page.evaluate(() => {
  const e = window.__engine;
  e.pause();
  e.reset(42);
  e.mute();
  // 게임별 기본 입력: 오른쪽으로 이동 후 점프 (없는 액션 이름은 무시됨)
  e.step(100, ["right"]);
  e.step(8, ["right", "jump"]);
  const s = e.getState();
  return { tick: s.tick, status: s.status, vars: s.vars, entities: s.entities.length, hash: e.hash() };
});
await page.screenshot({ path: `dist/${game}-smoke.png` });
console.log(JSON.stringify({ ...r, errors }));
await browser.close();
