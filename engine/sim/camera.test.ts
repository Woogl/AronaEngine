// 2D 카메라 따라가기 테스트: 데드존·빠르기·아래 보기·offset·여러 대상과 fit 줌·focus 바꾸기·방 경계·검증
import assert from "node:assert/strict";
import { test } from "node:test";
import { followCamera } from "./camera.ts";
import { core } from "./ecs.ts";
import { system } from "./params.ts";
import { builtinSystems } from "./systems.ts";
import type { CameraDef, GameDef, State } from "./types.ts";
import { validateDef } from "./validate.ts";
import { createState, step } from "./world.ts";

/** 월드 1000×400, 화면 200×100, 틱 10. cam 하나가 (x, y) 에 (vel 로 움직인다) */
const def = (camera: Omit<CameraDef, "follow"> = {}, at = { x: 500, y: 200 }, vel = { x: 0, y: 0 }): GameDef => ({
  id: "t",
  title: "t",
  description: "t",
  tickRate: 10,
  world: { width: 1000, height: 400, background: "#000" },
  view: { width: 200, height: 100 },
  actions: {},
  vars: { camFocus: "", camSpeed: 10, camZoom: 2 },
  components: { cam: {}, boss: {} },
  prefabs: { cam: { components: { cam: {} }, collider: { w: 2, h: 2 }, vel }, boss: { components: { boss: {} }, collider: { w: 2, h: 2 } } },
  initial: [{ prefab: "cam", pos: at }],
  systems: [{ use: "move" }],
  camera: { follow: "cam", ...camera },
});

const centre = (d: GameDef, s: Pick<State, "camera">) => ({ x: s.camera.x + d.view!.width / s.camera.zoom / 2, y: s.camera.y + d.view!.height / s.camera.zoom / 2 });
const near = (a: number, b: number, msg: string) => assert.ok(Math.abs(a - b) < 1e-6, `${msg}: ${a} ≈ ${b}`);
const run = (d: GameDef, s: State, n: number, sys = builtinSystems) => {
  for (let i = 0; i < n; i++) s = step(d, sys, s, []);
  return s;
};

test("데드존: 화면 가운데 상자 안에서는 서 있고, 벗어나면 대상이 상자 가장자리에 오도록만 따라간다", () => {
  const d = def({ deadzone: { width: 60, height: 40 }, speed: 1e9 }); // 빠르기를 아주 크게: 한 틱에 목표까지
  const s = createState(d, 1);
  near(centre(d, s).x, 500, "씬에 들어가면 데드존 없이 대상에 바로");
  const at = (x: number, y: number) => {
    const c = s.ecs.tables.find((t) => t.components.includes("cam"));
    if (!c) throw new Error("cam");
    core(c).x[0] = x;
    core(c).y[0] = y;
    followCamera(d, s);
    return centre(d, s);
  };
  assert.deepEqual(at(520, 210), { x: 500, y: 200 }, "상자(±30, ±20) 안: 서 있다");
  const c1 = at(550, 200);
  near(c1.x, 520, "오른쪽으로 벗어난 20 만큼만");
  const c2 = at(500, 150);
  near(c2.x, 520, "상자 안으로 돌아오면 그대로");
  near(c2.y, 170, "위로 벗어난 만큼만");
  const z = def({ deadzone: { width: 60, height: 40 }, speed: 1e9, zoom: "camZoom" }); // 배율 2 면 상자도 월드 px 로 절반
  const zs = createState(z, 1);
  const zc = zs.ecs.tables.find((t) => t.components.includes("cam"));
  if (!zc) throw new Error("cam");
  core(zc).x[0] = 520;
  followCamera(z, zs);
  near(centre(z, zs).x, 505, "배율 2: 상자 반 너비 15 (월드 px)");
});

test("speed: 따라가는 빠르기 (숫자·숫자 변수). 변수를 바꾸면 그 틱부터 그 빠르기로", () => {
  const moved = (speed: CameraDef["speed"], vars?: Record<string, number>) => {
    const d = def({ speed });
    const s = createState(d, 1);
    if (vars) Object.assign(s.vars, vars);
    s.camera = { x: 0, y: 150, zoom: 1 };
    followCamera(d, s);
    return s.camera.x;
  };
  const k = (rate: number) => rate / 10 / (1 + rate / 10);
  near(moved(undefined), 400 * k(10), "기본 10");
  near(moved(30), 400 * k(30), "숫자");
  near(moved("camSpeed", { camSpeed: 2 }), 400 * k(2), "변수 값");
  near(moved("camSpeed", { camSpeed: Number.NaN }), 400 * k(10), "망가진 변수는 기본값");
  near(moved("camSpeed", { camSpeed: 0 }), 400 * k(10), "0 이하도 기본값 (카메라가 굳지 않게)");
});

