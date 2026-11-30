// 화면 전환(fx.ts): 씬이 바뀌면 앞 절반은 지난 화면을 덮고 뒤 절반은 새 화면을 연다 (렌더 전용이라 그리기 목록만 본다).
import assert from "node:assert/strict";
import { test } from "node:test";
import { createFx, nextParticleCap, transitionCmds } from "./fx.ts";
import { createState, sceneDef } from "../sim/world.ts";
import { orbitView } from "../sim/camera.ts";
import type { Frame } from "../sim/draw.ts";
import { validateDef } from "../sim/validate.ts";
import type { Camera, GameDef, GameEvent } from "../sim/types.ts";

const def = (patch: Partial<GameDef> = {}): GameDef => ({
  id: "t",
  title: "t",
  description: "t",
  tickRate: 60,
  world: { width: 100, height: 80, background: "#000" },
  actions: {},
  vars: {},
  prefabs: {},
  initial: [],
  systems: [],
  startScene: "a",
  scenes: { a: {}, b: { transition: { kind: "wipe", seconds: 2, color: "#123" } } },
  transition: { kind: "fade", seconds: 1 },
  ...patch,
});
const frame = (color: string): Frame => ({ width: 100, height: 80, cmds: [{ k: "rect", x: 0, y: 0, w: 100, h: 80, color }] });
const scene: GameEvent[] = [{ tick: 1, type: "scene", a: 0, b: 0 }];
/** 이벤트가 난 뒤의 씬 (깔린 씬 없음)과 카메라 */
const at = (name: string, camera: Camera = { x: 0, y: 0, zoom: 1 }) => ({ scene: name, below: [], camera, ecs: { tables: [] } });

test("화면 전환 덮개: fade 는 투명도, wipe 는 왼쪽에서 덮고 오른쪽으로 빠지고, iris 는 가운데 구멍이 닫힌다", () => {
  assert.deepEqual(transitionCmds({ kind: "fade" }, 0.25, true, 100, 80), [{ k: "rect", x: 0, y: 0, w: 100, h: 80, color: "#000", alpha: 0.25 }]);
  assert.deepEqual(transitionCmds({ kind: "wipe", color: "#123" }, 0.25, true, 100, 80), [{ k: "rect", x: 0, y: 0, w: 25, h: 80, color: "#123" }]);
  assert.deepEqual(transitionCmds({ kind: "wipe" }, 0.25, false, 100, 80), [{ k: "rect", x: 75, y: 0, w: 25, h: 80, color: "#000" }]);
  const hole = (cover: number) => {
    const c = transitionCmds({ kind: "iris" }, cover, true, 100, 80)[0];
    assert.ok(c.k === "circle" && c.x === 50 && c.y === 40 && c.ring !== undefined);
    return c.r - c.ring;
  };
  const corner = Math.sqrt(50 * 50 + 40 * 40);
  assert.ok(Math.abs(hole(0.5) - corner / 2) < 1e-9 && Math.abs(hole(1)) < 1e-9, "구멍 반지름: 모서리까지의 거리 × (1 − cover)");
  assert.deepEqual(transitionCmds({ kind: "iris" }, 0, true, 100, 80), [], "안 덮을 때는 명령이 없다");
});

test("화면 전환: 앞 절반은 지난 화면 + 덮개, 뒤 절반은 새 화면 + 덮개, 끝나면 그대로. 들어가는 씬의 transition 이 게임 것을 덮어쓴다", () => {
  const fx = createFx(def());
  const old = frame("#old"), next = frame("#new");
  assert.equal(fx.withScreenFx(next), next, "전환이 없으면 그대로");
  fx.onEvents(scene, at("a"), old); // 씬 a 는 게임의 fade 1초
  fx.update(0.25);
  assert.deepEqual(fx.withScreenFx(next).cmds, [...old.cmds, { k: "rect", x: 0, y: 0, w: 100, h: 80, color: "#000", alpha: 0.5 }]);
  fx.update(0.5);
  assert.deepEqual(fx.withScreenFx(next).cmds, [...next.cmds, { k: "rect", x: 0, y: 0, w: 100, h: 80, color: "#000", alpha: 0.5 }]);
  fx.update(0.3);
  assert.equal(fx.withScreenFx(next), next, "끝나면 그대로");
  fx.onEvents(scene, at("b"), old); // 씬 b 는 wipe 2초
  fx.update(0.5);
  assert.deepEqual(fx.withScreenFx(next).cmds, [...old.cmds, { k: "rect", x: 0, y: 0, w: 50, h: 80, color: "#123" }]);
  fx.onEvents(scene, at("a"), next); // 덮는 중에 또 바뀌면 덮인 채로 새 씬을 연다
  assert.deepEqual(fx.withScreenFx(next).cmds, [...next.cmds, { k: "rect", x: 0, y: 0, w: 100, h: 80, color: "#000", alpha: 1 }]);
  fx.update(0.25); // 여는 중 (1초짜리의 3/4 지점, 덮개 0.5)
  const third = frame("#third");
  fx.onEvents(scene, at("a"), next); // 여는 중에 또 바뀌면 지금 덮인 만큼(0.5)에서 지금 화면을 다시 덮는다
  assert.deepEqual(fx.withScreenFx(third).cmds, [...next.cmds, { k: "rect", x: 0, y: 0, w: 100, h: 80, color: "#000", alpha: 0.5 }]);
  fx.clear();
  assert.equal(fx.withScreenFx(next), next, "다시 시작(clear)하면 전환도 끝난다");
  const none = createFx(def({ transition: undefined }));
  none.onEvents(scene, at("a"), old);
  assert.equal(none.withScreenFx(next), next, "transition 이 없는 게임은 그대로");
});

