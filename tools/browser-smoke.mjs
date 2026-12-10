// 실제 브라우저(Chromium)에서 빌드 결과를 열어 __engine API로 조작하고 스크린샷을 남긴다.
//   node tools/browser-smoke.mjs breakout
// 확인하는 것: 커뮤니티 게임은 격리 틀까지, 페이지 오류 없음, 빈 화면 아님, 결정론적 스텝, 씬 전환(시작 버튼), 파티클, 게임패드 입력, 마우스 입력(followPointer 게임). 첫 화면 키·패드 반응(keyTap·padA)과 followPointer 이동(mouseSteer)은 경고만 (WARN_ONLY)
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright"); // 처음 한 번: npx playwright install chromium
import { resolve } from "node:path";
import { blankReason, frameStats } from "./frame-stats.ts";
import { enginePage } from "./game-page.ts";
import { warn } from "../engine/test/warnings.ts";
const game = process.argv[2] ?? "breakout";
// 렌더러는 WebGPU 하나다. CI(리눅스)는 Playwright Chromium 의 소프트웨어 WebGPU(SwiftShader), Windows 는 설치된 Edge 로 돈다
// (Playwright 기본 headless 브라우저는 Windows 에서 WebGPU 장치를 만들지 못한다). ARONA_BROWSER=chrome 등으로 바꿀 수 있다
const channel = process.env.ARONA_BROWSER ?? (process.platform === "win32" ? "msedge" : undefined);
// 리눅스(CI) 헤드리스의 소프트웨어 GPU 는 WebGPU 캔버스 출력에서 장치를 잃는다 → 그리기는 WebGPU, 출력만 픽셀 읽기로
const present = process.env.ARONA_PRESENT ?? (process.platform === "linux" ? "&present=readback" : "");
const extraArgs = (process.env.ARONA_BROWSER_ARGS ?? "").split(" ").filter(Boolean);
const browser = await chromium.launch({ args: ["--enable-unsafe-webgpu", ...extraArgs], ...(channel ? { channel } : {}) });
// 실패해도 브라우저를 반드시 닫는다 (남은 브라우저가 CPU·메모리·소리를 쓰지 않게)
const errors = [];
const checks = {};
let r;
try {
const page = await browser.newPage({ viewport: { width: 520, height: 680 } });
page.on("pageerror", (e) => errors.push(String(e)));
// 렌더러 오류(WebGPU 검증 오류 등)는 pageerror 가 아니라 콘솔에만 나온다
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
// 가짜 게임패드: window.__pad 에 누를 버튼 인덱스를 넣으면 navigator.getGamepads 가 돌려준다
await page.addInitScript(() => {
  window.__pad = [];
  window.__axes = [0, 0, 0, 0];
  const pad = (index, axes, down) => ({
    id: "smoke", index, connected: true, mapping: "standard", axes,
    buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: down.includes(i), value: down.includes(i) ? 1 : 0 })),
  });
  // 둘째 패드는 window.__pad2 에 버튼을 넣는 동안만 꽂혀 있다
  navigator.getGamepads = () => [pad(0, window.__axes, window.__pad), ...(window.__pad2 ? [pad(1, [0, 0, 0, 0], window.__pad2)] : [])];
});
await page.goto("file://" + resolve(enginePage(game)) + "?seed=42" + present);
await page.waitForFunction(() => window.__engine && window.__engine.renderer() !== "pending");
{
  const kind = await page.evaluate(() => window.__engine.renderer());
  if (kind !== "webgpu") {
    console.error(`스모크 실패: 렌더러가 ${kind} 다 (WebGPU 를 쓸 수 없다)\n` + errors.join("\n"));
    await browser.close();
    process.exit(1);
  }
}
const wait = (ms) => page.waitForTimeout(ms);
/** 지금 씬이 알린 조작 대기(scenes.<씬>.readyTicks, 출발 카운트다운 등)가 끝날 때까지 기다린다. 적지 않은 씬은 바로 넘어간다 (그런 게임의 검사는 그대로) */
const settle = (p) =>
  p
    .waitForFunction(() => {
      const e = window.__engine, s = e.getState();
      return s.sceneTick >= (e.def.scenes?.[s.scene]?.readyTicks ?? 0);
    }, null, { timeout: 20000 })
    .catch(() => void (checks.ready = false));