test("lookdown·offset: 아래로 움직이는 동안만 아래를 더 보고, offset 만큼 따라갈 점을 옮긴다", () => {
  const still = def({ lookdown: 30, offset: { x: 0, y: -10 } });
  near(centre(still, createState(still, 1)).y, 190, "서 있으면 offset 만");
  const falling = def({ lookdown: 30, offset: { x: 0, y: -10 } }, { x: 500, y: 200 }, { x: 0, y: 50 });
  near(centre(falling, createState(falling, 1)).y, 220, "떨어지면 아래 30 더");
});

test("여러 대상: follow 를 가진 엔티티 모두를 감싼 가운데를 보고, fit 이면 margin 안에 모두 들도록 minZoom 까지 줌을 줄인다", () => {
  const d = def({}, { x: 400, y: 200 });
  d.initial.push({ prefab: "cam", pos: { x: 600, y: 220 } });
  let s = createState(d, 1);
  assert.deepEqual(centre(d, s), { x: 500, y: 210 }, "두 대상의 가운데");
  d.camera = { follow: "cam", fit: { margin: 20, minZoom: 0.25 } };
  s = createState(d, 1);
  near(s.camera.zoom, (200 - 40) / 200, "가로 200 을 화면 안쪽 160 에");
  near(centre(d, s).x, 500, "가운데는 그대로");
  d.camera = { follow: "cam", fit: { margin: 20, minZoom: 0.9 } };
  near(createState(d, 1).camera.zoom, 0.9, "minZoom 아래로는 안 줄인다");
  d.initial = [{ prefab: "cam", pos: { x: 100, y: 200 } }, { prefab: "cam", pos: { x: 900, y: 200 } }];
  d.camera = { follow: "cam", fit: { margin: 20, minZoom: 0.1 } };
  near(createState(d, 1).camera.zoom, 0.25, "월드(1000×400)보다 넓게는 안 본다: 화면 100 / 월드 400");
  d.camera = { follow: "cam", fit: { margin: 20, minZoom: 1 } };
  const lead = createState(d, 1);
  assert.ok(lead.camera.x <= 100 - 20 && lead.camera.x + 200 >= 100 + 20, `다 못 담으면 주인공(번호가 가장 작은 엔티티 x=100)은 margin 안에: 화면 [${lead.camera.x}, ${lead.camera.x + 200}]`);
  d.initial = [{ prefab: "cam", pos: { x: 500, y: 200 } }, { prefab: "cam", pos: { x: 520, y: 200 } }];
  d.camera = { follow: "cam", fit: { margin: 20, minZoom: 0.25 } };
  assert.equal(createState(d, 1).camera.zoom, 1, "이미 들어오면 zoom 변수 값(없으면 1) 그대로, 더 키우지 않는다");
});

test("focus: 문자열 변수 값의 컴포넌트를 가진 엔티티로 대상을 바꾸고, 빈 글이거나 그런 엔티티가 없으면 follow 로 돌아온다", () => {
  const d = def({ focus: "camFocus" }, { x: 300, y: 200 });
  d.initial.push({ prefab: "boss", pos: { x: 700, y: 200 } });
  const sys = { ...builtinSystems, look: system({}, "테스트: 2틱째에 보스를 본다", (ctx) => void (ctx.game.tick === 1 && (ctx.game.vars.camFocus = "boss"))) };
  d.systems = [{ use: "look" }];
  assert.deepEqual(validateDef(d, sys), []);
  let s = createState(d, 1);
  near(centre(d, s).x, 300, "처음은 follow");
  s = run(d, s, 80, sys);
  near(centre(d, s).x, 700, "보스로 옮겨 간다");
  s.vars.camFocus = "nobody";
  s = run(d, s, 80, sys);
  near(centre(d, s).x, 300, "그런 엔티티가 없으면 follow");
});

