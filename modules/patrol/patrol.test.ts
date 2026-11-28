// patrol 모듈 테스트: 벽과 낭떠러지에서 돌아선다
import assert from "node:assert/strict";
import { test } from "node:test";
import { has } from "../../engine/sim/components.ts";
import { entities } from "../../engine/sim/ecs.ts";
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

test("순찰: 벽과 낭떠러지에서 돌아선다", () => {
  const def = world(["#.....#", "#.e....", "###.###"], {
    systems: [
      { use: "patrol", with: { tag: "enemy", speed: 60 } },
      { use: "gravity", with: { tag: "enemy", g: 1500 } },
      { use: "moveAndCollide", with: { tag: "enemy" } },
    ],
  });
  const s = run(def, idle(600));
  const e = entities(s)[0];
  assert.ok(e.pos.x > 32 && e.pos.x < 96, `낭떠러지(3번 칸)로 떨어지지 않음 x=${e.pos.x}`);
  assert.ok(e.pos.y < 64, "바닥 위에 있음");
});
