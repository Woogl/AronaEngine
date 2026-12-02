// 3D 그림 테스트: 입체 정의 검증, 3D 카메라(따라가기·눈 자리·화면에 비친 자리), 그리기 목록의 mesh 명령.
import assert from "node:assert/strict";
import { test } from "node:test";
import { followCamera, orbitView, projectPoint } from "./camera.ts";
import { buildFrame } from "./draw.ts";
import { cosSin } from "./math.ts";
import { builtinSystems } from "./systems.ts";
import { uiProblems } from "./ui.ts";
import { validateDef } from "./validate.ts";
import { createState, step } from "./world.ts";
import type { GameDef, SolidSpriteDef } from "./types.ts";

/** look.angle 90 도를 z 축 둘레 쿼터니언으로: [cos 45, sin 45] */
const TURN = cosSin(45);
const crate: SolidSpriteDef = { solids: [{ shape: "box", size: [10, 10, 10], at: [0, 0, 5], color: "#a52" }] };
const def = (patch: Partial<GameDef> = {}): GameDef => ({
  id: "t",
  title: "t",
  description: "t",
  tickRate: 10,
  world: { width: 200, height: 100, background: "#123" },
  actions: {},
  vars: { turn: 0 },
  components: { hero: {} },
  sprites: { crate, dot: { pixels: ["a"], palette: { a: "#f00" } } },
  prefabs: {
    hero: { components: { hero: {}, height: { z: 30, tall: 20 }, look: { angle: 90, scale: 2 } }, sprite: "crate", color: "#f00" },
    box: { sprite: "crate" },
    panel: { collider: { w: 20, h: 10 }, color: "#000" },
  },
  initial: [{ prefab: "panel", pos: { x: 50, y: 20 } }, { prefab: "hero", pos: { x: 120, y: 40 } }, { prefab: "box", pos: { x: 10, y: 10 } }],
  systems: [],
  camera: { follow: "hero", orbit: { distance: 100 } },
  ...patch,
});

test("검증: 입체 조각의 도형·크기·자리·색, 3D 카메라와 빛의 값", () => {
  assert.deepEqual(validateDef(def(), builtinSystems), []);
  const bad = (patch: Partial<GameDef>, part: string) => assert.ok(validateDef(def(patch), builtinSystems).some((e) => e.includes(part)), `${part} 오류가 없다`);
  const solids = (s: object) => ({ sprites: { crate: { solids: [{ ...crate.solids[0], ...s }] } as SolidSpriteDef } });
  bad(solids({ shape: "pyramid" }), "solids[0].shape");
  bad(solids({ size: [10, 0, 10] }), "solids[0].size");
  bad(solids({ at: [1, 2] }), "solids[0].at");
  bad(solids({ turn: [90] }), "solids[0].turn");
  bad({ light: { shadow: { range: 0 } } }, "light.shadow");
  bad({ light: { shadow: null } } as unknown as Partial<GameDef>, "light.shadow");
  bad({ light: { fog: null } } as unknown as Partial<GameDef>, "light.fog");
  bad({ light: { shadow: { range: 100, strength: 2 } } }, "light.shadow");
  bad({ sprites: { crate: { solids: [] } } }, "sprites.crate.solids");
  bad({ camera: { follow: "hero", orbit: { distance: 0 } } }, "camera.orbit.distance");
  bad({ camera: { follow: "hero", orbit: { distance: "nope" } } }, "camera.orbit.distance");
  bad({ camera: { follow: "hero", orbit: { distance: 100, yaw: "missing" } } }, "camera.orbit.yaw");
  bad({ camera: { follow: "hero", orbit: { distance: 100 }, lookahead: 10 } }, "orbit 과 lookahead");
  bad({ dark: "#202030" }, "dark: 2D 어둠은 3D 씬(camera.orbit)에 쓸 수 없다");
  assert.deepEqual(validateDef(def({ dark: "#fff" }), builtinSystems), [], "#fff 는 어둠 없음이라 3D 씬에도 적을 수 있다");
  bad({ hud: [{ repeat: "turn", icon: "crate", x: 0, y: 0 }] }, "hud: 없는 스프라이트 icon");
  bad({ backdrop: { layers: [{ sprite: "crate", y: 0 }] } }, "backdrop.layers");
  bad({ sprites: { crate, doll: { size: { x: 10, y: 10 }, bones: [{ name: "body", x: 0, y: 0, sprite: "crate" }] } } }, "bones[0].sprite");
  bad({ light: { from: [0, 0, 0] } }, "light.from");
  bad({ light: { ambient: 2 } }, "light.ambient");
  bad({ light: { fog: { color: "#fff", start: 10, end: 5 } } }, "light.fog");
});