test("화면 전환 검증: 모르는 kind 와 0 이하 seconds 는 거부 (씬의 transition 도)", () => {
  assert.deepEqual(validateDef(def(), {}), []);
  const bad = def({ scenes: { a: {}, b: { transition: { kind: "spin" as "fade", seconds: 0 } } } });
  const errs = validateDef(bad, {});
  assert.ok(errs.some((e) => e.includes("transition.kind")) && errs.some((e) => e.includes("transition.seconds")), errs.join("\n"));
});

test("화면 전환 pixelate·dissolve: 후처리 명령으로 그린다 (pixelate 는 뒤 절반에 color 로 덮임)", () => {
  assert.deepEqual(transitionCmds({ kind: "dissolve", color: "#123" }, 0.25, true, 100, 80), [{ k: "post", dissolve: { color: "#123", amount: 0.25 } }]);
  assert.deepEqual(transitionCmds({ kind: "pixelate" }, 0.5, true, 100, 80), [{ k: "post", pixelate: 4.5 }], "굵기 1 → 짧은 변/10 (80/10 = 8)");
  assert.deepEqual(transitionCmds({ kind: "pixelate" }, 1, false, 100, 80), [{ k: "post", pixelate: 8 }, { k: "rect", x: 0, y: 0, w: 100, h: 80, color: "#000", alpha: 1 }]);
});

test("이벤트 화면 전환(transitionOn): 지금 화면 위에서 덮었다 열고, iris 는 이벤트 자리(화면 좌표)로 닫힌다. 전환 중이면 새로 틀지 않는다", () => {
  const fx = createFx(def({ transition: undefined, transitionOn: { died: { kind: "iris", seconds: 1 } } }));
  const died: GameEvent[] = [{ tick: 1, type: "died", a: 0, b: 0, x: 70, y: 50 }];
  const old = frame("#old"), live = frame("#live");
  fx.onEvents(died, at("a", { x: 40, y: 20, zoom: 2 }), old); // 화면 자리 ((70−40)·2, (50−20)·2) = (60, 60)
  fx.update(0.25);
  const closing = fx.withScreenFx(live).cmds;
  assert.deepEqual(closing.slice(0, 1), live.cmds, "지난 화면(old)이 아니라 지금 화면을 덮는다");
  const ring = closing[1];
  assert.ok(ring.k === "circle" && ring.x === 60 && ring.y === 60, JSON.stringify(ring));
  assert.ok(Math.abs(ring.r - ring.ring! - Math.hypot(60, 60) / 2) < 1e-9, "구멍: 가장 먼 모서리(0,0)까지 × (1 − 0.5)");
  fx.onEvents(died, at("a", { x: 0, y: 0, zoom: 1 }), old); // 전환 중: 무시
  fx.update(0.5); // 여는 중에는 가운데에서 연다
  const opening = fx.withScreenFx(live).cmds[1];
  assert.ok(opening.k === "circle" && opening.x === 50 && opening.y === 40);
  fx.update(0.3);
  assert.equal(fx.withScreenFx(live), live, "끝나면 그대로");
  const both = createFx(def({ transitionOn: { died: { kind: "iris", seconds: 1 } } }));
  both.onEvents([...died, ...scene], at("a"), old); // 같은 틱에 씬도 바뀌면 씬 전환(fade)이 지난 화면을 덮는다
  both.update(0.25);
  assert.deepEqual(both.withScreenFx(live).cmds, [...old.cmds, { k: "rect", x: 0, y: 0, w: 100, h: 80, color: "#000", alpha: 0.5 }]);
  const errs = validateDef(def({ transitionOn: { died: { kind: "spin" as "fade" } } }), {});
  assert.ok(errs.some((e) => e.includes("transitionOn.died.kind")), errs.join("\n"));
});

