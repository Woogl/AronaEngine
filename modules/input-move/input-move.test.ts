// inputMove 모듈 테스트: 방향 액션이 속도가 된다.
import assert from "node:assert/strict";
import { test } from "node:test";
import { entities } from "../../engine/sim/ecs.ts";
import { builtinSystems } from "../../engine/sim/systems.ts";
import type { GameDef } from "../../engine/sim/types.ts";
import { validateDef } from "../../engine/sim/validate.ts";
import { createState, step } from "../../engine/sim/world.ts";
import { systems as mod } from "./index.ts";

const systems = { ...builtinSystems, ...mod };
const def: GameDef = {
  id: "t",
  title: "t",
  description: "t",
  tickRate: 10,
  world: { width: 100, height: 100, background: "#000" },
  actions: { left: { keys: ["a"] }, right: { keys: ["d"] }, up: { keys: ["w"] }, down: { keys: ["s"] } },
  vars: {},
  components: { hero: {} },
  prefabs: { hero: { components: { hero: {} } } },
  initial: [{ prefab: "hero", pos: { x: 50, y: 50 } }],
  systems: [{ use: "inputMove", with: { tag: "hero", speed: 20 } }, { use: "move" }],
};

test("inputMove: 정의가 유효하다", () => assert.deepEqual(validateDef(def, systems), []));

test("inputMove: 누른 방향으로 speed, 반대 방향을 함께 누르면 0, 떼면 멈춘다", () => {
  let s = step(def, systems, createState(def, 1), ["right", "up"]);
  assert.deepEqual([entities(s)[0].pos, entities(s)[0].vel], [{ x: 52, y: 48 }, { x: 20, y: -20 }]);
  s = step(def, systems, s, ["left", "right"]);
  assert.deepEqual(entities(s)[0].vel, { x: 0, y: 0 });
  s = step(def, systems, s, []);
  assert.deepEqual(entities(s)[0].pos, { x: 52, y: 48 });
});

test("inputMove: axes x 는 가로만, accel 이면 서서히 빨라지고 decel 로 멈추며 공중에서는 airControl 배", () => {
  const d: GameDef = { ...def, systems: [{ use: "inputMove", with: { tag: "hero", speed: 20, axes: "x", accel: 50, decel: 100, airControl: 0.5 } }] };
  assert.deepEqual(validateDef(d, systems), []);
  let s = step(d, systems, createState(d, 1), ["right", "up"]);
  assert.deepEqual(entities(s)[0].vel, { x: 2.5, y: 0 }, "공중(onGround 아님): 50 × 0.5 × 0.1");
  for (let i = 0; i < 20; i++) s = step(d, systems, s, ["right"]);
  assert.equal(entities(s)[0].vel.x, 20, "speed 에서 멈춤");
  s = step(d, systems, s, []);
  assert.equal(entities(s)[0].vel.x, 15, "decel 100 × 0.5 × 0.1");
});

test("inputMove: 아날로그 스틱 토큰 \"~x,y\" 은 기울인 방향·세기로 (360도), 방향 액션보다 우선", () => {
  const vel = (input: string[], d = def) => entities(step(d, systems, createState(d, 1), input))[0].vel;
  assert.deepEqual(vel(["right", "~100,0"]), { x: 20, y: 0 }, "끝까지 기울이면 speed");
  assert.deepEqual(vel(["~0,-50"]), { x: 0, y: -10 }, "반만 기울이면 반 속도");
  const v = vel(["right", "down", "~100,100"]);
  assert.ok(Math.abs(Math.sqrt(v.x * v.x + v.y * v.y) - 20) < 1e-9, `대각선도 길이 1 로 묶인다 (방향 액션 대각선은 더 빠르다): ${JSON.stringify(v)}`);
  const sx = vel(["~60,-80"]);
  assert.ok(Math.abs(sx.x - 12) < 1e-9 && Math.abs(sx.y + 16) < 1e-9, "8방향 사이 각도로도 간다");
  const xOnly = { ...def, systems: [{ use: "inputMove", with: { tag: "hero", speed: 20, axes: "x" } }, { use: "move" }] };
  assert.deepEqual(vel(["right", "~30,-90"], xOnly), { x: 20, y: 0 }, "axes x 는 스틱이 있어도 방향 액션 (비스듬히 밀어도 걷는 속도 그대로)");
  assert.deepEqual(vel(["~abc"]), { x: 0, y: 0 }, "깨진 토큰은 무시");
  assert.deepEqual(vel(["right", "~0,0"]), { x: 20, y: 0 }, "0,0 토큰은 없는 것 (방향 액션을 막지 않는다)");
});

test("inputMove: 스틱 토큰은 리플레이·해시를 지킨다 (같은 입력 = 같은 상태, held 에는 액션만)", () => {
  const run = () => {
    let s = createState(def, 1);
    for (let i = 0; i < 10; i++) s = step(def, systems, s, ["right", `~${70 + i},${-30 + i * 3}`]);
    return s;
  };
  assert.deepEqual(run(), run());
  assert.deepEqual(run().held, ["right"]);
});

test("inputMove: pawn 이 있는 엔티티는 그 플레이어의 입력만 듣고, 없는 엔티티는 누구의 입력이든 듣는다", () => {
  const d: GameDef = {
    ...def,
    players: { count: 2 },
    prefabs: { one: { components: { hero: {}, pawn: { player: 1 } } }, two: { components: { hero: {}, pawn: { player: 2 } } }, hero: def.prefabs.hero },
    initial: [{ prefab: "one", pos: { x: 20, y: 50 } }, { prefab: "two", pos: { x: 80, y: 50 } }, { prefab: "hero", pos: { x: 50, y: 50 } }],
  };
  assert.deepEqual(validateDef(d, systems), []);
  const s = step(d, systems, createState(d, 1), ["right", "2:left", "2:~0,100"]);
  assert.deepEqual(entities(s).map((e) => e.vel), [{ x: 20, y: 0 }, { x: 0, y: 20 }, { x: 0, y: 20 }], "2번은 스틱(아래)으로, pawn 이 없으면 가진 플레이어 중 번호가 가장 작은 쪽의 스틱으로");
  assert.deepEqual(entities(step(d, systems, s, ["2:right"])).map((e) => e.vel.x), [0, 20, 20]);
});