test("검증: 3D 그림을 쓰는 처음 엔티티는 camera.orbit 이 있는 씬에만 둔다", () => {
  assert.ok(validateDef(def({ camera: undefined }), builtinSystems).some((e) => e.includes("camera.orbit 이 있는 씬에서만")));
  const scenes = { flat: { initial: [{ prefab: "box", pos: { x: 0, y: 0 } }] }, deep: { camera: { follow: "hero", orbit: { distance: 50 } }, initial: [{ prefab: "box", pos: { x: 0, y: 0 } }] } };
  const errs = validateDef(def({ camera: undefined, initial: [], scenes, startScene: "deep" }), builtinSystems);
  assert.deepEqual(errs.filter((e) => e.includes("camera.orbit")).map((e) => e.split(":")[0]), ["scenes.flat.initial"]);
});

test("3D 카메라: 바라보는 점은 따라가는 엔티티의 가운데(발 높이 + 몸 높이 절반)로 다가가고, 씬에 들어갈 때는 바로 맞춘다", () => {
  const d = def();
  const s = createState(d, 1);
  assert.deepEqual(s.camera, { x: 0, y: 0, zoom: 1, look: { x: 120, y: 40, z: 40 } }, "화면 층의 카메라(x·y·zoom)는 그대로다");
  s.camera = { x: 0, y: 0, zoom: 1, look: { x: 0, y: 0, z: 0 } };
  followCamera(d, s);
  const at = s.camera.look ?? { x: 0, y: 0, z: 0 };
  assert.ok(at.x > 0 && at.x < 120 && at.z > 0 && at.z < 40 && s.camera.x === 0, "한 틱에 일부만 다가간다");
  const none = createState(def({ initial: [] }), 1);
  assert.deepEqual(none.camera.look, { x: 100, y: 50, z: 0 }, "따라갈 엔티티가 없으면 월드 가운데 바닥");
});

test("3D 카메라의 눈: 기본은 2D 화면처럼 -y 쪽을 보며 pitch 만큼 내려다보고, 값은 숫자나 변수에서 읽는다", () => {
  const cam = { x: 0, y: 0, zoom: 1, look: { x: 0, y: 0, z: 0 } };
  const v = orbitView(def({ camera: { follow: "hero", orbit: { distance: 100, pitch: 30 } } }), cam, {})!;
  assert.ok(Math.abs(v.eye[0]) < 1e-9 && Math.abs(v.eye[1] - 100 * Math.cos(Math.PI / 6)) < 1e-9 && Math.abs(v.eye[2] - 50) < 1e-9, `눈 ${v.eye}`);
  assert.equal(v.fov, 40);
  const east = orbitView(def({ camera: { follow: "hero", orbit: { distance: "far", pitch: 0, yaw: "turn" } } }), cam, { far: 10, turn: 0 })!;
  assert.deepEqual(east.eye.map((n) => Math.round(n * 1e9) / 1e9), [-10, 0, 0], "yaw 0 은 +x 를 본다: 눈은 -x 쪽에");
  const wide = (fov: number) => orbitView(def({ camera: { follow: "hero", orbit: { distance: 100, fov: "fov" } } }), cam, { fov })!.fov;
  assert.deepEqual([wide(65), wide(0), wide(400)], [65, 1, 179], "fov 도 변수에서 읽고, 넘친 값은 1~179 로 자른다");
  assert.equal(orbitView(def({ camera: undefined }), cam, {}), undefined);
});

test("화면에 비친 자리: 바라보는 점은 화면 가운데, 오른쪽(+x)·위(+z)의 점은 화면 오른쪽·위쪽, 눈 뒤는 없다", () => {
  const v = orbitView(def(), { x: 0, y: 0, zoom: 1, look: { x: 0, y: 0, z: 0 } }, {})!;
  const size = { width: 200, height: 100 };
  const at = (x: number, y: number, z: number) => projectPoint(v, size, x, y, z);
  const mid = at(0, 0, 0)!;
  assert.ok(Math.abs(mid.x - 100) < 1e-9 && Math.abs(mid.y - 50) < 1e-9);
  assert.ok(at(10, 0, 0)!.x > 100 && at(0, 0, 10)!.y < 50 && at(0, -10, 0)!.y < 50, "오른쪽·위·먼 쪽");
  assert.ok(at(0, -40, 0)!.k < mid.k, "멀수록 작게 보인다");
  assert.equal(at(0, 1000, 0), undefined);
  const shaken = projectPoint({ ...v, shift: { x: 3, y: -2 } }, size, 0, 0, 0)!;
  assert.ok(Math.abs(shaken.x - 103) < 1e-9 && Math.abs(shaken.y - 48) < 1e-9, "흔들림만큼 옮겨진다");
});

