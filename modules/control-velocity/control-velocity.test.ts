// controlVelocity 모듈 테스트: 방향 액션이 속도가 된다.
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
  systems: [{ use: "controlVelocity", with: { tag: "hero", speed: 20 } }, { use: "move" }],
};

test("controlVelocity: 정의가 유효하다", () => assert.deepEqual(validateDef(def, systems), []));

test("controlVelocity: 누른 방향으로 speed, 반대 방향을 함께 누르면 0, 떼면 멈춘다", () => {
  let s = step(def, systems, createState(def, 1), ["right", "up"]);
  assert.deepEqual([entities(s)[0].pos, entities(s)[0].vel], [{ x: 52, y: 48 }, { x: 20, y: -20 }]);
  s = step(def, systems, s, ["left", "right"]);
  assert.deepEqual(entities(s)[0].vel, { x: 0, y: 0 });
  s = step(def, systems, s, []);
  assert.deepEqual(entities(s)[0].pos, { x: 52, y: 48 });
});