test("화면 번쩍임(post.flash): 이벤트가 나면 color 로 덮었다가 seconds 동안 줄어든다 (센 것의 색, 색 빼기는 가장 센 만큼). 씬의 post 가 게임 것을 바꾼다", () => {
  const d = def({ post: { flash: { hit: { color: "#f00", strength: 0.8, seconds: 1 }, boom: { strength: 0.2, desaturate: 1, seconds: 1 } } }, scenes: { a: {}, b: { post: {} } } });
  const fx = createFx(d);
  const ev = (type: string): GameEvent[] => [{ tick: 1, type, a: 0, b: 0 }];
  fx.onEvents([...ev("hit"), ...ev("boom")], at("a"), undefined);
  fx.update(0.5);
  assert.deepEqual(fx.withScreenFx(frame("#x")).cmds[1], { k: "post", flash: { color: "#f00", amount: 0.4, desaturate: 0.5 } });
  fx.update(0.5);
  assert.deepEqual(fx.withScreenFx(frame("#x")).cmds.length, 1, "끝나면 그대로");
  fx.onEvents(ev("hit"), at("b"), undefined); // 씬 b 의 post 는 {}: 번쩍임 없음
  assert.equal(fx.withScreenFx(frame("#x")).cmds.length, 1);
  const errs = validateDef(def({ post: { vignette: 2, pixelate: 0.5, grade: { saturation: -1 }, flash: { hit: { strength: 3 } } } }), {});
  for (const k of ["post.vignette", "post.pixelate", "post.grade.saturation", "post.flash.hit"]) assert.ok(errs.some((e) => e.includes(k)), `${k}: ${errs.join("\n")}`);
});

test("화면 흔들림: 오프셋은 update 때만 새로 뽑고(멈춘 화면은 다시 그려도 그대로), clear 뒤에는 같은 순서로 다시 나온다", () => {
  const fx = createFx(def({ shake: { hit: 8 } }));
  const hit: GameEvent[] = [{ tick: 1, type: "hit", a: 0, b: 0 }];
  const run = () => {
    fx.onEvents(hit, at("a"), undefined);
    const offsets = [];
    for (let i = 0; i < 3; i++) {
      fx.update(1 / 60);
      offsets.push(fx.shakeOffset());
      assert.deepEqual(fx.shakeOffset(), offsets[i]); // 같은 update 안에서는 같은 값
    }
    return offsets;
  };
  const first = run();
  assert.ok(first[0].x !== 0 || first[0].y !== 0);
  assert.notDeepEqual(first[0], first[1]);
  fx.clear();
  assert.deepEqual(fx.shakeOffset(), { x: 0, y: 0 });
  assert.deepEqual(run(), first);
});