test("그리기 목록: 3D 씬의 입체는 발 자리·돌리기·배율·곱하는 색을 담은 mesh 명령으로 먼저 나오고, 화면 층(그림 없는 엔티티)은 그 위에 카메라 없이 그린다", () => {
  const d = def();
  const f = buildFrame(d, createState(d, 1));
  assert.deepEqual(f.cmds.map((c) => c.k), ["rect", "mesh", "mesh", "rect"]);
  const hero = f.cmds[1], panel = f.cmds[3];
  assert.ok(hero.k === "mesh" && hero.mesh === d.sprites?.crate);
  assert.deepEqual({ ...hero, mesh: 0, view: 0 }, { k: "mesh", mesh: 0, view: 0, color: "#f00", at: Float32Array.of(120, 40, 30, 2, 1, 0, 0, TURN[1], TURN[0]) }, "at: x, y, z, scale, alpha, 쿼터니언 x·y·z·w (look.angle 90 = z 축 둘레 돌리기)");
  const box = f.cmds[2];
  assert.ok(box.k === "mesh" && box.at[2] === 0 && box.at[7] === 0 && box.at[8] === 1 && box.view === hero.view, "height 가 없으면 바닥, look 이 없으면 안 돌린 쿼터니언, 같은 씬은 같은 눈");
  assert.deepEqual(panel, { k: "rect", x: 40, y: 15, w: 20, h: 10, color: "#000" }, "화면 좌표 그대로");
});

test("그리기 목록: 같은 입체·같은 색은 mesh 명령 하나에 번호 순서로 모이고, 색이 다르면 따로 나온다. 비치기(look.alpha)는 at 에 담긴다", () => {
  const base = def();
  const d = def({
    prefabs: { ...base.prefabs, ghost: { sprite: "crate", components: { look: { alpha: 0.5 } } } },
    initial: [{ prefab: "hero", pos: { x: 1, y: 2 } }, { prefab: "box", pos: { x: 3, y: 4 } }, { prefab: "hero", pos: { x: 5, y: 6 } }, { prefab: "ghost", pos: { x: 7, y: 8 } }, { prefab: "box", pos: { x: 9, y: 10 } }],
  });
  const meshes = buildFrame(d, createState(d, 1)).cmds.flatMap((c) => (c.k === "mesh" ? [c] : []));
  assert.deepEqual(meshes.map((c) => c.color), ["#f00", meshes[1].color], "처음 나온 순서대로 두 묶음");
  assert.notEqual(meshes[1].color, "#f00");
  assert.deepEqual(meshes[0].at, Float32Array.of(1, 2, 30, 2, 1, 0, 0, TURN[1], TURN[0], 5, 6, 30, 2, 1, 0, 0, TURN[1], TURN[0]));
  assert.deepEqual(meshes[1].at, Float32Array.of(3, 4, 0, 1, 1, 0, 0, 0, 1, 7, 8, 0, 1, 0.5, 0, 0, 0, 1, 9, 10, 0, 1, 1, 0, 0, 0, 1));
  assert.ok(meshes.every((c) => c.mesh === d.sprites?.crate && c.view === meshes[0].view));
});

