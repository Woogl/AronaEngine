// 흐름장(flow.ts) 테스트: 벽을 돌아 목표에 닿는지, 곧장 보이면 똑바로 가는지, 못 걷는 자리·닿지 못하는 곳 처리, 수천 번 물어도 빠른지.
import assert from "node:assert/strict";
import { test } from "node:test";
import { canWalk, flowDir, walkPoint } from "./flow.ts";
import { navMesh } from "./nav.ts";
import type { GameDef, NavDef, Vec } from "./types.ts";

/** 평평한 월드 + 상자들 (x, y, w, h) */
function flat(width: number, height: number, nav: NavDef, boxes: [number, number, number, number][] = []): GameDef {
  const prefabs: GameDef["prefabs"] = {};
  const initial: GameDef["initial"] = [];
  boxes.forEach(([x, y, w, h], i) => {
    prefabs[`box${i}`] = { components: { wall: {}, height: { tall: 50 } }, collider: { w, h } };
    initial.push({ prefab: `box${i}`, pos: { x, y } });
  });
  return { id: "t", title: "t", description: "t", tickRate: 60, world: { width, height, background: "#000" }, actions: {}, vars: {}, components: { wall: {} }, prefabs, initial, systems: [], hud: [], nav: { blocks: ["wall"], ...nav } };
}

/** 흐름을 따라 걸어 본다: 한 걸음 step px. 지나간 자리가 모두 걸을 수 있는 칸이어야 한다. 끝 자리를 돌려준다 */
function follow(def: GameDef, from: Vec, to: Vec, step = 2, max = 5000): Vec {
  const m = navMesh(def);
  let at = { ...from };
  for (let i = 0; i < max; i++) {
    const d = flowDir(m, at, to);
    if (d.x === 0 && d.y === 0) break;
    const left = Math.sqrt((to.x - at.x) ** 2 + (to.y - at.y) ** 2);
    if (left <= step) return { ...to };
    at = { x: at.x + d.x * step, y: at.y + d.y * step };
    assert.ok(canWalk(m, at.x, at.y), `(${at.x}, ${at.y}) 는 못 걷는 칸`);
  }
  return at;
}

test("flow: 막힌 것이 없으면 목표로 똑바로, 도착하면 0", () => {
  const def = flat(400, 300, { cell: 10 });
  const m = navMesh(def);
  const d = flowDir(m, { x: 50, y: 50 }, { x: 350, y: 250 });
  assert.ok(Math.abs(d.x - 300 / Math.sqrt(300 * 300 + 200 * 200)) < 1e-12 && Math.abs(d.x * d.x + d.y * d.y - 1) < 1e-12);
  assert.deepEqual(flowDir(m, { x: 350, y: 250 }, { x: 350, y: 250 }), { x: 0, y: 0 });
});

test("flow: 벽을 돌아 목표에 닿고, 어디서 출발해도 걸을 수 있는 칸만 지난다", () => {
  // 가운데 세로 벽 (아래쪽만 틈)과 가로 벽
  const def = flat(400, 300, { cell: 10 }, [[200, 120, 20, 240], [300, 200, 120, 20]]);
  const to = { x: 350, y: 60 };
  for (const from of [{ x: 30, y: 30 }, { x: 150, y: 150 }, { x: 30, y: 280 }, { x: 330, y: 280 }, { x: 250, y: 100 }]) assert.deepEqual(follow(def, from, to), to, JSON.stringify(from));
});

test("flow: 못 걷는 자리의 목표는 가장 가까운 걸을 수 있는 칸으로, 못 걷는 자리에서는 걸을 수 있는 칸 쪽으로", () => {
  const def = flat(400, 300, { cell: 10 }, [[200, 150, 60, 60]]);
  const m = navMesh(def);
  const end = follow(def, { x: 30, y: 150 }, { x: 195, y: 150 });
  assert.ok(canWalk(m, end.x, end.y) && Math.abs(end.x - 170) <= 2 && Math.abs(end.y - 150) <= 2, JSON.stringify(end));
  const out = flowDir(m, { x: 175, y: 155 }, { x: 30, y: 150 });
  assert.ok(out.x < -0.9, "상자 안 왼쪽 가장자리에서는 왼쪽으로 나간다");
  assert.deepEqual(walkPoint(m, 30, 30), { x: 30, y: 30 });
  const w = walkPoint(m, 175, 152);
  assert.ok(canWalk(m, w.x, w.y) && w.x < 170 && w.y === 152, JSON.stringify(w));
});

test("flow: 닿지 못하는 곳에서는 0, 같은 물음은 늘 같은 답", () => {
  // 월드를 둘로 가르는 벽
  const def = flat(400, 300, { cell: 10 }, [[200, 150, 20, 300]]);
  const m = navMesh(def);
  assert.deepEqual(flowDir(m, { x: 50, y: 50 }, { x: 350, y: 50 }), { x: 0, y: 0 });
  const a = flowDir(m, { x: 50, y: 50 }, { x: 150, y: 250 });
  for (let i = 0; i < 100; i++) flowDir(m, { x: 50, y: 50 }, { x: (i * 37) % 180, y: (i * 53) % 300 }); // 다른 목표들로 기억을 밀어낸다
  assert.deepEqual(flowDir(m, { x: 50, y: 50 }, { x: 150, y: 250 }), a);
});
