// spawner 모듈 테스트: everyTicks 마다 위쪽에 스폰, rampPerSpawn 만큼 간격이 줄고 minEveryTicks 아래로는 안 준다.
import assert from "node:assert/strict";
import { test } from "node:test";
import { entities } from "../../engine/sim/ecs.ts";
import { builtinSystems } from "../../engine/sim/systems.ts";
import type { GameDef, State } from "../../engine/sim/types.ts";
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
  world: { width: 200, height: 100, background: "#000" },
  actions: {},
  vars: {},
  components: { rock: {} },
  prefabs: { rock: { components: { rock: {} }, size: { x: 10, y: 10 } } },
  initial: [],
  systems: [{ use: "spawner", with: { prefab: "rock", everyTicks: 4, rampPerSpawn: 1, minEveryTicks: 2, speedY: [5, 5] } }],
};

test("spawner: 정의가 유효하다", () => assert.deepEqual(validateDef(def, systems), []));

test("spawner: 간격 4 → 3 → 2 → 2 틱, 월드 위쪽 안의 x 에 speedY 로", () => {
  let s: State = createState(def, 7);
  const at: number[] = [];
  for (let t = 1; t <= 12; t++) {
    const before = entities(s).length;
    s = step(def, systems, s, []);
    if (entities(s).length > before) at.push(t);
  }
  assert.deepEqual(at, [4, 7, 9, 11]);
  for (const e of entities(s)) {
    assert.ok(e.pos.x >= 5 && e.pos.x <= 195, `x=${e.pos.x}`);
    assert.equal(e.pos.y, -10);
    assert.equal(e.vel.y, 5);
  }
});