test("그리기 목록: 3D 씬의 unlit 입체는 따로 묶여 unlit 이 붙고, glow 엔티티는 바라보는 점에서 가까운 것부터 눈의 점광원이 된다", () => {
  const base = def();
  const lamps = Array.from({ length: 18 }, (_, i) => ({ prefab: "lamp", pos: { x: 120 + i * 10, y: 40 } }));
  const d = def({
    prefabs: { ...base.prefabs, neon: { sprite: "crate", components: { unlit: {} } }, lamp: { collider: { w: 0, h: 0 }, components: { glow: { r: 50, color: "#0ff" }, height: { z: 10, tall: 20 } } }, dim: { collider: { w: 0, h: 0 }, components: { glow: { r: 50 }, look: { alpha: 0 } } } },
    initial: [{ prefab: "box", pos: { x: 1, y: 2 } }, { prefab: "neon", pos: { x: 3, y: 4 } }, { prefab: "box", pos: { x: 5, y: 6 } }, { prefab: "dim", pos: { x: 120, y: 40 } }, ...lamps, { prefab: "hero", pos: { x: 120, y: 40 } }],
  });
  const s = createState(d, 1);
  const meshes = buildFrame(d, s).cmds.flatMap((c) => (c.k === "mesh" ? [c] : []));
  const crates = meshes.filter((c) => c.color !== "#f00");
  assert.deepEqual(crates.map((c) => [c.unlit, c.at.length / 9]), [[undefined, 2], [true, 1]], "같은 입체·색이라도 unlit 은 다른 묶음");
  const points = meshes[0].view.light.points ?? [];
  assert.equal(points.length, 16, "16개까지 (투명한 glow 는 빼고)");
  assert.deepEqual(points[0], { x: 120, y: 40, z: 20, r: 50, color: "#0ff", strength: 1 }, "가장 가까운 것부터, 몸 가운데 높이");
  assert.ok(points.every((p) => p.x <= 270), "먼 두 개가 빠진다");
});

test("그리기 목록: tilt 가 있으면 쿼터니언이 at 에 담기고, 몸 가운데(발 + tall/2) 둘레로 돌도록 발 자리를 옮긴다", () => {
  const h = Math.SQRT1_2; // x 축 둘레로 90도: 몸의 위(+z)가 -y 쪽으로 눕는다
  const d = def({ prefabs: { hero: { components: { hero: {}, height: { z: 30, tall: 20 }, tilt: { x: h, y: 0, z: 0, w: h } }, sprite: "crate" } }, initial: [{ prefab: "hero", pos: { x: 120, y: 40 } }] });
  const [m] = buildFrame(d, createState(d, 1)).cmds.flatMap((c) => (c.k === "mesh" ? [c] : []));
  const near = (a: number, b: number) => Math.abs(a - b) < 1e-4;
  // 가운데는 (120, 40, 40). 누운 몸의 발은 가운데에서 +y 로 tall/2 = 10 떨어진 (120, 50, 40)
  assert.ok(near(m.at[0], 120) && near(m.at[1], 50) && near(m.at[2], 40), `발 자리 ${m.at.slice(0, 3)}`);
  assert.ok(near(m.at[5], h) && near(m.at[6], 0) && near(m.at[7], 0) && near(m.at[8], h), "쿼터니언 x, y, z, w");
});

test("그리기 목록: 3D 카메라가 없는 씬에서는 입체를 그리지 않고, 화면 흔들림은 눈에 실린다", () => {
  const flat = def({ camera: undefined });
  assert.deepEqual(buildFrame(flat, createState(flat, 1)).cmds.map((c) => c.k), ["rect", "rect"]);
  const d = def();
  const f = buildFrame(d, createState(d, 1), { shake: { x: 4, y: 0 } });
  const m = f.cmds[1];
  assert.ok(m.k === "mesh" && m.view.shift?.x === -4);
  assert.deepEqual(f.cmds[3], { k: "rect", x: 40, y: 15, w: 20, h: 10, color: "#000" }, "화면 층은 흔들리지 않는다");
});

test("3D 씬도 결정론이다: 같은 입력이면 카메라까지 같은 상태", () => {
  const d = def({ systems: [{ use: "move" }], prefabs: { ...def().prefabs, hero: { components: { hero: {}, height: { z: 3 } }, sprite: "crate", vel: { x: 7, y: -3 } } } });
  const run = () => {
    let s = createState(d, 5);
    for (let i = 0; i < 20; i++) s = step(d, builtinSystems, s, []);
    return JSON.stringify(s);
  };
  assert.equal(run(), run());
  assert.ok(JSON.parse(run()).camera.look.x > 120);
});

test("3D 씬의 화면 층: 화면 안의 버튼은 UI 감사에서 화면 밖이 아니고, 누른 화면 자리 그대로 버튼에 닿는다", () => {
  const base = def();
  const d = def({
    pointer: true,
    actions: { left: { keys: [] }, right: { keys: [] }, up: { keys: [] }, down: { keys: [] }, ok: { keys: [] }, tap: { keys: [], mouse: ["left"] } },
    prefabs: { ...base.prefabs, ok: { components: { button: { emit: "go" } }, collider: { w: 40, h: 20 } } },
    initial: [...base.initial, { prefab: "ok", pos: { x: 30, y: 20 } }],
    systems: [{ use: "focus", with: { confirm: "ok", event: "select", tap: "tap" } }],
  });
  assert.deepEqual(validateDef(d, builtinSystems), []);
  const s = createState(d, 1);
  assert.deepEqual(uiProblems(s, d), []);
  const after = step(d, builtinSystems, s, ["tap", "@30,20"]);
  assert.ok(after.events.some((e) => e.type === "go"), "바라보는 점(120, 40)을 더하지 않고 화면 좌표로 닿는다");
});