test("emitter: 엔티티 자리의 상자 안에서 1초에 rate 개씩 계속 낸다 (rate 0 은 쉼, 없는 엔티티는 잊는다)", () => {
  const d: GameDef = {
    ...def(),
    particles: { smoke: { speed: [0, 0], lifespan: 10, colors: ["#fff"], size: 2 } },
    prefabs: {
      vent: { components: { emitter: { particles: "smoke", rate: 4, x: 10, y: -20, w: 8, h: 0 } } },
      idle: { components: { emitter: { particles: "smoke", rate: 0 } } },
    },
    initial: [{ prefab: "vent", pos: { x: 100, y: 50 } }, { prefab: "idle", pos: { x: 0, y: 0 } }],
  };
  const state = createState(d, 1);
  const fx = createFx(d);
  fx.emit(state, 0.2); // 0.8 개: 아직
  assert.equal(fx.count, 0);
  fx.emit(state, 0.2); // 1.6 개: 하나
  assert.equal(fx.count, 1);
  fx.emit(state, 1); // 5.6 개: 다섯
  assert.equal(fx.count, 5);
  for (const c of fx.cmds()) {
    assert.ok(c.k === "rect" && c.x >= 105 && c.x <= 113 && c.y === 29, JSON.stringify(c)); // (100+10±4, 50-20) 에서 크기 2 의 반을 뺀 왼쪽 위
  }
  const bad = (edit: (e: GameDef) => void) => {
    const e = structuredClone(d);
    edit(e);
    return validateDef(e, {}).join("\n");
  };
  assert.deepEqual(validateDef(d, {}), []);
  assert.match(bad((e) => (e.prefabs.vent.components!.emitter.particles = "fog")), /emitter\.particles: particles 에 없는 이름 "fog"/);
  assert.match(bad((e) => (e.prefabs.vent.components!.emitter.rate = -1)), /emitter\.rate: 0 이상 필요/);
  assert.match(bad((e) => (e.fx = { hit: "smoke" })), /fx\.hit: 파티클 "smoke" 에 count 필요/);
  fx.clearWorld();
  fx.emit(state, 0.2); // 지우면 모아 둔 것도 처음부터
  assert.equal(fx.count, 0);
  // 상한: 아무리 많이 내도 떠 있는 것은 4000 개까지, 오래된 것부터 지워 뒤 엔티티도 계속 낸다
  const many = structuredClone(d);
  many.prefabs.vent.components!.emitter.rate = 100000;
  many.prefabs.idle.components!.emitter = { particles: "smoke", rate: 10, x: 500 };
  const crowd = createState(many, 1);
  const fx2 = createFx(many);
  for (let i = 0; i < 3; i++) {
    fx2.emit(crowd, 1);
    fx2.update(1);
  }
  assert.equal(fx2.count, 4000);
  assert.ok(fx2.cmds().some((c) => c.k === "rect" && c.x === 499), "뒤 엔티티의 파티클도 남아 있다");
  // 사라진 엔티티는 더 내지 않는다
  const none = createFx(d);
  none.emit({ ...state, ecs: { tables: [] } }, 5);
  assert.equal(none.count, 0);
});

test("3D 씬 파티클: a 엔티티 몸 가운데 높이에서 터져 아래로 떨어지고, 빛을 받지 않는 상자 입체(mesh)로 그린다. 늘인 것은 날아가는 쪽으로 눕는다", () => {
  const d: GameDef = {
    ...def(),
    particles: { spark: { count: 3, speed: [100, 100], lifespan: 1, colors: ["#ffcc00"], size: 4, gravity: 200, angle: 0, spread: 0, stretch: 5 } },
    fx: { hit: "spark" },
    prefabs: { bot: { components: { height: { z: 10, tall: 40 } } } },
    initial: [{ prefab: "bot", pos: { x: 50, y: 40 } }],
    scenes: { a: { camera: { follow: "bot", orbit: { distance: 300, pitch: 30 } } } },
  };
  const state = createState(d, 1);
  const fx = createFx(d);
  const id = state.ecs.tables.find((t) => t.ids.length)!.ids[0];
  fx.onEvents([{ tick: 1, type: "hit", a: id, b: 0, x: 50, y: 40 }], { ...at("a"), ecs: state.ecs }, undefined);
  const view = orbitView(sceneDef(d, "a"), state.camera, state.vars)!;
  const first = fx.cmds(view);
  assert.equal(first.length, 1, "같은 크기·늘이기·색은 mesh 명령 하나");
  const m = first[0];
  assert.ok(m.k === "mesh" && m.unlit && m.color === "#ffcc00" && m.at.length === 3 * 9, JSON.stringify(m));
  if (m.k !== "mesh" || !("solids" in m.mesh)) return;
  assert.deepEqual(m.mesh.solids[0].size, [20, 4, 4], "길이 = size × stretch");
  assert.deepEqual([...m.at.subarray(0, 3)], [50, 40, 30], "몸 가운데 높이 10 + 40/2");
  assert.ok(Math.abs(m.at[8] - 1) < 1e-6, "+x 로 날아가면 돌리지 않는다");
  assert.deepEqual(fx.cmds(), [], "눈이 없으면(2D 로 그릴 수 없으니) 3D 파티클은 그리지 않는다");
  fx.update(0.1);
  const later = fx.cmds(view)[0];
  assert.ok(later.k === "mesh" && later.at[0] > 50 && later.at[2] < 30 && later.at[4] < 1, "앞으로 날아가며 떨어지고 흐려진다");
  assert.ok(later.k === "mesh" && later.at[6] > 0, "떨어지는 쪽(−z)으로 고개를 숙인다 (y 축 둘레)");
});

