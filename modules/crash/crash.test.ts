// crash 모듈 테스트: 닿은 이벤트에서 빠른 tag 엔티티만 골라 틱마다 한 번 낸다
import assert from "node:assert/strict";
import { test } from "node:test";
import { entities } from "../../engine/sim/ecs.ts";
import { emits, system } from "../../engine/sim/params.ts";
import { builtinSystems } from "../../engine/sim/systems.ts";
import type { GameDef } from "../../engine/sim/types.ts";
import { validateDef } from "../../engine/sim/validate.ts";
import { createState, step } from "../../engine/sim/world.ts";
import { systems as mod } from "./index.ts";

// 닿았다고 치는 시스템: 만든 차례대로 이웃한 두 엔티티마다 event(a, b)
const touch = system({ event: emits() }, "이웃한 엔티티 쌍마다 event", (ctx, p) => {
  const ids = ctx.rows("thing").map(({ t, row }) => t.ids[row]);
  for (let i = 0; i + 1 < ids.length; i += 2) ctx.emit(p.event, ids[i], ids[i + 1]);
});
const systems = { ...builtinSystems, ...mod, touch };
const game = (initial: GameDef["initial"]): GameDef => ({
  id: "g",
  title: "g",
  description: "g",
  tickRate: 60,
  world: { width: 1000, height: 1000, background: "#000" },
  actions: {},
  vars: {},
  components: { thing: {}, car: {} },
  prefabs: { car: { components: { thing: {}, car: {} } }, wall: { components: { thing: {} } } },
  initial,
  systems: [
    { use: "touch", with: { event: "bump" } },
    { use: "crash", with: { on: "bump", tag: "car", speed: 300, event: "crash" } },
  ],
});
const crashes = (def: GameDef) => {
  assert.deepEqual(validateDef(def, systems), []);
  const s = step(def, systems, createState(def, 1), []);
  return { events: s.events.filter((e) => e.type === "crash"), ids: entities(s).map((e) => e.id) };
};

test("빠르게 달리던 tag 엔티티가 닿으면 event(a=그 엔티티)", () => {
  const r = crashes(game([{ prefab: "wall", pos: { x: 0, y: 0 } }, { prefab: "car", pos: { x: 10, y: 0 }, vel: { x: 0, y: -400 } }]));
  assert.equal(r.events.length, 1);
  assert.equal(r.events[0].a, r.ids[1], "차가 a");
});

test("느리게 닿거나 tag 가 없는 엔티티끼리 닿으면 내지 않는다", () => {
  assert.equal(crashes(game([{ prefab: "wall", pos: { x: 0, y: 0 } }, { prefab: "car", pos: { x: 10, y: 0 }, vel: { x: 200, y: 200 } }])).events.length, 0, "속력 283 < 300");
  assert.equal(crashes(game([{ prefab: "wall", pos: { x: 0, y: 0 }, vel: { x: 900, y: 0 } }, { prefab: "wall", pos: { x: 10, y: 0 } }])).events.length, 0, "벽끼리");
});

test("한 틱에 여러 번 닿아도 한 번만 낸다", () => {
  const pair = [{ prefab: "car", pos: { x: 0, y: 0 }, vel: { x: 500, y: 0 } }, { prefab: "wall", pos: { x: 10, y: 0 } }];
  assert.equal(crashes(game([...pair, ...pair, ...pair])).events.length, 1);
});
