// chase 모듈 테스트: rig 를 차 앞·위에 두고, 보는 쪽·시야각 변수를 차의 방향·속력 쪽으로 조금씩 옮긴다
import assert from "node:assert/strict";
import { test } from "node:test";
import { entitiesWith } from "../../engine/sim/ecs.ts";
import { builtinSystems } from "../../engine/sim/systems.ts";
import type { GameDef, State } from "../../engine/sim/types.ts";
import { validateDef } from "../../engine/sim/validate.ts";
import { createState, step } from "../../engine/sim/world.ts";
import { systems as mod } from "./index.ts";

const systems = { ...builtinSystems, ...mod };
const HALF = Math.SQRT1_2; // z 축 둘레로 90° 돈 자세: 앞(+x)이 +y 를 본다
const game = (vel: { x: number; y: number }, boosting: number): GameDef => ({
  id: "g",
  title: "g",
  description: "g",
  tickRate: 60,
  world: { width: 1000, height: 1000, background: "#000" },
  actions: {},
  vars: { yaw: 0, view: 50, boosting },
  components: { car: {}, rig: {} },
  prefabs: {
    car: { components: { car: {}, height: { z: 20 }, tilt: { x: 0, y: 0, z: HALF, w: HALF } } },
    rig: { components: { rig: {}, height: {} } },
  },
  initial: [
    { prefab: "car", pos: { x: 100, y: 200 }, vel },
    { prefab: "rig", pos: { x: 0, y: 0 } },
  ],
  systems: [{ use: "chase", with: { tag: "car", rig: "rig", yaw: "yaw", view: "view", ahead: 80, lift: 30, turnRate: 6, fov: 50, fovSpeed: 20, fovRate: 3, top: 600, boost: "boosting", fovBoost: 10 } }],
});
const run = (def: GameDef, ticks: number): State => {
  assert.deepEqual(validateDef(def, systems), []);
  let s = createState(def, 1);
  for (let i = 0; i < ticks; i++) s = step(def, systems, s, []);
  return s;
};
const near = (a: number, b: number, what: string) => assert.ok(Math.abs(a - b) < 1e-6, `${what}: ${a} (바란 값 ${b})`);

test("rig 를 차가 향한 쪽 앞 ahead·위 lift 에 둔다", () => {
  const rig = entitiesWith(run(game({ x: 0, y: 0 }, 0), 1), "rig")[0];
  near(rig.pos.x, 100, "x");
  near(rig.pos.y, 280, "y = 200 + ahead");
  near(Number(rig.components.height.z), 50, "z = 20 + lift");
});

test("yaw 변수가 차가 향한 쪽으로 틱마다 turnRate·dt 비율씩 다가가 끝내 닿는다", () => {
  near(Number(run(game({ x: 0, y: 0 }, 0), 1).vars.yaw), 90 * (6 / 60), "한 틱");
  near(Number(run(game({ x: 0, y: 0 }, 0), 600).vars.yaw), 90, "끝");
});

test("view 변수가 fov + 속력/top × fovSpeed (boost 면 + fovBoost) 로 다가간다 (속력은 top 까지만)", () => {
  near(Number(run(game({ x: 0, y: 0 }, 0), 600).vars.view), 50, "서 있으면 fov");
  near(Number(run(game({ x: 0, y: 300 }, 0), 1).vars.view), 50 + 10 * (3 / 60), "한 틱");
  near(Number(run(game({ x: 0, y: 3000 }, 0), 600).vars.view), 70, "top 넘으면 fov + fovSpeed");
  near(Number(run(game({ x: 0, y: 0 }, 1), 600).vars.view), 60, "boost");
});

test("tilt 가 없는 몸이면 look.angle 쪽을 따라간다", () => {
  const def = game({ x: 0, y: 0 }, 0);
  const noTilt: GameDef = { ...def, prefabs: { ...def.prefabs, car: { components: { car: {}, height: { z: 20 }, look: { angle: 90 } } } } };
  const s = run(noTilt, 600);
  near(Number(s.vars.yaw), 90, "yaw");
  const rig = entitiesWith(s, "rig")[0];
  near(rig.pos.y, 280, "rig 도 look.angle 앞");
});

test("speed 필드를 주면 vel 대신 그 필드를 속력으로 본다", () => {
  const def = game({ x: 0, y: 0 }, 0);
  def.components = { ...def.components, car: { speed: 3000 } };
  def.systems = [{ use: "chase", with: { ...def.systems[0].with, speed: "car.speed" } }];
  near(Number(run(def, 600).vars.view), 70, "필드 속력 3000 > top");
});
