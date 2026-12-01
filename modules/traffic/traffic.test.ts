// traffic 모듈 테스트: 둘레에 차가 생기고, 도로 칸 위 오른쪽 차로로만 달리며, 앞을 막은 엔티티 앞에서 서고, 멀어지면 사라진다
import assert from "node:assert/strict";
import { test } from "node:test";
import { has, withSystemComponents } from "../../engine/sim/components.ts";
import { entities } from "../../engine/sim/ecs.ts";
import { cosSin, len } from "../../engine/sim/math.ts";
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

// 가운데 칸 (3, 3) 이 네 갈래 갈림길인 십자 길
const CROSS = ["...#...", "...#...", "...#...", "#######", "...#...", "...#...", "...#..."];
/** 십자 길 + 동쪽으로 가는 차 프리팹 (문 wx·wy 를 정해 둔다) */
const cross = (extra: GameDef["initial"], prefabs: GameDef["prefabs"]): GameDef => {
  const def = game(extra, { count: 0 });
  return { ...def, tilemap: { ...def.tilemap!, rows: CROSS }, prefabs: { ...def.prefabs, ...prefabs } };
};
const east = (wx: number) => ({ components: { driver: { dir: 0, wx, wy: 350 + LANE, long: 40, wide: 24 }, look: {} }, collider: { w: 40, h: 24 } });

test("갈림길은 고른 쪽의 나갈 자리가 비었을 때만 들어간다 (막혔으면 문에서 서서 다른 쪽을 다시 고른다)", () => {
  // 동쪽 출구 너머에 사람 앞에서 선 차 (b). a 는 서쪽 문 앞에서 갈림길로 온다
  const def = cross(
    [{ prefab: "a", pos: { x: 220, y: 350 + LANE } }, { prefab: "b", pos: { x: 430, y: 350 + LANE } }, { prefab: "walker", pos: { x: 480, y: 350 + LANE } }],
    { a: east(300), b: east(500) },
  );
  let through = false;
  run(def, 600, (s) => {
    const a = cars(s).find((c) => Math.abs(c.pos.x - 430) > 1 || Math.abs(c.pos.y - 350 - LANE) > 1);
    if (!a) return;
    const inside = Math.floor(a.pos.x / SIZE) === 3 && Math.floor(a.pos.y / SIZE) === 3;
    if (inside) assert.notEqual(Number(a.components.driver.dir), 0, "막힌 동쪽으로는 갈림길에 들어가지 않는다");
    if (Math.floor(a.pos.y / SIZE) !== 3) through = true;
  });
  assert.ok(through, "비어 있는 남·북으로 빠져나간다");
});

test("뒤에서 밀려 문을 지나친 차는 문에 닿은 것으로 치고 가던 쪽으로 간다 (뒤돌아 민 것과 마주 보지 않는다)", () => {
  // c 는 서쪽 문(300) 을 10 지나친 자리, 바로 뒤(서쪽)에 사람
  const def = cross([{ prefab: "c", pos: { x: 310, y: 350 + LANE } }, { prefab: "walker", pos: { x: 260, y: 350 + LANE } }], { c: east(300) });
  let left = false;
  run(def, 300, (s) => {
    const c = cars(s)[0];
    if (left) return;
    assert.ok(Math.abs(Number(c.components.look.angle)) < 100, `갈림길을 나갈 때까지 서쪽으로 돌지 않는다 (${c.components.look.angle})`);
    left = Math.floor(c.pos.x / SIZE) !== 3 || Math.floor(c.pos.y / SIZE) !== 3;
  });
  assert.ok(left, "갈림길을 빠져나간다");
});

/** 차 c 의 몸(돌아간 long 40 × wide 24)이 (x, y) 의 10 × 10 사람 상자와 겹치는가 (분리축 넷) */
const overlaps = (c: Entity, x: number, y: number) => {
  const [c0, s0] = cosSin(Number(c.components.look.angle)), [cos, sin] = [Math.abs(c0), Math.abs(s0)], [dx, dy] = [x - c.pos.x, y - c.pos.y];
  const along = Math.abs(dx * c0 + dy * s0), side = Math.abs(dy * c0 - dx * s0);
  return Math.abs(dx) < 20 * cos + 12 * sin + 5 && Math.abs(dy) < 20 * sin + 12 * cos + 5 && along < 20 + 5 * (cos + sin) && side < 12 + 5 * (cos + sin);
};

test("굽는 차의 몸(돌아간 long × wide)은 사람의 몸 상자로 파고들지 않는다 (앞만 보는 yield 는 굽는 동안 옆에서 닿는 것을 못 본다)", () => {
  // 왼쪽 세로 길을 북쪽으로 오던 차가 북서 모퉁이 칸에서 동쪽으로 굽는다. 사람은 굽는 안쪽·나가는 차로 가까이에 선다
  const north = { components: { driver: { dir: 3, wx: 70, wy: 200, long: 40, wide: 24 }, look: { angle: -90 } }, collider: { w: 24, h: 40 } };
  for (const [x, y] of [[95, 85], [100, 90], [105, 85], [125, 80], [135, 75]]) {
    const def = game([{ prefab: "n", pos: { x: 70, y: 260 } }, { prefab: "walker", pos: { x, y } }], { count: 0 });
    run({ ...def, prefabs: { ...def.prefabs, n: north } }, 180, (s) => assert.ok(!overlaps(cars(s)[0], x, y), `사람 (${x}, ${y}) 에 파고들었다`));
  }
});

test("yieldTo 앞에 서서 patience 초를 넘게 기다리면 돌아서 맞은편 차로로 간다 (0 이면 계속 기다린다)", () => {
  // a 는 갈림길 서쪽 칸에서 동쪽으로, 바로 앞 차로에 사람이 비키지 않고 서 있다
  const go = (patience: number) => {
    const def = cross([{ prefab: "a", pos: { x: 250, y: 350 + LANE } }, { prefab: "walker", pos: { x: 310, y: 350 + LANE } }], { a: east(300) });
    let back = false, still = true;
    run({ ...def, systems: def.systems.map((u) => (u.use === "traffic" ? { ...u, with: { ...u.with, patience } } : u)) }, 180, (s) => {
      const a = cars(s)[0];
      if (Math.abs(a.pos.x - 250) > 30) still = false;
      if (Number(a.components.driver.dir) === 2 && a.pos.x < 200 && Math.abs(a.pos.y - 350 + LANE) < 2) back = true;
    });
    return { back, still };
  };
  assert.deepEqual(go(0), { back: false, still: true }, "patience 0 이면 계속 기다린다");
  assert.deepEqual(go(1), { back: true, still: false }, "1초 넘게 기다리면 돌아서 맞은편 차로로 떠난다");
  // 굽은 길 칸 (북서 모퉁이: 동·남으로 이어진다) 에서는 왔던 쪽 맞은편이 길이 아니니 돌지 않고 기다린다 (길 밖으로 나가 사라지지 않는다)
  const north = { components: { driver: { dir: 3, wx: 70, wy: 200, long: 40, wide: 24 }, look: { angle: -90 } }, collider: { w: 24, h: 40 } };
  for (const [x, y] of [[110, 70], [100, 72]]) {
    const def = game([{ prefab: "n", pos: { x: 70, y: 260 } }, { prefab: "walker", pos: { x, y } }], { count: 0, patience: 1 });
    run({ ...def, prefabs: { ...def.prefabs, n: north } }, 600, (s) => {
      const c = cars(s)[0];
      assert.ok(c && onRoad(c), `사람 (${x}, ${y}) 앞 굽은 길의 차가 길 위에 남는다`);
    });
  }
});
