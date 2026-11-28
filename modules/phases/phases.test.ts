// phases 모듈 테스트: 변수·필드 구간으로 상태가 바뀌고, 잘못 쓴 파라미터는 실행 전에 거부한다
import assert from "node:assert/strict";
import { test } from "node:test";
import { entities } from "../../engine/sim/ecs.ts";
import { builtinSystems } from "../../engine/sim/systems.ts";
import type { GameDef, SystemRef } from "../../engine/sim/types.ts";
import { validateDef } from "../../engine/sim/validate.ts";
import { createState, step } from "../../engine/sim/world.ts";
import { systems as mod } from "./index.ts";

const systems = { ...builtinSystems, ...mod };
const world = (sys: SystemRef[]): GameDef => ({
  id: "g",
  title: "g",
  description: "g",
  tickRate: 60,
  world: { width: 100, height: 100, background: "#000" },
  actions: {},
  vars: { damage: 0 },
  components: { boss: {}, health: { hp: 10 } },
  prefabs: { boss: { components: { boss: {}, health: { hp: 10 } } } },
  initial: [{ prefab: "boss", pos: { x: 50, y: 50 } }],
  systems: sys,
});
const stateOf = (s: ReturnType<typeof createState>) => entities(s)[0].components.fsm?.state;

test("phases: 변수가 at 에 닿을 때마다 다음 상태 (올라가는 값)", () => {
  const def = world([{ use: "phases", with: { tag: "boss", var: "damage", states: ["a", "b", "c"], at: [5, 8] } }]);
  let s = createState(def, 1);
  const at = (damage: number) => {
    s.vars.damage = damage;
    s = step(def, systems, s, []);
    return stateOf(s);
  };
  assert.deepEqual([at(0), at(4), at(5), at(7), at(8), at(20), at(0)], ["a", "a", "b", "b", "c", "c", "a"]);
});

test("phases: falling 이면 엔티티 필드가 at 이하로 내려갈 때 (남은 체력)", () => {
  const def = world([{ use: "phases", with: { tag: "boss", field: "health.hp", states: ["a", "b", "c"], at: [6, 3], falling: true } }]);
  let s = createState(def, 1);
  const at = (hp: number) => {
    const t = s.ecs.tables.find((x) => x.components.includes("health"));
    assert.ok(t);
    t.cols["health.hp"][0] = hp;
    s = step(def, systems, s, []);
    return stateOf(s);
  };
  assert.deepEqual([at(10), at(7), at(6), at(4), at(3), at(0)], ["a", "a", "b", "b", "c", "c"]);
});

test("phases: var·field 둘 다/둘 다 없음, states 개수, at 순서를 거부한다", () => {
  const bad = (w: Record<string, unknown>) => validateDef(world([{ use: "phases", with: { tag: "boss", states: ["a", "b"], at: [1], ...w } }]), systems).join("\n");
  assert.equal(bad({ var: "damage" }), "");
  assert.match(bad({}), /var·field 중 하나만/);
  assert.match(bad({ var: "damage", field: "health.hp" }), /var·field 중 하나만/);
  assert.match(bad({ var: "damage", states: ["a"] }), /states 는 at 보다 하나 많아야/);
  assert.match(bad({ var: "damage", states: ["a", "b", "c"], at: [5, 2] }), /올라가는 순서/);
  assert.match(bad({ var: "damage", states: ["a", "b", "c"], at: [2, 5], falling: true }), /내려가는 순서/);
});
