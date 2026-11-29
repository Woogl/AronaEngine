// dash 모듈 테스트: 내달리기·쉬는 시간·공중 대시 한 번·onlyIf/skipIf·잔상
import assert from "node:assert/strict";
import { test } from "node:test";
import { has, withSystemComponents } from "../../engine/sim/components.ts";
import { entities } from "../../engine/sim/ecs.ts";
import { builtinSystems } from "../../engine/sim/systems.ts";
import type { GameDef, State } from "../../engine/sim/types.ts";
import { validateDef } from "../../engine/sim/validate.ts";
import { createState, step } from "../../engine/sim/world.ts";
import { systems as mod } from "./index.ts";

const world = (rows: string[], dash: Record<string, unknown> = {}, heroComps: Record<string, Record<string, number>> = {}): GameDef => ({
  id: "g",
  title: "g",
  description: "g",
  tickRate: 60,
  world: { width: rows[0].length * 32, height: rows.length * 32, background: "#000" },
  actions: { dash: { keys: [] } },
  vars: {},
  components: { hero: {}, skill: { on: 0 }, trail: {} },
  prefabs: {
    hero: { components: { hero: {}, ...heroComps }, collider: { w: 20, h: 28 }, facing: 1 },
    ghost: { components: { trail: {} }, collider: { w: 0, h: 0 } },
  },
  initial: [],
  tilemap: { tileSize: 32, legend: { "#": { solid: true }, P: { prefab: "hero" } }, rows },
  systems: [
    { use: "gravity", with: { tag: "hero", g: 1500 } },
    { use: "dash", with: { tag: "hero", action: "dash", speed: 600, dashTicks: 10, cooldownTicks: 20, event: "dashed", ...dash } },
    { use: "moveAndCollide", with: { tag: "hero" } },
  ],
});
const systems = { ...builtinSystems, ...mod };
const run = (raw: GameDef, inputs: string[][], s?: State) => {
  const def = withSystemComponents(raw, systems).def;
  assert.deepEqual(validateDef(def, systems), []);
  s ??= createState(def, 1);
  for (const i of inputs) s = step(def, systems, s, i);
  return s;
};
const hero = (s: State) => entities(s).find((e) => has(e, "hero"))!;
const idle = (n: number): string[][] => Array(n).fill([]);
const FLOOR = ["....................", "..P.................", "####################"];

test("대시: 누르면 dashTicks 동안 바라보는 쪽으로 speed 로 나가고, 쉬는 시간 안에는 다시 안 나간다", () => {
  const def = world(FLOOR);
  let s = run(def, idle(5));
  const x0 = hero(s).pos.x;
  let n = 0;
  for (let t = 0; t < 40; t++) {
    s = run(def, [t % 2 === 0 ? ["dash"] : []], s);
    n += s.events.filter((e) => e.type === "dashed").length;
  }
  assert.equal(n, 2, "40틱 동안 연타해도 30틱(10 + 20)마다 한 번");
  assert.ok(hero(s).pos.x - x0 > 600 * 10 * 0.8 / 60, `앞으로 나아간다 (${hero(s).pos.x - x0})`);
});

test("공중 대시: 높이를 유지하고 착지 전 한 번만", () => {
  // 바닥 위 높은 곳에서 떨어지는 중에 대시한다
  const def = world(["....................", "..P.................", "....................", "....................", "....................", "####################"], { cooldownTicks: 0 });
  let s = run(def, idle(2));
  s = run(def, [["dash"]], s);
  assert.equal(hero(s).vel.y, 0, "내달리는 동안 떨어지지 않는다");
  let n = 1;
  for (let t = 1; t < 24; t++) {
    s = run(def, [t % 12 === 0 ? ["dash"] : []], s);
    n += s.events.filter((e) => e.type === "dashed").length;
  }
  assert.equal(n, 1, "공중에서는 한 번만");
});

test("onlyIf: 필드가 0 이면 대시하지 않고, 1 이 되면 한다", () => {
  const def = world(FLOOR, { onlyIf: "skill.on" }, { skill: { on: 0 } });
  const s = run(def, [...idle(5), ["dash"]]);
  assert.equal(s.events.filter((e) => e.type === "dashed").length, 0);
  const on = world(FLOOR, { onlyIf: "skill.on" }, { skill: { on: 1 } });
  assert.equal(run(on, [...idle(5), ["dash"]]).events.filter((e) => e.type === "dashed").length, 1);
});

test("skipIf: 필드가 0 보다 크면 대시하지 않는다", () => {
  const def = world(FLOOR, { skipIf: "skill.on" }, { skill: { on: 1 } });
  assert.equal(run(def, [...idle(5), ["dash"]]).events.filter((e) => e.type === "dashed").length, 0);
});

test("잔상: 내달리는 동안 ghostEveryTicks 마다 ghost 를 만든다", () => {
  const def = world(FLOOR, { ghost: "ghost", ghostEveryTicks: 5 });
  const s = run(def, [...idle(5), ["dash"], ...idle(10)]);
  assert.equal(entities(s).filter((e) => has(e, "trail")).length, 2);
});