// 지금 판의 틱별 입력 (리플레이의 마지막 판을 틱마다로 푼다)
const roundInputs = () => window.__engine.exportReplay().rounds.at(-1).runs.flatMap(([n, ...actions]) => Array.from({ length: n }, () => actions));
const player = () => page.evaluate(() => window.__engine.dump().entities.find((e) => "player" in e.components)?.pos);
/** 지금 판이 from 틱에서 n 틱 넘게 돌 때까지 기다린다 (첫 화면이 그림·모델을 읽는 동안에는 틱이 멈춰 있다) */
const ticksPast = (p, [round, from], n) =>
  p.waitForFunction(([round, from, n]) => { const r = window.__engine.exportReplay().rounds; return r.length !== round || r.at(-1).runs.reduce((k, [m]) => k + m, 0) > from + n; }, [round, from, n], { timeout: 20000 }).catch(() => {});
/** from 틱 뒤 입력에서 action 이 든 틱 수 (누르고 있는 동안 틱마다 들어간다) */
const heldTicks = async (p, from, action) => (await p.evaluate(roundInputs)).slice(from).filter((i) => i.includes(action)).length;
/** 입력이 게임을 바꿨는가 (장르와 무관하게): from 틱부터 지금까지 실제로 넣은 입력의 결과 State 와, from 으로 되감아 같은 틱 수를 입력 없이 돌린 State 를
 *  비교한다 (눌린 액션 기록 held 는 빼고). 저절로 움직이는 게임도 입력 없는 쪽과 견주니 가려진다. 끝나면 실제 입력을 다시 넣어 원래 판으로 돌려놓고 이어 돈다.
 *  at = mark() 로 잰 [판 수, 틱]. 그 사이 새 판이 열렸으면 (새로 하기·저장 지우기) 게임이 반응한 것이다 */
const mark = (p) => p.evaluate(() => [window.__engine.exportReplay().rounds.length, window.__engine.exportReplay().rounds.at(-1).runs.reduce((k, [m]) => k + m, 0)]);
const reacted = (p, [round, from]) =>
  p.evaluate(([round, from]) => {
    const e = window.__engine;
    if (e.exportReplay().rounds.length !== round) return true;
    e.pause();
    const world = (s) => JSON.stringify({ ...s, held: [] });
    const real = e.exportReplay().rounds.at(-1).runs.flatMap(([n, ...actions]) => Array.from({ length: n }, () => actions)).slice(from);
    const done = world(e.getState());
    e.seek(from);
    const idle = world(e.step(real.length, []));
    e.seek(from);
    for (const actions of real) e.step(1, actions);
    e.resume();
    return real.length > 0 && done !== idle && world(e.getState()) === done;
  }, [round, from]);

// 0) 실제 키보드: 사람처럼 아주 짧게 탭(한 틱보다 짧음)해도 첫 화면에서 무언가 일어나고 (시작·발사·선택 등), right 를 길게 누르면 누르는 동안 틱마다 right 가 들어간다
await page.evaluate(() => (window.__engine.reset(42), window.__engine.mute()));
const startScene = await page.evaluate(() => window.__engine.getState().scene);
const keyName = (k) => (k === " " ? "Space" : k); // Playwright 키 이름
{
  await wait(600); // 시작 화면의 sceneChange afterTicks 대기
  const keys = await page.evaluate(() =>
    Object.entries(window.__engine.def.actions)
      .filter(([n]) => !["left", "right", "up", "down"].includes(n))
      // R 은 엔진의 다시 시작 키라 새 판이 열려 반응으로 잘못 친다
      .map(([, a]) => a.keys.find((k) => k.toLowerCase() !== "r"))
      .filter(Boolean),
  );
  // down 과 up 을 같은 작업 안에서 보낸다 = 한 틱보다 짧은 탭 (Playwright keyboard.press 는 두 호출 사이가 벌어져 이 경우를 못 만든다)
  const at = await mark(page);
  if (keys.length) await page.evaluate((ks) => ks.forEach((key) => (dispatchEvent(new KeyboardEvent("keydown", { key })), dispatchEvent(new KeyboardEvent("keyup", { key })))), keys);
  await ticksPast(page, at, 15);
  if (keys.length) checks.keyTap = await reacted(page, at);
}
await settle(page);
{
  const rightKey = await page.evaluate(() => window.__engine.def.actions.right?.keys[0]);
  if (rightKey) {
    const n0 = (await page.evaluate(roundInputs)).length;
    await page.keyboard.down(keyName(rightKey));
    await wait(400);
    await page.keyboard.up(keyName(rightKey));
    checks.keyHoldRight = (await heldTicks(page, n0, "right")) >= 10;
  }
}

