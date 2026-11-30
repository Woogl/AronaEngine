// viewWalk 모듈 테스트: yaw 기준 앞·옆걸음, 대각선 속력, 손을 떼면 멈춘다
import assert from "node:assert/strict";
import { test } from "node:test";
import { entities } from "../../engine/sim/ecs.ts";
import { builtinSystems } from "../../engine/sim/systems.ts";
import type { GameDef, State } from "../../engine/sim/types.ts";
import { validateDef } from "../../engine/sim/validate.ts";
import { createState, step } from "../../engine/sim/world.ts";
import { systems as mod } from "./index.ts";

const def: GameDef = {
  id: "g",
  title: "g",
  description: "g",
  tickRate: 10,
  world: { width: 100, height: 100, background: "#000" },
  actions: { up: { keys: ["w"] }, down: { keys: ["s"] }, left: { keys: ["a"] }, right: { keys: ["d"] } },
  vars: { yaw: 90 },
  components: { hero: {} },
  prefabs: { hero: { components: { hero: {} }, collider: { w: 10, h: 10 } } },
  initial: [{ prefab: "hero", pos: { x: 50, y: 50 } }],
  systems: [{ use: "viewWalk", with: { tag: "hero", yaw: "yaw", speed: 100, accel: 10 } }],
};
const systems = { ...builtinSystems, ...mod };
const vel = (s: State) => entities(s)[0].vel;

test("viewWalk: up 은 yaw 쪽(90 도 = +y)으로, right 는 그 오른쪽(-x)으로 speed 에 다가간다", () => {
  assert.deepEqual(validateDef(def, systems), []);
  let s = step(def, systems, createState(def, 1), ["up"]);
  assert.ok(Math.abs(vel(s).x) < 1e-9 && Math.abs(vel(s).y - 100) < 1e-9, JSON.stringify(vel(s)));
  s = step(def, systems, createState(def, 1), ["right"]);
  assert.ok(Math.abs(vel(s).x + 100) < 1e-9 && Math.abs(vel(s).y) < 1e-9, JSON.stringify(vel(s)));
});

test("viewWalk: 대각선도 speed 를 넘지 않고, 손을 떼면 끝내 멈춘다", () => {
  let s = step(def, systems, createState(def, 1), ["up", "right"]);
  const v = vel(s);
  assert.ok(Math.abs(Math.sqrt(v.x * v.x + v.y * v.y) - 100) < 1e-9);
  for (let i = 0; i < 3; i++) s = step(def, systems, s, []);
  assert.deepEqual(vel(s), { x: 0, y: 0 });
});
