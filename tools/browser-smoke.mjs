// 실제 브라우저(Chromium)에서 빌드 결과를 열어 __engine API로 조작하고 스크린샷을 남긴다.
//   node tools/browser-smoke.mjs dodge
// 확인하는 것: 페이지 오류 없음, 빈 화면 아님, 결정론적 스텝, 씬 전환(시작 버튼), 파티클, 게임패드 입력, 마우스 입력(followPointer 게임)
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright"); // 처음 한 번: npx playwright install chromium
import { resolve } from "node:path";
import { blankReason, frameStats } from "./frame-stats.ts";
const game = process.argv[2] ?? "dodge";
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
  navigator.getGamepads = () => [
    {
      id: "smoke", index: 0, connected: true, mapping: "standard", axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: window.__pad.includes(i), value: window.__pad.includes(i) ? 1 : 0 })),
    },
  ];
});
await page.goto("file://" + resolve(`dist/${game}.html`) + "?seed=42" + present);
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
const player = () => page.evaluate(() => window.__engine.dump().entities.find((e) => "player" in e.components)?.pos);

// 0) 실제 키보드: 사람처럼 아주 짧게 탭(한 틱보다 짧음)해서 시작하고, 길게 눌러 움직인다
await page.evaluate(() => (window.__engine.reset(42), window.__engine.mute()));
const startScene = await page.evaluate(() => window.__engine.getState().scene);
const keyName = (k) => (k === " " ? "Space" : k); // Playwright 키 이름
if (startScene && !(await player())) {
  await wait(600); // 시작 화면의 sceneChange afterTicks 대기
  const keys = await page.evaluate(() =>
    Object.entries(window.__engine.def.actions)
      .filter(([n]) => !["left", "right", "up", "down"].includes(n))
      .map(([, a]) => a.keys[0])
      .filter(Boolean),
  );
  // down 과 up 을 같은 작업 안에서 보낸다 = 한 틱보다 짧은 탭 (Playwright keyboard.press 는 두 호출 사이가 벌어져 이 경우를 못 만든다)
  await page.evaluate((ks) => ks.forEach((key) => (dispatchEvent(new KeyboardEvent("keydown", { key })), dispatchEvent(new KeyboardEvent("keyup", { key })))), keys);
  await wait(300);
  checks.keyTapStart = (await page.evaluate(() => window.__engine.getState().scene)) !== startScene;
}
{
  const rightKey = await page.evaluate(() => window.__engine.def.actions.right?.keys[0]);
  const b0 = await player();
  if (rightKey && b0) {
    await page.keyboard.down(keyName(rightKey));
    await wait(400);
    await page.keyboard.up(keyName(rightKey));
    const b1 = await player();
    checks.keyHoldRight = !!b1 && b1.x > b0.x;
  }
}

// 키 설정: right 의 키를 바꾸면 새 키로 움직이고 옛 키는 듣지 않는다. 끝나면 기본 키로 되돌린다
{
  const keys = await page.evaluate(() => window.__engine.keys());
  await wait(600); // 앞 검사에서 움직이던 것이 멈춘 뒤에 잰다 (미끄러짐·한 칸 걷기)
  const p0 = await player();
  if (keys.right && p0) {
    await page.evaluate(() => window.__engine.rebind("right", "F8"));
    await page.keyboard.down(keyName(keys.right[0]));
    await wait(300);
    await page.keyboard.up(keyName(keys.right[0]));
    const p1 = await player();
    await page.keyboard.down("F8");
    await wait(400);
    await page.keyboard.up("F8");
    const p2 = await player();
    await page.evaluate(() => window.__engine.resetKeys());
    const back = await page.evaluate(() => window.__engine.keys());
    checks.rebind = !!p1 && !!p2 && p1.x <= p0.x && p2.x > p1.x && JSON.stringify(back) === JSON.stringify(keys);
  }
}

// 1) 실시간 입력 검사 (게임패드 → 액션). 시작 화면이 있으면 A 버튼으로 시작
await page.evaluate(() => (window.__engine.reset(42), window.__engine.mute()));
if (startScene && !(await player())) {
  await page.evaluate(() => (window.__pad = [0]));
  await wait(600);
  await page.evaluate(() => (window.__pad = []));
  checks.padStart = await page.evaluate(() => window.__engine.getState().scene);
}
const before = await player();
await page.evaluate(() => (window.__pad = [15])); // D-패드 오른쪽
await wait(400);
await page.evaluate(() => (window.__pad = []));
const after = await player();
checks.padRight = !!before && !!after && after.x > before.x;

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

// 3) 결정론적 스텝 (스크린샷용). 시작 화면이면 시작 액션부터
r = await page.evaluate(() => {
  const e = window.__engine;
  e.pause();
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
await page.waitForTimeout(100); // 마지막 프레임이 화면에 올라가게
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
console.log(JSON.stringify({ ...r, checks, errors }));
} finally {
  await browser.close();
}
if (r.renderer !== "webgpu") errors.push(`렌더러가 ${r.renderer} 다 (이 브라우저에서 WebGPU 를 쓸 수 없다)`);
const failed = Object.entries(checks).filter(([, v]) => v === false);
// 스모크 계약 (docs/rules/testing.md): 조종하는 엔티티는 player 컴포넌트를 갖고, player 엔티티가 없으면 시작 화면으로 본다
const MOVE = "player 컴포넌트를 가진 첫 엔티티가 right 액션(키·D-패드)으로 오른쪽(x 증가)으로 움직여야 한다. 그런 엔티티가 없거나, 시작 화면의 데모 엔티티에 player 가 붙어 시작 버튼을 누르지 않았을 수 있다";
const WHY = {
  keyTapStart: "시작 화면(player 엔티티가 없는 씬)에서 액션 키를 한 틱보다 짧게 탭하면 씬이 바뀌어야 한다 (sceneChange)",
  keyHoldRight: MOVE,
  padRight: MOVE,
  mouseSteer: "followPointer 게임: 캔버스 위쪽을 누르고 있으면 player 엔티티가 위로(y 감소) 20px 넘게 움직여야 한다",
  rebind: "__engine.rebind(\"right\", 키) 뒤에는 새 키로만 player 엔티티가 오른쪽으로 움직이고, __engine.resetKeys() 가 기본 키로 되돌려야 한다",
  font: "빌드가 HTML 에 넣은 묶음 글꼴(Noto Sans KR, tools/font.ts)이 읽혀야 한다. @font-face 의 이름이 text-layer.ts 의 FONT_FAMILY 와 같은지 본다",
  notBlank: "스모크 스크린샷이 거의 한 색이면 안 된다 (tools/frame-stats.ts). 렌더러가 아무것도 그리지 않았거나 카메라가 빈 곳을 본다",
  inspector: "__engine.inspect(true) 가 인스펙터 패널을 띄워야 한다",
  inspectorOff: "__engine.inspect(false) 가 인스펙터 패널을 닫아야 한다",
};
if (errors.length || failed.length) {
  console.error(["스모크 실패:", ...failed.map(([k]) => ` - ${k}: ${WHY[k] ?? ""}`), ...errors].join("\n"));
  process.exit(1);
}