// 키 설정: right 의 키를 바꾸면 옛 키는 듣지 않고 새 키로 right 가 들어간다. 끝나면 기본 키로 되돌린다
{
  const keys = await page.evaluate(() => window.__engine.keys());
  await wait(600); // 앞 검사에서 움직이던 것이 멈춘 뒤에 잰다 (미끄러짐·한 칸 걷기)
  if (keys.right) {
    await page.evaluate(() => window.__engine.rebind("right", "F8"));
    const n0 = (await page.evaluate(roundInputs)).length;
    await page.keyboard.down(keyName(keys.right[0]));
    await wait(300);
    await page.keyboard.up(keyName(keys.right[0]));
    const n1 = (await page.evaluate(roundInputs)).length;
    await page.keyboard.down("F8");
    await wait(400);
    await page.keyboard.up("F8");
    const ins = await page.evaluate(roundInputs);
    await page.evaluate(() => window.__engine.resetKeys());
    const back = await page.evaluate(() => window.__engine.keys());
    // 옛 키로는 입력에 right 가 없고 새 키로는 있다
    const heard = ins.slice(n0, n1).every((i) => !i.includes("right")) && ins.slice(n1).some((i) => i.includes("right"));
    checks.rebind = heard && JSON.stringify(back) === JSON.stringify(keys);
  }
}

// 여러 플레이어 (game.json players): 2번의 키는 "2:액션" 토큰으로 들어가고 1번의 액션은 누르지 않는다. 둘째 게임패드도 2번의 것이다
{
  const two = await page.evaluate(() => Object.entries(window.__engine.def.players?.keys?.[0] ?? {}).find(([, keys]) => keys.length));
  if (two) {
    const [action, [key]] = two;
    const n0 = (await page.evaluate(roundInputs)).length;
    await page.keyboard.down(keyName(key));
    await wait(200);
    await page.keyboard.up(keyName(key));
    const n1 = (await page.evaluate(roundInputs)).length;
    await page.evaluate(() => (window.__pad2 = [15]));
    await wait(200);
    await page.evaluate(() => (window.__pad2 = undefined));
    const ins = await page.evaluate(roundInputs);
    checks.keyPlayerTwo = ins.slice(n0, n1).some((i) => i.includes(`2:${action}`)) && ins.slice(n0, n1).every((i) => !i.includes(action));
    checks.padPlayerTwo = ins.slice(n1).some((i) => i.includes("2:right")) && ins.slice(n1).every((i) => !i.includes("right"));
  }
}

