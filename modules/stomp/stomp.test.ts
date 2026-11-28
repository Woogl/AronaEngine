// stomp 모듈 테스트: 위에서 떨어지면 밟기, 옆에서 닿으면 피격
import assert from "node:assert/strict";
import { test } from "node:test";
import { has, withSystemComponents } from "../../engine/sim/components.ts";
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
  tickRate: 60,
  world: { width: rows[0].length * 32, height: rows.length * 32, background: "#000" },
  actions: { left: { keys: [] }, right: { keys: [] }, jump: { keys: [] } },
  vars: { lives: 3 },
  components: { hero: {}, enemy: {} },
  prefabs: {
    hero: { components: { hero: {} }, collider: { w: 20, h: 28 } },
    slime: { components: { enemy: {} }, collider: { w: 26, h: 20 }, facing: 1 },
  },
  initial: [],
  tilemap: { tileSize: 32, legend: { "#": { solid: true }, P: { prefab: "hero" }, e: { prefab: "slime" } }, rows },
  systems: [],
  ...extra,
});
const systems = { ...builtinSystems, ...mod };
const hero = (s: State) => entities(s).find((e) => has(e, "hero"))!;

test("밟기: 위에서 떨어지면 stomp, 옆에서 닿으면 hurt", () => {
  const sys = [{ use: "stomp", with: { a: "hero", b: "enemy", stompEvent: "stomp", hitEvent: "hurt", bounce: 400 } }];
  const def = world([".....", "....."], { systems: sys });
  const make = (hx: number, hy: number, vy: number) => {
    const s = createState(def, 1);
    insertEntity(s, def, { id: 90, prefab: "hero", components: { hero: {} }, pos: { x: hx, y: hy }, vel: { x: 0, y: vy }, collider: { shape: "rect", w: 20, h: 28 }, color: "#fff" });
    insertEntity(s, def, { id: 91, prefab: "slime", components: { enemy: {} }, pos: { x: 80, y: 50 }, vel: { x: 0, y: 0 }, collider: { shape: "rect", w: 26, h: 20 }, color: "#fff" });
    return step(def, systems, s, []);
  };
  const top = make(80, 50 - 10 - 14 + 4, 300);
  assert.deepEqual(top.events.map((e) => e.type), ["stomp"]);
  assert.equal(hero(top).vel.y, -400, "튕겨 오름");
  assert.deepEqual(make(62, 50, 0).events.map((e) => e.type), ["hurt"]);
});

test("밟기: 밟고 튕겨 오르는 다음 틱에 아직 겹쳐 있어도 피격이 아니다", () => {
  const sys = [
    { use: "stomp", with: { a: "hero", b: "enemy", stompEvent: "stomp", hitEvent: "hurt", bounce: 400 } },
    { use: "move", with: { tag: "hero" } },
  ];
  const def = withSystemComponents(world([".....", "....."], { systems: sys }), systems).def;
  let s = createState(def, 1);
  // 머리(y=40) 속으로 10px 파고든 채 떨어지는 중
  insertEntity(s, def, { id: 90, prefab: "hero", components: { hero: {} }, pos: { x: 80, y: 40 - 14 + 10 }, vel: { x: 0, y: 300 }, collider: { shape: "rect", w: 20, h: 28 }, color: "#fff" });
  insertEntity(s, def, { id: 91, prefab: "slime", components: { enemy: {} }, pos: { x: 80, y: 50 }, vel: { x: 0, y: 0 }, collider: { shape: "rect", w: 26, h: 20 }, color: "#fff" });
  s = step(def, systems, s, []);
  assert.deepEqual(s.events.map((e) => e.type), ["stomp"]);
  assert.ok(hero(s).pos.y + 14 > 40, "튕긴 뒤에도 아직 머리와 겹쳐 있다");
  s = step(def, systems, s, []);
  assert.deepEqual(s.events.map((e) => e.type), [], "피격 없음");
});