test("3D 카메라 값이 NaN 이 되어도 눈 자리는 유한하다", () => {
  const cam = { x: 0, y: 0, zoom: 1, look: { x: 0, y: 0, z: 0 } };
  const v = orbitView(def({ camera: { follow: "hero", orbit: { distance: "far", pitch: "turn", yaw: "turn" } } }), cam, { far: NaN, turn: NaN })!;
  assert.ok(v.eye.every((n) => Number.isFinite(n)), JSON.stringify(v.eye));
});

const withModel = (patch: Partial<GameDef> = {}): GameDef => {
  const base = def();
  return def({
    models: { fox: { src: "data:model/gltf-binary;base64,AAAA", clips: { Run: 2 }, size: [10, 4, 6], bones: ["hips", "foot"] } },
    sprites: { ...base.sprites, fox: { model: "fox", scale: 0.5 } },
    animations: { fox_run: { model: "fox", clip: "Run", speed: 2 }, fox_once: { model: "fox", clip: "Run", loop: false } },
    prefabs: { ...base.prefabs, box: { sprite: "fox" }, hero: { ...base.prefabs.hero, sprite: "fox_run" } },
    ...patch,
  });
};

test("검증: 모델 그림은 models 에 있는 모델만, 모델 애니메이션은 모델 그림과 그 모델에 든 클립만, 3D 씬의 엔티티 sprite 로만", () => {
  assert.deepEqual(validateDef(withModel(), builtinSystems), []);
  const bad = (patch: Partial<GameDef>, part: string) => assert.ok(validateDef(withModel(patch), builtinSystems).some((e) => e.includes(part)), `${part} 오류가 없다: ${validateDef(withModel(patch), builtinSystems).join(" / ")}`);
  const base = withModel();
  bad({ models: {} }, 'sprites.fox.model: 없는 모델 "fox"');
  bad({ models: { fox: { src: "fox.glb", clips: {}, size: [1, 1, 1], bones: [] } } }, "models.fox");
  bad({ sprites: { ...base.sprites, fox: { model: "fox", scale: 0 } } }, "sprites.fox.scale");
  bad({ animations: { fox_run: { model: "fox", clip: "Fly" } } }, 'animations.fox_run.clip: 모델에 없는 클립 "Fly" (가능: Run)');
  bad({ animations: { fox_run: { model: "crate", clip: "Run" } } }, "animations.fox_run.model");
  bad({ animations: { fox_run: { model: "fox", clip: "Run", speed: 0 } } }, "animations.fox_run.speed");
  bad({ camera: undefined }, "camera.orbit 이 있는 씬에서만");
  bad({ sprites: { ...base.sprites, crate: { ...crate, scale: 2 } as SolidSpriteDef } }, "sprites.crate.scale: model 과 함께만");
  bad({ hud: [{ repeat: "turn", icon: "fox", x: 0, y: 0 }] }, "hud: 없는 스프라이트 icon");
});

test("그리기 목록: 모델은 mesh 명령으로, 모델 애니메이션은 클립 이름과 흐른 시간(빠르기 배율 적용)을 pose 에 담는다", () => {
  const d = withModel();
  let s = createState(d, 1);
  for (let i = 0; i < 5; i++) s = step(d, builtinSystems, s, []);
  const meshes = buildFrame(d, s).cmds.flatMap((c) => (c.k === "mesh" ? [c] : []));
  assert.equal(meshes.length, 2);
  const [hero, box] = meshes;
  assert.ok(hero.mesh === d.sprites?.fox && box.mesh === d.sprites?.fox);
  assert.deepEqual(hero.pose, { clip: "Run", seconds: 1, loop: true }, "5틱 / 10틱레이트 × speed 2");
  assert.equal(box.pose, undefined, "애니메이션이 아니면 쉬는 자세");
  const once = withModel({ prefabs: { ...d.prefabs, hero: { ...d.prefabs.hero, sprite: "fox_once" } } });
  const cmd = buildFrame(once, createState(once, 1)).cmds.find((c) => c.k === "mesh");
  assert.deepEqual(cmd?.k === "mesh" && cmd.pose, { clip: "Run", seconds: 0, loop: false });
});

