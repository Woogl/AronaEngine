// 온라인 스모크: 브라우저 두 쪽이 실제 방 화면으로 초대 코드·응답 코드를 주고받아 WebRTC 로 이어지고, 같은 판을 같은 State 로 도는지 확인한다.
//   node tools/online-smoke.mjs barrage
// 확인하는 것: 방 만들기·참가하기 화면, 틀린 코드 거부, 연결, 다시 시작, 둘 다 같은 판 시작(1번·2번), 2번의 입력이 1번 화면에 닿음, 확정된 틱의 해시가 두 쪽에서 같음, 페이지 오류 없음
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright");
import { resolve } from "node:path";
const game = process.argv[2] ?? "barrage";
const channel = process.env.ARONA_BROWSER ?? (process.platform === "win32" ? "msedge" : undefined);
const present = process.env.ARONA_PRESENT ?? (process.platform === "linux" ? "&present=readback" : "");
const extraArgs = (process.env.ARONA_BROWSER_ARGS ?? "").split(" ").filter(Boolean);
const browser = await chromium.launch({ args: ["--enable-unsafe-webgpu", ...extraArgs], ...(channel ? { channel } : {}) });
const errors = [];
const checks = {};
let result;
try {
  const open = async (name) => {
    const page = await browser.newPage({ viewport: { width: 520, height: 680 } });
    page.on("pageerror", (e) => errors.push(`${name}: ${e}`));
    page.on("console", (m) => m.type() === "error" && errors.push(`${name}: ${m.text()}`));
    await page.goto("file://" + resolve(`dist/${game}.html`) + "?seed=42" + present);
    await page.waitForFunction(() => window.__engine && window.__engine.renderer() !== "pending");
    await page.evaluate(() => window.__engine.mute());
    return page;
  };
  const [host, guest] = [await open("host"), await open("guest")];
  const def = await host.evaluate(() => ({ online: window.__engine.def.online, actions: window.__engine.def.actions }));
  if (!def.online) throw new Error(`${game}: game.json 에 online 이 없다`);
  const key = (action) => ((k) => (k === " " ? "Space" : k))(def.actions[action].keys[0]);
  // 1) 방 화면: 온라인 액션을 누르면 뜬다 (타이틀에서)
  for (const page of [host, guest]) {
    await page.keyboard.press(key("online"), { delay: 60 });
    await page.waitForSelector("#arona-online");
  }
  checks.lobby = true;
  // 2) 코드 주고받기: 방을 만든 쪽의 초대 코드 → 참가한 쪽의 응답 코드 → 방을 만든 쪽이 넣는다
  const mine = (page) => page.waitForFunction(() => document.querySelector('#arona-online [data-code="mine"]')?.value || undefined).then((h) => h.jsonValue());
  await host.click('#arona-online [data-act="host"]');
  const invite = await mine(host);
  await guest.click('#arona-online [data-act="join"]');
  await guest.fill('#arona-online [data-code="theirs"]', "ARONA1-nonsense");
  await guest.click('#arona-online [data-act="reply"]');
  await guest.waitForFunction(() => document.querySelector("#arona-online [data-status]")?.textContent);
  checks.badCode = await guest.evaluate(() => !document.querySelector('#arona-online [data-code="mine"]').value);
  await guest.fill('#arona-online [data-code="theirs"]', invite);
  await guest.click('#arona-online [data-act="reply"]');
  const answer = await mine(guest);
  checks.codes = invite.startsWith("ARONA1-") && answer.startsWith("ARONA1-") && invite.length < 2000;
  await host.fill('#arona-online [data-code="theirs"]', answer);
  await host.click('#arona-online [data-act="connect"]');
  // 3) 이어지면 방 화면이 닫히고 둘 다 온라인 판이다 (방을 만든 쪽이 1번)
  for (const page of [host, guest]) await page.waitForFunction(() => window.__engine.online()?.round === 1 && !document.querySelector("#arona-online"), undefined, { timeout: 20000 });
  const seats = [await host.evaluate(() => window.__engine.online().local), await guest.evaluate(() => window.__engine.online().local)];
  checks.seats = seats.join() === "1,2";
  // 4) 같은 판: 1번이 시작하고, 2번이 자기 시작 키로 끼어든다 (2번의 입력이 1번 화면에 닿는다)
  for (const page of [host, guest]) await page.waitForFunction(() => window.__engine.getState().sceneTick > 40); // 시작 화면의 sceneChange afterTicks 를 틱으로 기다린다 (느린 CI 에서도)
  const scene = (page) => page.evaluate(() => window.__engine.getState().scene);
  const before = await scene(host);
  await host.keyboard.press(key("start"), { delay: 80 });
  await guest.waitForFunction((s) => window.__engine.getState().scene !== s, before);
  checks.started = (await scene(host)) === (await scene(guest));
  const joined = () => window.__engine.getState().players.map((p) => Object.values(p.vars).join());
  const solo = await host.evaluate(joined);
  await guest.keyboard.down(key("start"));
  await guest.keyboard.down(def.actions.left.keys[0]);
  await host.waitForFunction((was) => window.__engine.getState().players[1] && Object.values(window.__engine.getState().players[1].vars).join() !== was, solo[1]);
  await guest.keyboard.up(key("start"));
  checks.guestInput = true;
  // 5) 확정된 틱의 해시가 두 쪽에서 같다 (60틱마다 하나씩: 둘 다 가진 가장 늦은 틱)
  await host.waitForFunction(() => Object.keys(window.__engine.online().hashes).length >= 2, undefined, { timeout: 20000 });
  await guest.keyboard.up(def.actions.left.keys[0]);
  await host.waitForTimeout(1500);
  const [a, b] = await Promise.all([host.evaluate(() => window.__engine.online()), guest.evaluate(() => window.__engine.online())]);
  if (!a || !b) throw new Error("온라인 판이 끊겼다: " + (await host.evaluate(() => document.querySelector("#arona-online-note")?.textContent)));
  const common = Object.keys(a.hashes).filter((t) => t in b.hashes).map(Number).sort((x, y) => y - x)[0];
  checks.sameHash = common > 0 && a.hashes[common] === b.hashes[common];
  checks.advancing = a.tick > 120 && b.tick > 120 && Math.abs(a.tick - b.tick) <= 30; // 두 쪽을 따로 읽는 사이의 차이까지 (반 초)
  await host.screenshot({ path: `dist/online-${game}-host.png` });
  await guest.screenshot({ path: `dist/online-${game}-guest.png` });
  // 6) 다시 시작: 참가한 쪽이 R 을 누르면 방을 만든 쪽이 새 판을 열어 둘 다 2번째 판이 된다 (누르고 있어도 한 번만)
  await guest.keyboard.down("r");
  for (const page of [host, guest]) await page.waitForFunction(() => window.__engine.online()?.round >= 2);
  await guest.keyboard.up("r");
  await host.waitForTimeout(500);
  const rounds = await Promise.all([host, guest].map((page) => page.evaluate(() => [window.__engine.online().round, window.__engine.getState().scene])));
  checks.again = rounds.join() === [[2, before], [2, before]].join();
  // 7) 한쪽이 나가면 남은 쪽은 알림을 띄우고 혼자 하는 판으로 돌아간다
  await guest.close();
  await host.waitForFunction(() => !window.__engine.online(), undefined, { timeout: 15000 });
  checks.leave = await host.evaluate(() => !!document.querySelector("#arona-online-note")?.textContent);
  result = { host: { tick: a.tick, stalls: a.stalls, rollbacks: a.rollbacks }, guest: { tick: b.tick, stalls: b.stalls, rollbacks: b.rollbacks }, hashAt: common, checks, errors };
} catch (e) {
  errors.push(String(e));
  result = { checks, errors };
} finally {
  await browser.close();
}
console.log(JSON.stringify(result));
const failed = Object.entries(checks).filter(([, v]) => v !== true).map(([k]) => k);
if (errors.length || failed.length) {
  console.error(`온라인 스모크 실패: ${failed.join(", ")}\n` + errors.join("\n"));
  process.exit(1);
}
