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
  thumbnail: {},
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
