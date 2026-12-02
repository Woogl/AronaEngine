// 게임 썸네일 생성 + 브라우저 결정론 확인: dist/thumbs/<id>.png (`npm run build` 다음에 `npm run thumbs`).
//   썸네일: game.json thumbnail 이 없으면 게임 첫 화면, { bot, seed, seconds } 면 봇 플레이 화면을 Chromium(WebGPU) 캔버스에서 찍고,
//   { image } 면 게임 폴더의 thumbnail.png 를 복사한다. 샘플(games/sample/)과 커뮤니티(games/community/) 게임 모두.
//   결정론: 썸네일 계획 + 봇마다 긴 플레이(replayPlans)를 Chromium(그리며)·Firefox(시뮬레이션만)에서 재생해,
//   끝 해시가 헤드리스(Node)와 셋 다 같은지 본다. 하나라도 다르면 실패. 찍은 썸네일이 빈 화면(tools/frame-stats.ts)이어도 실패.
// 처음 한 번: npx playwright install chromium firefox
import { copyFileSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { gameFolders } from "../engine/test/game-dirs.ts";
import { replayPlans, thumbnailPlan, type ThumbnailPlan } from "../engine/sim/thumbnail.ts";
import type { GameModule } from "../engine/test/contract.ts";
import type { Browser } from "playwright";
import { launchBrowser, openReplay, type Replay } from "./browser-replay.ts";
import { blankReason, frameStats } from "./frame-stats.ts";

const folders = gameFolders().filter((g) => !process.argv[2] || g.id === process.argv[2]);
if (process.argv[2] && !folders.length) throw new Error(`게임 "${process.argv[2]}" 가 games/<분류>/ 에 없다`);
if (!process.argv[2]) rmSync("dist/thumbs", { recursive: true, force: true }); // 지운/이름 바꾼 게임의 옛 썸네일 제거
mkdirSync("dist/thumbs", { recursive: true });
/** 썸네일이 빈 화면이 아니게 될 때까지 기다리는 최대 시간 */
const FIRST_FRAME_MS = 10_000;
/** 해시만 보는 재생의 창 크기 */
const HASH_VIEW = { width: 640, height: 480 };
const browser = await launchBrowser();
let firefox: Browser | undefined;

/** 계획을 브라우저에서 재생해 해시를 비교한다. 결과 문자열이 없으면 통과. shoot 은 페이지를 닫기 전에 부른다 */
async function check(b: Browser, name: string, id: string, plan: ThumbnailPlan, shoot?: (r: Replay) => Promise<void>): Promise<string | undefined> {
  // 썸네일을 찍는 재생만 큰 창으로, 해시만 보는 재생은 작은 창으로 (그리기는 그대로 하되 CI 의 소프트웨어 GPU 가 덜 느리게)
  const r = await openReplay(b, id, plan.seed, shoot ? {} : { view: HASH_VIEW });
  await r.play(plan.inputs);
  const hash = await r.hash();
  await shoot?.(r);
  await r.page.close();
  if (hash !== plan.hash) return `${name} 해시 ${hash} ≠ Node ${plan.hash}`;
  if (r.errors.length) return `${name}: ${r.errors.join(" ")}`;
}

// 실패해도 브라우저를 반드시 닫는다 (남은 브라우저가 CPU·메모리·소리를 쓰지 않게)
let failed = false;
try {
  firefox = await launchBrowser("firefox");
  for (const { id, dir } of folders) {
    const out = `dist/thumbs/${id}.png`;
    const game = (await import(`../${dir}/index.ts`)) as GameModule;
    if (!existsSync(`dist/${id}.html`)) throw new Error(`dist/${id}.html 없음: 먼저 npm run build`);
    const problems: string[] = [];
    const image = game.def.thumbnail?.image;
    let from: string;
    if (image) {
      copyFileSync(`${dir}/${image}`, out);
      from = `${dir}/${image} 복사`;
    } else {
      const plan = thumbnailPlan(game.def, game.systems, game.bots);
      from = plan.bot ? `봇 ${plan.bot} 시드 ${plan.seed} ${plan.inputs.length}틱` : "첫 화면";
      const shoot = async (r: Replay) => {
        // 첫 화면(0틱)은 첫 프레임이 화면에 오르기 전에 찍힐 수 있다 (CI 의 소프트웨어 WebGPU 는 첫 그리기가 느리고 readback 출력은 비동기).
        // 그래서 빈 화면이 아닐 때까지 FIRST_FRAME_MS 동안 다시 찍는다. 그때까지 빈 화면이면 실패
        let blank: string | undefined;
        for (const start = performance.now(); ; ) {
          await r.page.waitForTimeout(100);
          blank = blankReason(await frameStats(r.page, await r.page.locator("canvas").screenshot({ path: out })));
          if (!blank || performance.now() - start > FIRST_FRAME_MS) break;
        }
        if (blank) problems.push(`썸네일 ${blank}`);
      };
      problems.push(...[await check(browser, "Chromium", id, plan, shoot), await check(firefox, "Firefox", id, plan)].filter((p) => p !== undefined).map((p) => `썸네일 ${p}`));
    }
    const plans = replayPlans(game.def, game.systems, game.bots);
    for (const plan of plans) {
      for (const [name, b] of [["Chromium", browser], ["Firefox", firefox]] as const) {
        const p = await check(b, name, id, plan);
        if (p) problems.push(`봇 ${plan.bot}: ${p}`);
      }
    }
    failed ||= problems.length > 0;
    const bots = plans.map((p) => `${p.bot} ${p.inputs.length}틱`).join(", ");
    console.log(`${out} (${from}; ${problems.length ? `실패: ${problems.join(" / ")}` : "해시 Node·Chromium·Firefox 일치"}: 시드 1 ${bots})`);
  }
} finally {
  await Promise.allSettled([browser.close(), firefox?.close()]);
}
if (failed) process.exit(1);