test("3D 씬 emitter: 이벤트 없이도 그 씬으로 3D 를 알아 몸 가운데 높이에서 낸다 (첫 틱 전 프레임)", () => {
  const d: GameDef = {
    ...def(),
    particles: { trail: { speed: [0, 0], lifespan: 1, colors: ["#fff"], size: 2 } },
    prefabs: { orb: { components: { emitter: { particles: "trail", rate: 10 }, height: { z: 20, tall: 10 } } } },
    initial: [{ prefab: "orb", pos: { x: 5, y: 6 } }],
    scenes: { a: { camera: { follow: "orb", orbit: { distance: 300, pitch: 30 } } } },
  };
  const state = createState(d, 1);
  const fx = createFx(d);
  fx.emit(state, 0.1);
  const m = fx.cmds(orbitView(sceneDef(d, "a"), state.camera, state.vars)!)[0];
  assert.ok(m?.k === "mesh" && m.at[2] === 25, JSON.stringify(m));
});

test("파티클 상한은 기기에 맞춰 오르내린다: GPU 가 벅차면 줄고, 여유가 있는데 상한에 걸렸으면 늘고, GPU 시간을 모르면 그대로다", () => {
  assert.equal(nextParticleCap(4000, 20, true), 3000);
  assert.equal(nextParticleCap(4000, 5, true), 6000);
  assert.equal(nextParticleCap(4000, 5, false), 4000, "상한에 안 걸렸으면 늘릴 까닭이 없다");
  assert.equal(nextParticleCap(4000, 11, true), 4000);
  assert.equal(nextParticleCap(4000, 0, true), 4000);
  assert.equal(nextParticleCap(1000, 30, true), 1000);
  assert.equal(nextParticleCap(16000, 2, true), 16000);
  const d: GameDef = { ...def(), particles: { spark: { count: 5000, speed: [10, 10], lifespan: 9, colors: ["#fff"], size: 2 } }, fx: { hit: "spark" } };
  const fx = createFx(d);
  const hit: GameEvent[] = [{ tick: 1, type: "hit", a: 0, b: 0, x: 50, y: 40 }];
  fx.onEvents(hit, at("a"), undefined);
  fx.update(0.1);
  assert.equal(fx.count, 4000);
  for (let i = 0; i < 10; i++) fx.budget(100, 4); // 1초 동안 GPU 4ms: 여유가 있고 상한에 걸렸다
  assert.equal(fx.cap, 6000);
  fx.onEvents(hit, at("a"), undefined);
  fx.update(0.1);
  assert.equal(fx.count, 6000);
  for (let i = 0; i < 10; i++) fx.budget(100, 20);
  assert.equal(fx.cap, 4500);
});

test("2D 씬에서 화면 밖 멀리서 난 이벤트는 파티클을 내지 않는다 (가장자리 가까이는 낸다)", () => {
  const d: GameDef = { ...def(), world: { width: 3000, height: 80, background: "#000" }, view: { width: 100, height: 80 }, particles: { spark: { count: 3, speed: [10, 10], lifespan: 9, colors: ["#fff"], size: 2 } }, fx: { hit: "spark" } };
  const fx = createFx(d);
  const hit = (x: number): GameEvent[] => [{ tick: 1, type: "hit", a: 0, b: 0, x, y: 40 }];
  fx.onEvents(hit(2000), at("a"), undefined);
  assert.equal(fx.count, 0);
  fx.onEvents(hit(200), at("a"), undefined); // 화면 오른쪽 끝(100)에서 100px 밖
  assert.equal(fx.count, 3);
  fx.onEvents(hit(2000), at("a", { x: 1950, y: 0, zoom: 1 }), undefined);
  assert.equal(fx.count, 6);
});

test("view.expand 로 넓혀 그린 화면에서는 넓어진 둘레에서 난 이벤트도 파티클을 낸다", () => {
  const d: GameDef = { ...def(), world: { width: 3000, height: 3000, background: "#000" }, view: { width: 100, height: 80, expand: true }, particles: { spark: { count: 3, speed: [10, 10], lifespan: 9, colors: ["#fff"], size: 2 } }, fx: { hit: "spark" } };
  const hit: GameEvent[] = [{ tick: 1, type: "hit", a: 0, b: 0, x: 50, y: 500 }]; // view 아래로 420px
  const narrow = createFx(d);
  narrow.onEvents(hit, at("a"), { width: 100, height: 80, cmds: [] });
  assert.equal(narrow.count, 0);
  const tall = createFx(d);
  tall.onEvents(hit, at("a"), { width: 100, height: 1000, cmds: [] }); // 세로로 긴 창: 위아래 460px 씩 더 그린다
  assert.equal(tall.count, 3);
});