test("crossfade: 같은 모델의 다른 클립으로 바꾸면 seconds 동안 앞 클립 자세(pose.from)에서 비중 mix 를 0 → 1 로 옮긴다", () => {
  const base = withModel();
  const d = withModel({
    models: { fox: { src: "data:model/gltf-binary;base64,AAAA", clips: { Run: 2, Idle: 1 }, size: [10, 4, 6], bones: ["hips", "spine"] } },
    animations: { ...base.animations, fox_idle: { model: "fox", clip: "Idle" } },
    prefabs: { ...base.prefabs, box: { sprite: "crate" }, hero: { ...base.prefabs.hero, sprite: "fox_run", components: { ...base.prefabs.hero.components, crossfade: { seconds: 0.4 } } } },
  });
  assert.deepEqual(validateDef(d, builtinSystems), []);
  let s = createState(d, 1);
  for (let i = 0; i < 3; i++) s = step(d, builtinSystems, s, []);
  const heroPose = () => buildFrame(d, s).cmds.flatMap((c) => (c.k === "mesh" && c.pose ? [c.pose] : []))[0];
  assert.equal(heroPose().from, undefined, "바꾸기 전에는 섞지 않는다");
  const t = s.ecs.tables.find((x) => x.components.includes("crossfade"))!;
  t.cols.sprite[0] = "fox_idle";
  s = step(d, builtinSystems, s, []); // 이 틱 끝에 바뀐 것을 본다: animStart = 3, 앞 클립 fox_run 은 0 부터
  s = step(d, builtinSystems, s, []);
  const p = heroPose();
  assert.equal(p.clip, "Idle");
  assert.equal(p.from?.clip, "Run");
  assert.ok(Math.abs((p.from?.seconds ?? 0) - 1) < 1e-9, "앞 클립 시계는 그대로 흐른다: 5틱 / 10 × speed 2");
  assert.ok(p.from && p.from.mix > 0 && p.from.mix < 1, `넘어가는 중: ${p.from?.mix}`);
  for (let i = 0; i < 4; i++) s = step(d, builtinSystems, s, []);
  assert.equal(heroPose().from, undefined, "seconds 가 지나면 새 클립만");
});

test("layer: 같은 모델의 클립 애니메이션을 겹치면 pose.layer 가 fade 동안 0 → 1, 끄면 1 → 0 으로 가고 다 꺼지면 지운다", () => {
  const base = withModel();
  const d = withModel({
    animations: { ...base.animations, fox_wave: { model: "fox", clip: "Run", loop: false } },
    prefabs: { ...base.prefabs, hero: { ...base.prefabs.hero, components: { ...base.prefabs.hero.components, layer: { bone: "hips", fade: 0.3 } } } },
  });
  assert.deepEqual(validateDef(d, builtinSystems), []);
  const wrong = (layer: Record<string, string>, part: string) => {
    const errs = validateDef(withModel({ ...d, prefabs: { ...d.prefabs, hero: { ...d.prefabs.hero, components: { ...d.prefabs.hero.components, layer } } } }), builtinSystems);
    assert.ok(errs.some((e) => e.includes(part)), errs.join(" / "));
  };
  wrong({ bone: "tail" }, 'layer.bone: 모델 "fox" 의 뼈 이름 (가능: hips, foot)');
  wrong({ bone: "hips", sprite: "dot" }, "layer.sprite");
  let s = createState(d, 1);
  s = step(d, builtinSystems, s, []);
  const layer = () => buildFrame(d, s).cmds.flatMap((c) => (c.k === "mesh" && c.pose ? [c.pose] : []))[0].layer;
  assert.equal(layer(), undefined, "켜기 전");
  const t = s.ecs.tables.find((x) => x.components.includes("layer"))!;
  t.cols["layer.sprite"][0] = "fox_wave";
  s = step(d, builtinSystems, s, []);
  s = step(d, builtinSystems, s, []);
  const on = layer();
  assert.equal(on?.clip, "Run");
  assert.equal(on?.bone, "hips");
  assert.ok(on && on.mix > 0 && on.mix < 1 && on.seconds === 0.2 && on.loop === false, JSON.stringify(on));
  for (let i = 0; i < 3; i++) s = step(d, builtinSystems, s, []);
  assert.equal(layer()?.mix, 1);
  s.ecs.tables.find((x) => x.components.includes("layer"))!.cols["layer.sprite"][0] = "";
  s = step(d, builtinSystems, s, []);
  s = step(d, builtinSystems, s, []);
  const off = layer();
  assert.ok(off && off.mix > 0 && off.mix < 1, `끄는 중: ${off?.mix}`);
  // 꺼지는 중에 다시 켜면 그때의 비중에서 이어 섞는다 (0 으로 떨어지지 않는다)
  const fork = structuredClone(s);
  fork.ecs.tables.find((x) => x.components.includes("layer"))!.cols["layer.sprite"][0] = "fox_wave";
  const again = buildFrame(d, step(d, builtinSystems, fork, [])).cmds.flatMap((c) => (c.k === "mesh" && c.pose ? [c.pose] : []))[0].layer;
  assert.ok(again && again.mix >= off.mix - 0.2 && again.seconds === 0.1, `이어 섞기: ${again?.mix} (끄던 비중 ${off.mix})`);
  for (let i = 0; i < 3; i++) s = step(d, builtinSystems, s, []);
  assert.equal(layer(), undefined, "fade 가 지나면 없다");
  assert.equal(s.ecs.tables.find((x) => x.components.includes("layer"))!.cols["layer.shown"][0], "");
});