// 1) 실시간 입력 검사 (게임패드 → 액션). 첫 화면에서 A·Start 버튼이 무언가 하고 (시작 화면이면 시작), D-패드 오른쪽을 누르는 동안 right 가 들어간다
await page.evaluate(() => (window.__engine.reset(42), window.__engine.mute()));
{
  const at = await mark(page);
  await page.evaluate(() => (window.__pad = [0, 9])); // A + Start
  await wait(600);
  await page.evaluate(() => (window.__pad = []));
  await ticksPast(page, at, 15);
  checks.padA = await reacted(page, at);
}
await settle(page);
if (await page.evaluate(() => !!window.__engine.def.actions.right)) {
  const n0 = (await page.evaluate(roundInputs)).length;
  await page.evaluate(() => (window.__pad = [15])); // D-패드 오른쪽
  await wait(400);
  await page.evaluate(() => (window.__pad = []));
  checks.padRight = (await heldTicks(page, n0, "right")) >= 10;
}
// 게임패드 왼쪽 스틱을 살짝(0.4) 기울이면 아날로그 스틱 토큰 "~x,0" 과 같은 쪽 방향 액션 right 가 함께 들어간다 (데드존·8방향이 터치 조이스틱과 같다)
{
  const n0 = (await page.evaluate(roundInputs)).length;
  const defActions = await page.evaluate(() => window.__engine.def.actions);
  await page.evaluate(() => (window.__axes = [0.4, 0, 0, 0]));
  await wait(200);
  await page.evaluate(() => (window.__axes = [0, 0, 0, 0]));
  const ins = (await page.evaluate(roundInputs)).slice(n0);
  checks.padStick = ins.some((i) => i.some((t) => /^~\d+,0$/.test(t)) && (!("right" in defActions) || i.includes("right")));
  // 패드 D-패드로 방향을 누르는 중에는 쏠린 스틱(0.3)을 듣지 않는다: 토큰도 반대 방향 액션도 없다
  if ("left" in defActions) checks.padDriftIgnored = false;
  const n1 = (await page.evaluate(roundInputs)).length;
  await page.evaluate(() => ((window.__pad = [14]), (window.__axes = [0.3, 0, 0, 0])));
  await wait(200);
  await page.evaluate(() => ((window.__pad = []), (window.__axes = [0, 0, 0, 0])));
  const drift = (await page.evaluate(roundInputs)).slice(n1);
  if ("left" in defActions) checks.padDriftIgnored = drift.some((i) => i.includes("left")) && drift.every((i) => !i.includes("right") && !i.some((t) => t.startsWith("~")));
}

// 2) 마우스 입력 (followPointer 로 움직이는 게임): 캔버스 위쪽을 누르고 있으면 플레이어가 위로 이동. 포인터를 버튼 누르기(focus 의 tap)에만 쓰는 게임은 해당 없음
const pointer = await page.evaluate(() => {
  const { def } = window.__engine;
  return [def.systems, ...Object.values(def.scenes ?? {}).map((sc) => sc.systems ?? [])].some((list) => list.some((s) => s.use === "followPointer"));
});
if (pointer) {
  const box = await page.locator("canvas").boundingBox();
  const p0 = await player();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.3);
  await page.mouse.down();
  await wait(400);
  await page.mouse.up();
  const p1 = await player();
  checks.mouseSteer = !!p0 && !!p1 && p1.y < p0.y - 20;
}

// 2b) 마우스 시점 게임 (mouseLook): 캔버스를 눌러 마우스를 잠근 뒤에도 누르기가 마우스 left 액션으로 들어가고, 누르고 떼는 것만으로 시점이 튀지 않아야 한다
const lookLeft = await page.evaluate(() => {
  const { def } = window.__engine;
  return def.mouseLook ? Object.entries(def.actions).filter(([, a]) => a.mouse?.includes("left")).map(([n]) => n) : [];
});
if (lookLeft.length && (await player())) {
  const box = await page.locator("canvas").boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down(); // 처음 누르면 잠근다
  await page.mouse.up();
  await wait(200);
  const locked = await page.evaluate(() => document.pointerLockElement?.tagName === "CANVAS");
  const n0 = (await page.evaluate(roundInputs)).length;
  await page.mouse.down();
  await wait(150);
  await page.mouse.up();
  await wait(150);
  const ins = (await page.evaluate(roundInputs)).slice(n0);
  const pressed = ins.some((i) => lookLeft.some((a) => i.includes(a)));
  const jumped = ins.some((i) => i.some((t) => /^\^/.test(t)));
  checks.mouseLookClick = locked && pressed && !jumped; // headless Chromium 도 잠근다: 잠그지 못한 것도 실패
  await page.evaluate(() => document.exitPointerLock?.());
}

