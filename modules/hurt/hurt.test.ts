// hurt 모듈 테스트: 무적(hurt 만 판정)·깜빡임·넉백·한 틱 한 번
import assert from "node:assert/strict";
import { test } from "node:test";
import { has, withSystemComponents } from "../../engine/sim/components.ts";
import { entities } from "../../engine/sim/ecs.ts";
import { builtinSystems } from "../../engine/sim/systems.ts";
import type { GameDef, State } from "../../engine/sim/types.ts";
import { validateDef } from "../../engine/sim/validate.ts";
import { createState, step } from "../../engine/sim/world.ts";
import { systems as mod } from "./index.ts";

const raw = (knockback?: number): GameDef => ({
  id: "g",
  title: "g",
  description: "g",
  thumbnail: {},
  tickRate: 60,
  world: { width: 400, height: 200, background: "#000" },
  actions: {},
  vars: {},
  components: { hero: {}, rock: {} },
  prefabs: {
    hero: { components: { hero: {} }, size: { x: 20, y: 20 } },
    rock: { components: { rock: {} }, size: { x: 10, y: 10 } },
  },
  initial: [
    { prefab: "hero", pos: { x: 100, y: 100 } },
    { prefab: "rock", pos: { x: 100, y: 100 } },
    { prefab: "rock", pos: { x: 104, y: 100 } },
  ],
  systems: [
    { use: "overlap", with: { a: "hero", b: "rock", event: "hit" } },
    { use: "hurt", with: { on: "hit", invulnTicks: 30, event: "hurt", ...(knockback ? { knockback } : {}) } },
    { use: "countdown", with: { tag: "hero", field: "blink.ticks" } },
  ],
});
const systems = { ...builtinSystems, ...mod };
const def = (knockback?: number) => withSystemComponents(raw(knockback), systems).def;
const run = (d: GameDef, ticks: number) => {
  let s: State = createState(d, 1);
  const hurts: number[] = [];
  for (let i = 0; i < ticks; i++) {
    s = step(d, systems, s, []);
    for (const e of s.events) if (e.type === "hurt") hurts.push(s.tick);
  }
  return { s, hurts };
};
const hero = (s: State) => entities(s).find((e) => has(e, "hero"))!;

test("피격: 두 개에 동시에 닿아도 한 번, 무적 동안은 다시 맞지 않고, 끝나면 다시 맞는다", () => {
  assert.deepEqual(validateDef(def(), systems), []);
  const { s, hurts } = run(def(), 70);
  assert.equal(hurts.length, 3, `피격 틱 ${hurts.join(",")}`);
  assert.deepEqual([hurts[1] - hurts[0], hurts[2] - hurts[1]], [30, 30], "맞은 틱에서 정확히 invulnTicks 뒤에 다시 맞는다");
  assert.ok(Number(hero(s).components.blink?.ticks) > 0, "깜빡이는 중");
  assert.ok(Number(hero(s).components.hurtable?.ticks) > 0, "무적 중");
});

test("피격: knockback 이면 위로 튕긴다", () => {
  const { s } = run(def(250), 1);
  assert.equal(hero(s).vel.y, -250);
  assert.equal(hero(run(def(), 1).s).vel.y, 0);
});
