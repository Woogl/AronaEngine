// 화면 전환(fx.ts): 씬이 바뀌면 앞 절반은 지난 화면을 덮고 뒤 절반은 새 화면을 연다 (렌더 전용이라 그리기 목록만 본다).
import assert from "node:assert/strict";
import { test } from "node:test";
import { createFx, transitionCmds } from "./fx.ts";
import { createState } from "../sim/world.ts";
import type { Frame } from "../sim/draw.ts";
import { validateDef } from "../sim/validate.ts";
import type { GameDef, GameEvent } from "../sim/types.ts";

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
  assert.equal(fx.withTransition(next), next, "전환이 없으면 그대로");
  fx.onEvents(scene, "a", old); // 씬 a 는 게임의 fade 1초
  fx.update(0.25);
  assert.deepEqual(fx.withTransition(next).cmds, [...old.cmds, { k: "rect", x: 0, y: 0, w: 100, h: 80, color: "#000", alpha: 0.5 }]);
  fx.update(0.5);
  assert.deepEqual(fx.withTransition(next).cmds, [...next.cmds, { k: "rect", x: 0, y: 0, w: 100, h: 80, color: "#000", alpha: 0.5 }]);
  fx.update(0.3);
  assert.equal(fx.withTransition(next), next, "끝나면 그대로");
  fx.onEvents(scene, "b", old); // 씬 b 는 wipe 2초
  fx.update(0.5);
  assert.deepEqual(fx.withTransition(next).cmds, [...old.cmds, { k: "rect", x: 0, y: 0, w: 50, h: 80, color: "#123" }]);
  fx.onEvents(scene, "a", next); // 덮는 중에 또 바뀌면 덮인 채로 새 씬을 연다
  assert.deepEqual(fx.withTransition(next).cmds, [...next.cmds, { k: "rect", x: 0, y: 0, w: 100, h: 80, color: "#000", alpha: 1 }]);
  fx.update(0.25); // 여는 중 (1초짜리의 3/4 지점, 덮개 0.5)
  const third = frame("#third");
  fx.onEvents(scene, "a", next); // 여는 중에 또 바뀌면 지금 덮인 만큼(0.5)에서 지금 화면을 다시 덮는다
  assert.deepEqual(fx.withTransition(third).cmds, [...next.cmds, { k: "rect", x: 0, y: 0, w: 100, h: 80, color: "#000", alpha: 0.5 }]);
  fx.clear();
  assert.equal(fx.withTransition(next), next, "다시 시작(clear)하면 전환도 끝난다");
  const none = createFx(def({ transition: undefined }));
  none.onEvents(scene, "a", old);
  assert.equal(none.withTransition(next), next, "transition 이 없는 게임은 그대로");
});

test("화면 전환 검증: 모르는 kind 와 0 이하 seconds 는 거부 (씬의 transition 도)", () => {
  assert.deepEqual(validateDef(def(), {}), []);
  const bad = def({ scenes: { a: {}, b: { transition: { kind: "spin" as "fade", seconds: 0 } } } });
  const errs = validateDef(bad, {});
  assert.ok(errs.some((e) => e.includes("transition.kind")) && errs.some((e) => e.includes("transition.seconds")), errs.join("\n"));
});

test("화면 흔들림: 오프셋은 update 때만 새로 뽑고(멈춘 화면은 다시 그려도 그대로), clear 뒤에는 같은 순서로 다시 나온다", () => {
  const fx = createFx(def({ shake: { hit: 8 } }));
  const hit: GameEvent[] = [{ tick: 1, type: "hit", a: 0, b: 0 }];
  const run = () => {
    fx.onEvents(hit, "a", undefined);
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
  fx.emit(state.ecs, 0.2); // 0.8 개: 아직
  assert.equal(fx.count, 0);
  fx.emit(state.ecs, 0.2); // 1.6 개: 하나
  assert.equal(fx.count, 1);
  fx.emit(state.ecs, 1); // 5.6 개: 다섯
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
  fx.emit(state.ecs, 0.2); // 지우면 모아 둔 것도 처음부터
  assert.equal(fx.count, 0);
  // 상한: 아무리 많이 내도 떠 있는 것은 4000 개까지, 오래된 것부터 지워 뒤 엔티티도 계속 낸다
  const many = structuredClone(d);
  many.prefabs.vent.components!.emitter.rate = 100000;
  many.prefabs.idle.components!.emitter = { particles: "smoke", rate: 10, x: 500 };
  const crowd = createState(many, 1);
  const fx2 = createFx(many);
  for (let i = 0; i < 3; i++) {
    fx2.emit(crowd.ecs, 1);
    fx2.update(1);
  }
  assert.equal(fx2.count, 4000);
  assert.ok(fx2.cmds().some((c) => c.k === "rect" && c.x === 499), "뒤 엔티티의 파티클도 남아 있다");
  // 사라진 엔티티는 더 내지 않는다
  const none = createFx(d);
  none.emit({ ...state.ecs, tables: [] }, 5);
  assert.equal(none.count, 0);
});