// 3) 결정론적 스텝 (스크린샷용). 시작 화면이면 시작 액션부터
r = await page.evaluate(() => {
  const e = window.__engine;
  e.pause();
  e.clearSave(); // 위에서 실시간으로 한 플레이의 저장값(최고 점수 등)이 스크린샷에 남지 않게: 스크린샷은 실행마다 같아야 한다 (shots-diff.ts)
  e.reset(42);
  const start = Object.keys(e.def.actions).filter((a) => !["left", "right", "up", "down"].includes(a));
  if (e.getState().scene) e.step(25, start);
  // 게임별 기본 입력: 오른쪽으로 이동 후 점프 (없는 액션 이름은 무시됨)
  e.step(100, ["right"]);
  e.step(8, ["right", "jump"]);
  const s = e.getState();
  const kept = s.vars;
  return { renderer: e.renderer(), tick: s.tick, scene: s.scene, status: s.status, vars: kept, entities: e.dump().entities.length, particles: e.particles(), hash: e.hash() };
});
await page.evaluate(() => window.__engine.shown()); // 마지막 프레임이 화면에 올라간 뒤에 찍는다
const shot = await page.screenshot({ path: `dist/${game}-smoke.png` });
// 빈 화면(거의 한 색)이면 실패: 그리기가 안 된 화면을 사람 눈 확인 전에 기계가 거른다
const blank = blankReason(await frameStats(page, shot));
checks.notBlank = !blank;
if (blank) errors.push(`dist/${game}-smoke.png ${blank}`);
// 묶음 글꼴: 빌드가 넣은 Noto Sans KR 이 읽혀 게임 글자에 쓰인다 (시스템 글꼴로 떨어지면 기계마다 화면이 달라진다)
checks.font = await page.evaluate(() => [...document.fonts].some((f) => f.family.includes("Noto Sans KR") && f.status === "loaded"));
// 인스펙터: 켜면 패널이 뜨고 상태가 보인다 (스크린샷 뒤에 켜서 위 스크린샷은 그대로)
checks.inspector = await page.evaluate(async () => {
  window.__engine.inspect(true);
  await new Promise((r) => setTimeout(r, 250));
  const text = document.querySelector("#arona-inspector")?.textContent ?? "";
  return text.includes("인스펙터") && text.includes("엔티티");
});
await page.screenshot({ path: `dist/${game}-inspect.png` });
checks.inspectorOff = await page.evaluate(() => (window.__engine.inspect(false), !document.querySelector("#arona-inspector")));
// 되감기: 50틱째로 가면 그 틱의 상태가 되고, 끝으로 돌아오면 해시가 그대로다 (입력을 다시 돌려 같은 상태). 인스펙터 막대도 같은 틱을 가리킨다
checks.seek = await page.evaluate(async ({ hash, tick }) => {
  const e = window.__engine;
  e.inspect(true);
  const back = e.seek(50).tick;
  await new Promise((r) => setTimeout(r, 250));
  const bar = document.querySelector("#arona-seek");
  const shown = bar?.value === "50" && bar.max === String(tick);
  const end = e.seek(tick).tick;
  e.inspect(false);
  return back === 50 && shown && end === tick && e.hash() === hash;
}, { hash: r.hash, tick: r.tick });
// 플레이 기록: 판을 다시 시작하면 끝난 판이 이 브라우저에 남는다 (위 결정론 스텝의 판: 시드 42, 그 끝 해시)
checks.playLog = await page.evaluate((hash) => {
  const e = window.__engine;
  e.reset(43);
  const last = JSON.parse(localStorage.getItem("arona-plays:" + e.def.id) ?? "null")?.rounds.at(-1);
  return !!last && last.seed === 42 && last.hash === hash && last.build === e.exportReplay().rounds.at(-1).build;
}, r.hash);
// 값 고치기: 숫자 변수를 고치면 그 값이 되고, 고친 State 가 새 리플레이 판의 시작(start)으로 남는다
checks.edit = await page.evaluate(() => {
  const e = window.__engine;
  const name = Object.keys(e.getState().vars).find((k) => typeof e.getState().vars[k] === "number");
  if (!name) return true;
  const to = e.getState().vars[name] + 1;
  return e.setVar(name, to).vars[name] === to && e.exportReplay().rounds.at(-1).start?.vars[name] === to;
});
// 4) 터치 조작 (?touch=1, 휴대폰 가로 화면, 실제 터치 이벤트): 이동 조작을 오른쪽으로 밀고 첫 버튼을 다른 손가락으로 함께 누르면
//    player 가 오른쪽으로 가고 같은 틱 입력에 right 와 그 버튼 액션이 함께 들어간다 (멀티터치). 이동 조작이 없는 게임(move: none)은 해당 없음
{
  const phone = await browser.newPage({ viewport: { width: 844, height: 390 }, hasTouch: true });
  phone.on("pageerror", (e) => errors.push(String(e)));
  phone.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await phone.goto("file://" + resolve(enginePage(game)) + "?seed=42&touch=1" + present);
  await phone.waitForFunction(() => window.__engine && window.__engine.renderer() !== "pending");
  await phone.evaluate(() => (window.__engine.reset(42), window.__engine.mute()));
  if (startScene) {
    await phone.waitForTimeout(600);
    const keys = await phone.evaluate(() => Object.entries(window.__engine.def.actions).filter(([n]) => !["left", "right", "up", "down"].includes(n)).map(([, a]) => a.keys[0]).filter(Boolean));
    await phone.evaluate((ks) => ks.forEach((key) => (dispatchEvent(new KeyboardEvent("keydown", { key })), dispatchEvent(new KeyboardEvent("keyup", { key })))), keys);
    await phone.waitForTimeout(400);
  }
  await settle(phone);
  // 보여야 할 배치는 엔진이 알려 준다: 이동 조작이 있으면 아래 검사가 반드시 돌아야 한다 (조작이 안 그려지면 건너뛰지 않고 실패)
  const layout = await phone.evaluate(() => window.__engine.touch());
  checks.touchShown = !!layout;
  if (layout && layout.move !== "none") {
    checks.touchMove = false;
    if (layout.move === "stick") checks.touchStick = false;
    if (layout.buttons.length) checks.touchMulti = false;
  }
  const spot = await phone.evaluate(() => {
    const rect = (q) => document.querySelector(q)?.getBoundingClientRect();
    const m = rect("[data-touch]"), b = document.querySelector("[data-touchpad] [data-action]");
    const br = b?.getBoundingClientRect();
    const t = document.querySelector("[data-touch]");
    return m && { kind: t.dataset.touch, floating: t.dataset.stick === "floating", m: { x: m.x, y: m.y, w: m.width, h: m.height }, button: b && { action: b.dataset.action, x: br.x + br.width / 2, y: br.y + br.height / 2 } };
  });
  if (layout && layout.move !== "none" && spot) {
    const cdp = await phone.context().newCDPSession(phone);
    const touch = (type, points) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points });
    // 떠 있는 stick: 영역 안 아무 데나 대고 오른쪽으로 민다. 고정 stick·dpad·sides: 가운데에서 오른쪽으로 (고정 조이스틱은 가운데가 아닌 데를 대면 그쪽으로 기운다)
    const from = spot.kind === "stick" && spot.floating ? { x: spot.m.x + spot.m.w * 0.3, y: spot.m.y + spot.m.h * 0.7 } : { x: spot.m.x + spot.m.w / 2, y: spot.m.y + spot.m.h / 2 };
    const to = { x: from.x + (spot.kind === "stick" ? 70 : spot.m.w * 0.4), y: from.y };
    const n0 = (await phone.evaluate(roundInputs)).length;
    await touch("touchStart", [{ x: from.x, y: from.y, id: 1 }]);
    await touch("touchMove", [{ x: to.x, y: to.y, id: 1 }]);
    const both = spot.button ? [{ x: to.x, y: to.y, id: 1 }, { x: spot.button.x, y: spot.button.y, id: 2 }] : [{ x: to.x, y: to.y, id: 1 }];
    await touch("touchStart", both);
    await phone.waitForTimeout(150);
    await phone.screenshot({ path: `dist/${game}-touch.png` });
    await phone.waitForTimeout(250);
    await touch("touchEnd", []);
    await phone.waitForTimeout(100);
    const ins = (await phone.evaluate(roundInputs)).slice(n0);
    checks.touchMove = ins.some((i) => i.includes("right"));
    if (spot.kind === "stick") checks.touchStick = ins.some((i) => i.some((t) => /^~\d+,-?\d+$/.test(t) && Number(t.slice(1).split(",")[0]) > 0));
    if (spot.button) checks.touchMulti = ins.some((i) => i.includes("right") && i.includes(spot.button.action));
    checks.touchRelease = ((await phone.evaluate(roundInputs)).at(-1) ?? []).filter((a) => !a.startsWith("@")).length === 0;
  }
  await phone.close();
}
// 커뮤니티 게임: 격리 틀(dist/<id>.html)이 sandbox iframe 안에서 게임을 WebGPU 로 띄우고, 그 안에서는 사이트 저장소·바깥 페이지에 닿지 못해야 한다 (tools/game-page.ts)
if (enginePage(game) !== `dist/${game}.html`) {
  const outer = await browser.newPage({ viewport: { width: 800, height: 500 } });
  outer.on("pageerror", (e) => errors.push(`틀: ${e}`));
  outer.on("console", (m) => m.type() === "error" && errors.push(`틀: ${m.text()}`));
  await outer.goto("file://" + resolve(`dist/${game}.html`) + "?seed=42" + present);
  const frame = (await (await outer.waitForSelector("#arona-frame")).contentFrame());
  await frame.waitForFunction(() => window.__engine && window.__engine.renderer() !== "pending");
  checks.frameWebgpu = (await frame.evaluate(() => window.__engine.renderer())) === "webgpu";
  checks.frameIsolated = await frame.evaluate(() => {
    const blocked = (f) => { try { f(); return false; } catch { return true; } };
    return blocked(() => localStorage.length) && blocked(() => top.location.href);
  });
  // 저장 연결 (engine/browser/store.ts): 틀 안에서 바꾼 키 설정이 틀의 사이트 저장소 그 게임 칸에 남는다
  const action = await frame.evaluate(() => Object.keys(window.__engine.keys())[0]);
  checks.frameSave = false; // 액션이 없는 게임은 키 설정으로 확인할 수 없다 (게임에는 액션이 있어야 한다)
  if (action) {
    await frame.evaluate((a) => window.__engine.rebind(a, "F9"), action);
    checks.frameSave = await outer
      .waitForFunction((k) => localStorage.getItem(k)?.includes("F9"), `arona:${game}:keys`, { timeout: 5000 })
      .then(() => true, () => false);
  }
  await outer.close();
}
console.log(JSON.stringify({ ...r, checks, errors }));
} finally {
  await browser.close();
}
if (r.renderer !== "webgpu") errors.push(`렌더러가 ${r.renderer} 다 (이 브라우저에서 WebGPU 를 쓸 수 없다)`);
/** 게임이 일부러 다르게 할 수 있는 반응 (첫 화면이 키를 기다리지 않는 연출, 포인터를 다르게 쓰는 조작 등): 실패 대신 경고 */
const WARN_ONLY = new Set(["keyTap", "padA", "mouseSteer"]);
const failed = Object.entries(checks).filter(([k, v]) => v === false && !WARN_ONLY.has(k));
// 스모크 계약 (docs/reference/testing.md): 조종하는 엔티티는 player 컴포넌트를 갖고, player 엔티티가 없으면 시작 화면으로 본다
const MOVE = "right 액션의 키·D-패드를 400ms 누르고 있으면 그동안 입력에 right 가 10틱 넘게 들어가야 한다 (engine/browser/input.ts)";
const WHY = {
  ready: "씬의 readyTicks(조작 대기)가 20초 안에 끝나야 한다 (sceneTick 이 readyTicks 에 닿지 않았다)",
  keyTap: "첫 화면에서 방향이 아닌 액션 키를 모두 한 틱보다 짧게 탭하면 게임이 바뀌어야 한다 (시작 화면이면 시작). 같은 틱 수를 입력 없이 돌린 State 와 같았다 (또는 되감아 실제 입력을 다시 넣은 State 가 처음과 달랐다: 비결정론)",
  padA: "첫 화면에서 게임패드 A·Start 버튼을 누르면 게임이 바뀌어야 한다 (시작 화면이면 시작, 액션의 pad 에 \"A\"·\"Start\"). 같은 틱 수를 입력 없이 돌린 State 와 같았다",
  keyHoldRight: MOVE,
  mouseLookClick: "mouseLook 게임: 캔버스를 누르면 마우스가 잠기고, 잠근 뒤 누르면 마우스 left 액션이 입력에 들어가고, 누르고 떼기만 해서는 시점 토큰 \"^x,y\" 이 생기지 않아야 한다 (engine/browser/input.ts)",
  padRight: MOVE,
  keyPlayerTwo: "players.keys 의 2번 플레이어 키를 누르면 입력에 \"2:액션\" 토큰만 들어가야 한다 (1번의 액션은 누르지 않는다, engine/browser/input.ts)",
  padPlayerTwo: "둘째 게임패드의 D-패드 오른쪽은 \"2:right\" 로만 들어가야 한다 (패드는 꽂힌 순서대로 1번·2번)",
  mouseSteer: "followPointer 게임: 캔버스 위쪽을 누르고 있으면 player 엔티티가 위로(y 감소) 20px 넘게 움직여야 한다",
  rebind: "__engine.rebind(\"right\", 키) 뒤에는 새 키로만 입력에 right 가 들어가고, __engine.resetKeys() 가 기본 키로 되돌려야 한다",
  font: "빌드가 HTML 에 넣은 묶음 글꼴(Noto Sans KR, tools/font.ts)이 읽혀야 한다. @font-face 의 이름이 text-layer.ts 의 FONT_FAMILY 와 같은지 본다",
  notBlank: "스모크 스크린샷이 거의 한 색이면 안 된다 (tools/frame-stats.ts). 렌더러가 아무것도 그리지 않았거나 카메라가 빈 곳을 본다",
  playLog: "판을 다시 시작하면(__engine.reset) 끝난 판이 localStorage 의 arona-plays:<게임> 에 PlayLog 로 남아야 한다 (browser.ts createPlays)",
  seek: "__engine.seek(50) 은 이번 판의 50틱째 상태로 가고 인스펙터 막대(#arona-seek)가 그 틱을 가리키며, seek(끝 틱) 은 처음 해시로 돌아와야 한다 (engine/sim/timeline.ts)",
  edit: "__engine.setVar(이름, 값) 은 변수를 고치고, 고친 State 가 exportReplay() 마지막 판의 start 로 남아야 한다",
  inspector: "__engine.inspect(true) 가 인스펙터 패널을 띄워야 한다",
  inspectorOff: "__engine.inspect(false) 가 인스펙터 패널을 닫아야 한다",
  padStick: "게임패드 왼쪽 스틱을 오른쪽으로 0.4 기울이면 같은 틱 입력에 스틱 토큰 \"~x,0\" 과 (게임에 있으면) right 가 함께 있어야 한다 (input.ts stickToken·stickDirs)",
  padDriftIgnored: "패드 D-패드 왼쪽을 누른 채 스틱이 오른쪽으로 0.3 쏠려 있으면 입력에 left 만 있고 스틱 토큰·right 는 없어야 한다 (input.ts 다른 장치 방향 우선)",
  touchStick: "?touch=1 조이스틱(stick)을 오른쪽으로 밀면 입력에 x 가 양수인 스틱 토큰 \"~x,y\" 이 들어가야 한다",
  touchShown: "?touch=1 휴대폰 화면에서 터치 조작이 만들어져야 한다 (__engine.touch() 가 배치를 돌려준다)",
  touchMove: "?touch=1 휴대폰 화면: 이동 조작이 있는 씬에 이동 조작([data-touch])이 있어야 하고, 그것을 오른쪽으로 밀면 입력에 right 가 들어가야 한다 (touch.ts)",
  touchMulti: "?touch=1: 이동 조작을 민 채 다른 손가락으로 첫 버튼을 누르면 같은 틱 입력에 right 와 그 버튼 액션이 함께 있어야 한다 (멀티터치)",
  touchRelease: "?touch=1: 손가락을 모두 떼면 다음 틱 입력에 누른 액션이 남지 않아야 한다",
  frameWebgpu: "커뮤니티 게임 틀(dist/<id>.html)의 sandbox iframe 안에서 게임이 WebGPU 로 떠야 한다 (tools/game-page.ts 의 SANDBOX·FRAME_ALLOW)",
  frameIsolated: "커뮤니티 게임 틀의 iframe 안에서는 localStorage 와 top.location 이 막혀야 한다 (sandbox 에 allow-same-origin 이 없다)",
  frameSave: "커뮤니티 게임 틀 안에서 바꾼 키 설정이 틀의 사이트 저장소(arona:<id>:keys)에 남아야 한다 (engine/browser/store.ts 저장 연결, tools/game-page.ts frameBody)",
};
warn(`${game}-smoke`, Object.entries(checks).filter(([k, v]) => v === false && WARN_ONLY.has(k)).map(([k]) => `${game} 스모크 ${k}: ${WHY[k]}`));
if (errors.length || failed.length) {
  console.error(["스모크 실패:", ...failed.map(([k]) => ` - ${k}: ${WHY[k] ?? ""}`), ...errors].join("\n"));
  process.exit(1);
}