test("발 맞추기: 모델 그림에 feet 가 있고 지형 위에 서 있으면 모델의 앞·옆으로 잰 비탈을 pose.ground 에 담는다 (떠 있거나 평평하면 없다)", () => {
  const base = withModel();
  // x 로 갈수록 0.5 씩 오른다. 영웅은 (120, 40) 에서 look.angle 90 으로 +y 를 본다: 앞으로는 평평하고 옆(+y 쪽 = 월드 -x)으로는 내려간다
  const ramp = { cell: 100, heights: [[0, 50, 100], [0, 50, 100]], color: "#484" };
  const d = withModel({ terrain: ramp, sprites: { ...base.sprites, fox: { model: "fox", scale: 0.5, feet: ["foot"] } }, prefabs: { ...base.prefabs, hero: { ...base.prefabs.hero, components: { ...base.prefabs.hero.components, height: { z: 60, tall: 20 } } } } });
  assert.deepEqual(validateDef(d, builtinSystems), []);
  assert.ok(validateDef(withModel({ ...d, sprites: { ...d.sprites, fox: { model: "fox", feet: ["paw"] } } }), builtinSystems).some((e) => e.includes("sprites.fox.feet")));
  const ground = (dd: GameDef, z?: number) => {
    const s = createState(dd, 1);
    if (z !== undefined) s.ecs.tables.find((x) => x.components.includes("hero"))!.cols["height.z"][0] = z;
    return buildFrame(dd, s).cmds.flatMap((c) => (c.k === "mesh" && c.pose ? [c.pose] : []))[0].ground;
  };
  assert.deepEqual(ground(d), { forward: 0, side: -0.5 });
  assert.equal(ground(d, 90), undefined, "떠 있으면 없다");
  assert.equal(ground(withModel({ ...d, terrain: { ...ramp, heights: [[60, 60, 60], [60, 60, 60]] } })), undefined, "평평하면 없다");
  assert.equal(ground(withModel({ ...d, sprites: { ...d.sprites, fox: { model: "fox", scale: 0.5 } } })), undefined, "feet 가 없으면 없다");
});

test("그리기 목록: 3D 입체도 look.tint·mix 와 flash 로 색을 바꾼다 (따로 묶이고 mesh 명령에 tint·mix 가 실린다)", () => {
  const base = def();
  const d = def({
    prefabs: { ...base.prefabs, glowing: { sprite: "crate", components: { look: { tint: "#ff0", mix: 0.4 } } }, hit: { sprite: "crate", components: { flash: { ticks: 3, color: "#fff" } } } },
    initial: [{ prefab: "box", pos: { x: 1, y: 2 } }, { prefab: "glowing", pos: { x: 3, y: 4 } }, { prefab: "hit", pos: { x: 5, y: 6 } }, { prefab: "box", pos: { x: 7, y: 8 } }],
  });
  const meshes = buildFrame(d, createState(d, 1)).cmds.flatMap((c) => (c.k === "mesh" ? [c] : []));
  assert.deepEqual(meshes.map((c) => [c.tint, c.mix, c.at.length / 9]), [[undefined, undefined, 2], ["#ff0", 0.4, 1], ["#fff", 1, 1]], "바꾸지 않는 입체끼리 한 묶음, 강조·번쩍임은 따로");
});