test("rooms: 따라가는 엔티티가 든 첫 방 안에만 카메라가 머물고, 방 밖이면 월드 경계", () => {
  const room = { x: 400, y: 100, width: 300, height: 150 };
  const inRoom = def({ rooms: [room] }, { x: 420, y: 120 });
  assert.deepEqual(createState(inRoom, 1).camera, { x: 400, y: 100, zoom: 1, room: 0 }, "방 왼쪽 위에 붙는다");
  const right = def({ rooms: [room] }, { x: 690, y: 240 });
  assert.deepEqual(createState(right, 1).camera, { x: 500, y: 150, zoom: 1, room: 0 }, "방 오른쪽 아래 (700−200, 250−100)");
  const outside = def({ rooms: [room] }, { x: 300, y: 120 });
  assert.deepEqual(createState(outside, 1).camera, { x: 200, y: 70, zoom: 1 }, "방 밖은 월드 안에서 대상 가운데");
  const look = def({ rooms: [room], lookahead: 100 }, { x: 390, y: 120 });
  look.initial[0].facing = 1;
  assert.equal(createState(look, 1).camera.x, 390, "방은 앞보기·offset 없이 엔티티 중심으로 고른다 (앞보기 점 490 은 방 안이지만 엔티티는 밖)");
  const two = def({ rooms: [{ x: 0, y: 0, width: 600, height: 400 }, { x: 400, y: 0, width: 600, height: 400 }], speed: 1e12 }, { x: 300, y: 200 });
  const ts = createState(two, 1);
  const move = (x: number) => {
    const c = ts.ecs.tables.find((t) => t.components.includes("cam"));
    if (!c) throw new Error("cam");
    core(c).x[0] = x;
    followCamera(two, ts);
    return ts.camera.x;
  };
  near(move(500), 400, "겹친 곳(400~600)에 들어가도 지금 방(첫 방, 오른쪽 끝 600−200)에 머문다");
  near(move(650), 550, "그 방을 나가면 다음 방");
  near(move(500), 400, "돌아와도 겹친 곳에서는 지금 방(둘째 방, 왼쪽 끝 400)");
  near(move(450), 400, "겹친 곳 안쪽으로 더 가도 지금 방");
  near(move(450), 400, "다음 틱에도 그대로 (첫 방으로 넘어가지 않는다)");
  assert.equal(ts.camera.room, 1, "지금 방 번호는 state.camera.room");
  near(move(300), 200, "지금 방을 나가면 첫 방");
  const small = def({ rooms: [{ x: 400, y: 100, width: 100, height: 50 }] }, { x: 450, y: 120 });
  assert.deepEqual(createState(small, 1).camera, { x: 400, y: 100, zoom: 1, room: 0 }, "화면보다 작은 방은 왼쪽·위에 맞춘다");
});

test("카메라 검증: focus 는 문자열 변수, speed 는 양수·숫자 변수, fit·rooms·deadzone 값 범위, 3D(orbit) 와 2D 전용 값은 함께 못 쓴다", () => {
  const bad = (camera: Omit<CameraDef, "follow">, word: string) => {
    const d = def(camera);
    assert.ok(validateDef(d, builtinSystems).some((e) => e.includes(word)), `${JSON.stringify(camera)} → ${word}`);
  };
  assert.deepEqual(validateDef(def({ focus: "camFocus", speed: "camSpeed", deadzone: { width: 40, height: 20 }, fit: { margin: 10, minZoom: 0.5 }, rooms: [{ x: 0, y: 0, width: 300, height: 200 }] }), builtinSystems), []);
  bad({ focus: "camSpeed" }, "camera.focus");
  bad({ speed: "camFocus" }, "camera.speed");
  bad({ speed: 0 }, "camera.speed");
  bad({ fit: { margin: 60, minZoom: 0.5 } }, "camera.fit.margin");
  bad({ fit: { margin: 10, minZoom: 0 } }, "camera.fit.minZoom");
  bad({ rooms: [{ x: 0, y: 0, width: 0, height: 10 }] }, "camera.rooms[0]");
  bad({ deadzone: { width: -1, height: 10 } }, "camera.deadzone");
  bad({ orbit: { distance: 100 }, deadzone: { width: 10, height: 10 } }, "deadzone");
});
