// traffic 모듈 테스트: 둘레에 차가 생기고, 도로 칸 위 오른쪽 차로로만 달리며, 앞을 막은 엔티티 앞에서 서고, 멀어지면 사라진다
import assert from "node:assert/strict";
import { test } from "node:test";
import { has, withSystemComponents } from "../../engine/sim/components.ts";
import { entities } from "../../engine/sim/ecs.ts";
import { len } from "../../engine/sim/math.ts";
import { builtinSystems } from "../../engine/sim/systems.ts";
import type { Entity, GameDef, State } from "../../engine/sim/types.ts";
import { validateDef } from "../../engine/sim/validate.ts";
import { createState, step } from "../../engine/sim/world.ts";
import { systems as mod } from "./index.ts";

const systems = { ...builtinSystems, ...mod };
const SIZE = 100, LANE = 20;
// 둘레를 도는 고리 길 (가운데는 빈 칸): 모든 칸이 두 갈래 또는 굽은 길
const ROWS = ["#######", "#.....#", "#.....#", "#.....#", "#.....#", "#.....#", "#######"];
const game = (extra: GameDef["initial"] = [], more: Record<string, unknown> = {}): GameDef =>
  withSystemComponents(
    {
      id: "g",
      title: "g",
      description: "g",
      tickRate: 60,
      world: { width: 700, height: 700, background: "#000" },
      actions: {},
      vars: {},
      components: { hub: {}, walker: {} },
      prefabs: {
        road: { components: {}, collider: { w: SIZE, h: SIZE } },
        hub: { components: { hub: {} }, collider: { w: 10, h: 10 } },
        walker: { components: { walker: {}, height: {} }, collider: { w: 10, h: 10 } },
        flyer: { components: { walker: {}, height: { z: 80 } }, collider: { w: 10, h: 10 } },
        car: { components: { driver: { long: 40, wide: 24 }, look: {} }, collider: { w: 40, h: 24 } },
      },
      tilemap: { tileSize: SIZE, legend: { "#": { prefab: "road" } }, rows: ROWS },
      initial: [{ prefab: "hub", pos: { x: 350, y: 350 } }, ...extra],
      systems: [
        { use: "traffic", with: { tag: "driver", around: "hub", yieldTo: ["walker"], cars: ["car"], roads: ["road"], count: 3, near: 200, far: 340, leave: 600, speed: 200, accel: 400, brake: 1200, lane: LANE, gap: 80, side: 10, close: 60, back: 20, apart: 120, over: 50, turnRate: 720, ...more } },
        { use: "move", with: { tag: "driver" } },
      ],
    },
    systems,
  ).def;
const cars = (s: State) => entities(s).filter((e) => has(e, "driver"));
const run = (def: GameDef, n: number, see: (s: State, tick: number) => void = () => {}) => {
  assert.deepEqual(validateDef(def, systems), []);
  let s = createState(def, 3);
  for (let i = 0; i < n; i++) see((s = step(def, systems, s, [])), i);
  return s;
};
/** 차가 길 칸 위에 있는가 (차로는 테스트 안에서 곧게 갈 때만 본다) */
const onRoad = (e: Entity) => {
  const tx = Math.floor(e.pos.x / SIZE), ty = Math.floor(e.pos.y / SIZE);
  return ROWS[ty]?.[tx] === "#";
};

test("둘레에 count 대까지 생기고, 도로 칸 위로만 오른쪽 차로를 따라 달린다", () => {
  let most = 0, moved = 0;
  run(game(), 600, (s) => {
    const cs = cars(s);
    most = Math.max(most, cs.length);
    for (const c of cs) {
      assert.ok(onRoad(c), `차 ${c.id} 가 (${Math.round(c.pos.x)}, ${Math.round(c.pos.y)}) 길 밖`);
      const v = c.vel, sp = len(v.x, v.y);
      if (sp < 1) continue;
      moved++;
      // 오른쪽 차로: 칸 가운데에서 가는 쪽의 오른쪽(위에서 보아 시계 방향 90도)으로 LANE 쯤 (굽는 중에는 비스듬하니 곧게 갈 때만 본다)
      const tx = (Math.floor(c.pos.x / SIZE) + 0.5) * SIZE, ty = (Math.floor(c.pos.y / SIZE) + 0.5) * SIZE;
      if (Math.abs(v.x) > 0.99 * sp) assert.ok(Math.abs((c.pos.y - ty) - Math.sign(v.x) * LANE) < 2, `동서로 가는 차 ${c.id} 의 차로 ${c.pos.y - ty}`);
      if (Math.abs(v.y) > 0.99 * sp) assert.ok(Math.abs((c.pos.x - tx) + Math.sign(v.y) * LANE) < 2, `남북으로 가는 차 ${c.id} 의 차로 ${c.pos.x - tx}`);
    }
  });
  assert.equal(most, 3);
  assert.ok(moved > 600, `움직인 차·틱 ${moved}`);
});

test("앞 gap 안에 yieldTo 엔티티가 있으면 서고, 발이 over 보다 높으면 (flyer) 지나간다", () => {
  // 북쪽 길 (y 0..100) 의 가운데: 두 차로(동쪽으로 y 70, 서쪽으로 y 30)에 사람을 하나씩 세운다
  const stand = (prefab: string) => {
    let stopped = 0, passed = 0;
    const people = [{ x: 350, y: 70 }, { x: 350, y: 30 }];
    run(game(people.map((pos) => ({ prefab, pos })), { count: 1, near: 0, far: 1000 }), 900, (s) => {
      for (const c of cars(s)) {
        if (len(c.vel.x, c.vel.y) < 1 && people.some((p) => Math.abs(c.pos.y - p.y) < 2 && Math.abs(c.pos.x - p.x) < 80 + 30)) stopped++;
        if (people.some((p) => Math.abs(c.pos.y - p.y) < 2 && Math.abs(c.pos.x - p.x) < 5)) passed++;
      }
    });
    return { stopped, passed };
  };
  const walker = stand("walker"), flyer = stand("flyer");
  assert.ok(walker.stopped > 30, "사람 앞에서 선다");
  assert.equal(walker.passed, 0, "사람을 뚫고 지나가지 않는다");
  assert.equal(flyer.stopped, 0, "위에 떠 있는 것은 막지 않는다");
  assert.ok(flyer.passed > 0, "그 아래로 지나간다");
});

test("둘레를 잴 엔티티가 leave 보다 멀어지면 차가 사라지고, 그 엔티티가 없으면 모든 차가 선다", () => {
  run(game([], { leave: 1 }), 60, (s) => assert.ok(cars(s).length <= 1, "생긴 차는 다음 틱에 leave 밖이라 사라진다"));
  const lone = game([{ prefab: "car", pos: { x: 350, y: 70 }, vel: { x: 100 } }]);
  lone.initial = lone.initial.filter((e) => e.prefab !== "hub");
  const s = run(lone, 1);
  assert.deepEqual(cars(s).map((c) => c.vel), [{ x: 0, y: 0 }]);
});
