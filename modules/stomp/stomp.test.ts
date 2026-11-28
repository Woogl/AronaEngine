// stomp 모듈 테스트: 위에서 떨어지면 밟기, 옆에서 닿으면 피격
import assert from "node:assert/strict";
import { test } from "node:test";
import { has } from "../../engine/sim/components.ts";
import { entities, insertEntity } from "../../engine/sim/ecs.ts";
import { builtinSystems } from "../../engine/sim/systems.ts";
import type { GameDef, State } from "../../engine/sim/types.ts";
import { createState, step } from "../../engine/sim/world.ts";
import { systems as mod } from "./index.ts";

// 5x4 타일(32px) 바닥 한 줄짜리 월드
const world = (rows: string[], extra: Partial<GameDef> = {}): GameDef => ({
  id: "g",
  title: "g",
  description: "g",
  thumbnail: {},
  tickRate: 60,
  world: { width: rows[0].length * 32, height: rows.length * 32, background: "#000" },
  actions: { left: { keys: [] }, right: { keys: [] }, jump: { keys: [] } },
  vars: { lives: 3 },
  components: { hero: {}, enemy: {} },
  prefabs: {
    hero: { components: { hero: {} }, size: { x: 20, y: 28 } },
    slime: { components: { enemy: {} }, size: { x: 26, y: 20 }, facing: 1 },
  },
  initial: [],
  tilemap: { tileSize: 32, legend: { "#": { solid: true }, P: { prefab: "hero" }, e: { prefab: "slime" } }, rows },
  systems: [],
  ...extra,
});
const systems = { ...builtinSystems, ...mod };
const run = (def: GameDef, inputs: string[][], s: State = createState(def, 1)) => {
  for (const i of inputs) s = step(def, systems, s, i);
  return s;
};
const hero = (s: State) => entities(s).find((e) => has(e, "hero"))!;
const idle = (n: number) => Array(n).fill([]);

test("밟기: 위에서 떨어지면 stomp, 옆에서 닿으면 hurt", () => {
  const sys = [{ use: "stomp", with: { a: "hero", b: "enemy", stompEvent: "stomp", hitEvent: "hurt", bounce: 400 } }];
  const def = world([".....", "....."], { systems: sys });
  const make = (hx: number, hy: number, vy: number) => {
    const s = createState(def, 1);
    insertEntity(s, def, { id: 90, prefab: "hero", components: { hero: {} }, pos: { x: hx, y: hy }, vel: { x: 0, y: vy }, size: { x: 20, y: 28 }, shape: "rect", color: "#fff" });
    insertEntity(s, def, { id: 91, prefab: "slime", components: { enemy: {} }, pos: { x: 80, y: 50 }, vel: { x: 0, y: 0 }, size: { x: 26, y: 20 }, shape: "rect", color: "#fff" });
    return step(def, systems, s, []);
  };
  const top = make(80, 50 - 10 - 14 + 4, 300);
  assert.deepEqual(top.events.map((e) => e.type), ["stomp"]);
  assert.equal(hero(top).vel.y, -400, "튕겨 오름");
  assert.deepEqual(make(62, 50, 0).events.map((e) => e.type), ["hurt"]);
});