test("orbit.avoid: 바라보는 점과 눈 사이의 avoid 상자·지형 앞까지 카메라를 당기고, 트이면 따라가는 빠르기로 다시 물러난다", () => {
  const base = def();
  const d = def({
    components: { hero: {}, wall: {} },
    prefabs: { ...base.prefabs, wall: { components: { wall: {}, height: { tall: 200 } }, collider: { w: 40, h: 10 }, sprite: "crate" } },
    initial: [{ prefab: "hero", pos: { x: 120, y: 40 } }, { prefab: "wall", pos: { x: 120, y: 80 } }],
    camera: { follow: "hero", orbit: { distance: 100, avoid: "wall" } },
  });
  assert.deepEqual(validateDef(d, builtinSystems), []);
  assert.ok(validateDef(def({ camera: { follow: "hero", orbit: { distance: 100, avoid: "nope" } } }), builtinSystems).some((e) => e.includes("camera.orbit.avoid")));
  let s = createState(d, 1);
  s = step(d, builtinSystems, s, []);
  // 기본 yaw -90·pitch 35: 눈은 +y 쪽 위. 벽 앞면(y 75)에서 AVOID_PAD 12 만큼 앞 = y 63, 바라보는 점 y 40 에서 23 / cos 35
  const want = 23 / cosSin(35)[0];
  assert.ok(Math.abs((s.camera.reach ?? 0) - want) < 1e-6, `reach ${s.camera.reach} ≈ ${want}`);
  const view = buildFrame(d, s).cmds.find((c) => c.k === "mesh");
  assert.ok(view?.k === "mesh" && view.view.eye[1] < 75, `눈이 벽 앞: ${view?.k === "mesh" && view.view.eye}`);
  const wall = s.ecs.tables.find((t) => t.components.includes("wall"))!;
  wall.cols.x[0] = 1000; // 벽을 치우면 한 번에 튀지 않고 물러난다
  s = step(d, builtinSystems, s, []);
  const r1 = s.camera.reach ?? 0;
  assert.ok(r1 > want && r1 < 100, `물러나는 중: ${r1}`);
  for (let i = 0; i < 60; i++) s = step(d, builtinSystems, s, []);
  assert.ok(Math.abs((s.camera.reach ?? 0) - 100) < 0.01, `다 물러남: ${s.camera.reach}`);
  // 지형: 뒤쪽 언덕이 눈을 가리면 땅 위로 당긴다
  const hill = def({ terrain: { cell: 20, color: "#3a5", heights: Array.from({ length: 11 }, (_, y) => Array.from({ length: 11 }, () => (y >= 4 ? 200 : 0))) }, camera: { follow: "hero", orbit: { distance: 100, avoid: "hero" } } });
  const h = step(hill, builtinSystems, createState(hill, 1), []);
  assert.ok((h.camera.reach ?? 100) < 100, `언덕에 막힘: ${h.camera.reach}`);
  // 평평한 땅에 낮게 선 엔티티 (바라보는 점이 땅 위 여유보다 낮다): 땅 때문에 1인칭으로 붙지 않는다
  const flat = def({ terrain: { cell: 20, color: "#3a5", heights: Array.from({ length: 11 }, () => Array.from({ length: 11 }, () => 0)) }, prefabs: { ...base.prefabs, hero: { ...base.prefabs.hero, components: { hero: {}, height: { z: 0, tall: 4 } } } }, camera: { follow: "hero", orbit: { distance: 100, avoid: "hero" } } });
  assert.equal(step(flat, builtinSystems, createState(flat, 1), []).camera.reach, 100, "평지는 막지 않는다");
  // 등을 벽에 붙인 엔티티 (여유보다 가까운 벽): 벽을 뚫지 않는다
  const back = def({ ...d, initial: [{ prefab: "hero", pos: { x: 120, y: 40 } }, { prefab: "wall", pos: { x: 120, y: 50 } }] });
  const br = step(back, builtinSystems, createState(back, 1), []).camera.reach ?? 100;
  assert.ok(br < 5 / cosSin(35)[0] + 1e-6, `벽(앞면 y 45)보다 앞: ${br}`);
  assert.equal(step(base, builtinSystems, createState(base, 1), []).camera.reach, undefined, "avoid 가 없으면 그대로");
});
