// 공간 해시 충돌이 모든 쌍 비교와 같은 쌍을 같은 순서로 내는지 (결정론·리플레이 호환).
import assert from "node:assert/strict";
import { test } from "node:test";
import { entities } from "./ecs.ts";
import { builtinSystems } from "./systems.ts";
import { createState, step } from "./world.ts";
import type { Entity, GameDef } from "./types.ts";

function overlapsView(a: Entity, b: Entity) {
  if (a.shape === "circle" && b.shape === "circle") {
    const r = (a.size.x + b.size.x) / 2;
    return (a.pos.x - b.pos.x) ** 2 + (a.pos.y - b.pos.y) ** 2 < r * r;
  }
  return Math.abs(a.pos.x - b.pos.x) * 2 < a.size.x + b.size.x && Math.abs(a.pos.y - b.pos.y) * 2 < a.size.y + b.size.y;
}

test("공간 해시: 충돌 이벤트가 모든 쌍 비교와 같은 쌍·같은 순서 (크기·모양이 섞여도)", () => {
  const h = (i: number, k: number) => (((i * 2654435761 + k * 40503) >>> 0) % 100000) / 100000;
  const initial: GameDef["initial"] = [];
  for (let i = 0; i < 120; i++) initial.push({ prefab: i % 3 === 0 ? "bigA" : "a", pos: { x: h(i, 1) * 400, y: h(i, 2) * 300 } });
  for (let i = 0; i < 400; i++) initial.push({ prefab: i % 5 === 0 ? "rectB" : "b", pos: { x: h(i, 3) * 400, y: h(i, 4) * 300 } });
  const def: GameDef = {
    id: "t",
    title: "t",
    description: "t",
    thumbnail: {},
    tickRate: 60,
    world: { width: 400, height: 300, background: "#000" },
    actions: {},
    vars: {},
    components: { a: {}, b: {} },
    prefabs: {
      a: { components: { a: {} }, shape: "circle", size: { x: 10, y: 10 } },
      bigA: { components: { a: {} }, size: { x: 60, y: 14 } },
      b: { components: { b: {} }, shape: "circle", size: { x: 6, y: 6 } },
      rectB: { components: { b: {} }, size: { x: 30, y: 4 } },
    },
    initial,
    systems: [{ use: "collide", with: { a: "a", b: "b", event: "hit" } }],
  };
  const s0 = createState(def, 1);
  const es = entities(s0);
  const as = es.filter((e) => "a" in e.components), bs = es.filter((e) => "b" in e.components);
  const expected: string[] = [];
  for (const a of as) for (const b of bs) if (a.id !== b.id && overlapsView(a, b)) expected.push(`${a.id}-${b.id}`);
  const got = step(def, builtinSystems, s0, []).events.map((e) => `${e.a}-${e.b}`);
  assert.ok(expected.length > 50, `충돌 쌍이 충분해야 의미가 있다 (${expected.length})`);
  assert.deepEqual(got, expected);
});
