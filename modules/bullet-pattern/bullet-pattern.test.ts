// bulletPattern 모듈 테스트: 고리·조준·단계(whenVar)·사거리(reach)
import assert from "node:assert/strict";
import { test } from "node:test";
import { entities } from "../../engine/sim/ecs.ts";
import { has } from "../../engine/sim/components.ts";
import { builtinSystems } from "../../engine/sim/systems.ts";
import type { GameDef, State, SystemRef } from "../../engine/sim/types.ts";
import { validateDef } from "../../engine/sim/validate.ts";
import { createState, step } from "../../engine/sim/world.ts";
import { systems as mod } from "./index.ts";

const world = (systems: SystemRef[], targetX = 300): GameDef => ({
  id: "g",
  title: "g",
  description: "g",
  thumbnail: {},
  tickRate: 60,
  world: { width: 800, height: 400, background: "#000" },
  actions: {},
  vars: { phase: 0 },
  components: { gun: {}, hero: {}, bullet: {} },
  prefabs: {
    gun: { components: { gun: {} }, size: { x: 10, y: 10 } },
    hero: { components: { hero: {} }, size: { x: 10, y: 10 } },
    bullet: { components: { bullet: {} }, size: { x: 2, y: 2 } },
  },
  initial: [
    { prefab: "gun", pos: { x: 100, y: 100 } },
    { prefab: "hero", pos: { x: targetX, y: 100 } },
  ],
  systems,
});
const systems = { ...builtinSystems, ...mod };
const run = (def: GameDef, ticks: number) => {
  let s: State = createState(def, 1);
  for (let i = 0; i < ticks; i++) s = step(def, systems, s, []);
  return s;
};
const bullets = (s: State) => entities(s).filter((e) => has(e, "bullet"));

test("고리: every 틱마다 count 발, 360 도로 고르게", () => {
  const def = world([{ use: "bulletPattern", with: { emitter: "gun", bullet: "bullet", count: 8, every: 10, speed: 100 } }]);
  assert.deepEqual(validateDef(def, systems), []);
  assert.equal(bullets(run(def, 1)).length, 8); // 0 틱에 한 번
  assert.equal(bullets(run(def, 11)).length, 16);
  const speeds = bullets(run(def, 1)).map((b) => Math.round(Math.sqrt(b.vel.x * b.vel.x + b.vel.y * b.vel.y)));
  assert.ok(speeds.every((v) => v === 100));
});

test("조준: aimAt 대상 쪽으로 쏜다", () => {
  const def = world([{ use: "bulletPattern", with: { emitter: "gun", bullet: "bullet", count: 1, every: 10, speed: 100, spread: 0, aimAt: "hero" } }]);
  const [b] = bullets(run(def, 1));
  assert.ok(Math.abs(b.vel.x - 100) < 1e-9 && Math.abs(b.vel.y) < 1e-9, `vel ${b.vel.x},${b.vel.y}`);
});

test("단계: whenVar 가 range 밖이면 쏘지 않는다", () => {
  const def = world([{ use: "bulletPattern", with: { emitter: "gun", bullet: "bullet", count: 4, every: 10, speed: 100, whenVar: "phase", range: [1, 3] } }]);
  assert.equal(bullets(run(def, 30)).length, 0);
  const on = { ...def, vars: { phase: 1 } };
  assert.ok(bullets(run(on, 30)).length > 0);
});

test("사거리: aimAt 대상이 reach 밖이면 그 emitter 는 쏘지 않는다", () => {
  const use = (reach: number): SystemRef => ({ use: "bulletPattern", with: { emitter: "gun", bullet: "bullet", count: 1, every: 10, speed: 100, aimAt: "hero", reach } });
  assert.equal(bullets(run(world([use(150)], 500), 30)).length, 0);
  assert.equal(bullets(run(world([use(150)], 200), 30)).length, 3);
  assert.equal(entities(run(world([use(150)], 500), 30)).length, 2);
});
