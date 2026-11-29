// 길 찾기(nav.ts) 테스트: 메시 만들기(지형·타일 벽·상자·반지름), 길이 걸을 수 있는 곳만 지나는지, 꺾이는 점만 남는지, 못 가는 곳·못 걷는 자리 처리, 검증.
import assert from "node:assert/strict";
import { test } from "node:test";
import { findPath, navErrors, navMesh, type NavMesh } from "./nav.ts";
import { raycast } from "./tilemap.ts";
import type { GameDef, NavDef, Vec } from "./types.ts";

/** 평평한 월드 + 상자들 (x, y, w, h) */
function flat(width: number, height: number, nav: NavDef, boxes: [number, number, number, number][] = [], tall = 50): GameDef {
  const prefabs: GameDef["prefabs"] = {};
  const initial: GameDef["initial"] = [];
  boxes.forEach(([x, y, w, h], i) => {
    prefabs[`box${i}`] = { components: { wall: {}, height: { tall } }, collider: { w, h } };
    initial.push({ prefab: `box${i}`, pos: { x, y } });
  });
  return { id: "t", title: "t", description: "t", tickRate: 60, world: { width, height, background: "#000" }, actions: {}, vars: {}, components: { wall: {} }, prefabs, initial, systems: [], hud: [], nav: { blocks: ["wall"], ...nav } };
}

const walkable = (m: NavMesh, x: number, y: number) => {
  // 사각형의 변 위 점은 맞닿은 어느 쪽 칸이든 걸을 수 있으면 된다
  for (const [dx, dy] of [[0, 0], [-1e-6, 0], [0, -1e-6], [-1e-6, -1e-6]]) {
    const c = Math.floor((x + dx) / m.cell), r = Math.floor((y + dy) / m.cell);
    if (c >= 0 && r >= 0 && c < m.cols && r < m.rows && m.poly[r * m.cols + c] >= 0) return true;
  }
  return false;
};

/** 길의 모든 구간을 촘촘히 찍어 걸을 수 있는 곳만 지나는지 본다. 길이를 돌려준다 */
function walk(m: NavMesh, from: Vec, path: Vec[]): number {
  let len = 0, at = from;
  for (const p of path) {
    const d = Math.sqrt((p.x - at.x) ** 2 + (p.y - at.y) ** 2);
    for (let i = 0; i <= Math.ceil(d / 2); i++) {
      const t = d ? Math.min(1, (i * 2) / d) : 0, x = at.x + (p.x - at.x) * t, y = at.y + (p.y - at.y) * t;
      assert.ok(walkable(m, x, y), `(${x}, ${y}) 는 못 걷는 곳 (길 ${JSON.stringify(path)})`);
    }
    len += d;
    at = p;
  }
  return len;
}

test("빈 평지: 사각형 하나, 길은 도착점 하나", () => {
  const m = navMesh(flat(400, 300, { cell: 20 }));
  assert.equal(m.rects.length, 1);
  assert.deepEqual(findPath(m, { x: 30, y: 30 }, { x: 350, y: 250 }), [{ x: 350, y: 250 }]);
});

test("벽을 돌아간다: 꺾이는 점은 벽 모서리(반지름만큼 떨어진 곳)뿐이고 길이는 가장 짧은 길과 같다", () => {
  // 가운데 세로 벽: x 190~210, y 0~200 (아래 100px 가 열려 있다)
  const m = navMesh(flat(400, 300, { cell: 10, radius: 10 }, [[200, 100, 20, 200]]));
  const from = { x: 50, y: 50 }, to = { x: 350, y: 50 };
  const path = findPath(m, from, to);
  const len = walk(m, from, path);
  // 벽을 radius 10 넓히면 x 180~220, y ~210: 두 모서리 (180, 210), (220, 210) 을 돈다
  assert.deepEqual(path, [{ x: 180, y: 210 }, { x: 220, y: 210 }, to]);
  const best = Math.sqrt(130 ** 2 + 160 ** 2) * 2 + 40;
  assert.ok(Math.abs(len - best) < 1e-9, `길이 ${len} ≠ ${best}`);
  // 반대로 가도 같은 모서리를 거꾸로
  assert.deepEqual(findPath(m, to, from), [{ x: 220, y: 210 }, { x: 180, y: 210 }, from]);
});

test("미로: 어느 방향으로 가든 길은 걸을 수 있는 곳만 지나고 직선보다 짧지 않다", () => {
  const boxes: [number, number, number, number][] = [[150, 130, 20, 260], [300, 250, 20, 220], [450, 130, 20, 260], [225, 200, 150, 20], [520, 300, 140, 20]];
  const m = navMesh(flat(600, 400, { cell: 10, radius: 8 }, boxes));
  const spots: Vec[] = [{ x: 40, y: 40 }, { x: 560, y: 360 }, { x: 230, y: 80 }, { x: 380, y: 330 }, { x: 560, y: 60 }, { x: 60, y: 370 }, { x: 240, y: 300 }];
  for (const a of spots)
    for (const b of spots) {
      if (a === b) continue;
      const path = findPath(m, a, b);
      assert.deepEqual(path[path.length - 1], b);
      const len = walk(m, a, path);
      assert.ok(len >= Math.sqrt((b.x - a.x) ** 2 + (b.y - a.y) ** 2) - 1e-9);
      // 길을 따라가다 중간 점에서 다시 물어도 남은 길이 늘지 않는다 (한 걸음씩 다시 찾아도 헤매지 않는다)
      if (path.length > 1) assert.ok(walk(m, path[0], findPath(m, path[0], b)) <= len - Math.sqrt((path[0].x - a.x) ** 2 + (path[0].y - a.y) ** 2) + 1e-6);
    }
});

test("같은 물음은 늘 같은 답 (결정론), 메시는 정의마다 한 번", () => {
  const def = flat(600, 400, { cell: 10, radius: 8 }, [[150, 130, 20, 260], [300, 270, 20, 260]]);
  assert.equal(navMesh(def), navMesh(def));
  const a = findPath(navMesh(def), { x: 40, y: 40 }, { x: 560, y: 40 });
  assert.deepEqual(findPath(navMesh(structuredClone(def)), { x: 40, y: 40 }, { x: 560, y: 40 }), a);
  assert.ok(a.length >= 3);
});

test("못 걷는 자리: 출발점은 가까운 걸을 수 있는 자리부터, 도착점은 가까운 자리로 옮긴다", () => {
  const m = navMesh(flat(400, 300, { cell: 10, radius: 10 }, [[200, 150, 100, 100]]));
  // 상자 안 (190, 150) 은 넓힌 상자 x 140~260 의 왼쪽 변 x 140 으로
  assert.deepEqual(findPath(m, { x: 50, y: 150 }, { x: 190, y: 150 }), [{ x: 140, y: 150 }]);
  assert.deepEqual(findPath(m, { x: 190, y: 150 }, { x: 50, y: 150 }), [{ x: 50, y: 150 }]);
});

test("격자선 위의 점·문과 한 줄인 점: 곧장 갈 수 있으면 점 하나, 돌아가도 반대쪽으로 가지 않는다 (리뷰가 찾은 경우)", () => {
  // 아래 가운데 상자: 사각형은 위 띠 하나와 아래 좌우 둘
  const m = navMesh(flat(100, 40, { cell: 10 }, [[55, 30, 10, 20]]));
  assert.deepEqual(findPath(m, { x: 80, y: 20 }, { x: 20, y: 20 }), [{ x: 20, y: 20 }]);
  assert.deepEqual(findPath(m, { x: 80, y: 25 }, { x: 20, y: 20 }), [{ x: 60, y: 20 }, { x: 20, y: 20 }]);
  assert.deepEqual(findPath(m, { x: 80, y: 20 }, { x: 20, y: 25 }), [{ x: 50, y: 20 }, { x: 20, y: 25 }]);
  // 매 틱 첫 점으로 걸어가면 닿는다 (제자리에서 오가지 않는다)
  const w = navMesh(flat(200, 60, { cell: 10 }, [[95, 40, 10, 20]]));
  let at = { x: 150, y: 30 }, walked = 0;
  for (let i = 0; i < 100 && (at.x !== 40 || at.y !== 30); i++) {
    const next = findPath(w, at, { x: 40, y: 30 })[0];
    const d = Math.sqrt((next.x - at.x) ** 2 + (next.y - at.y) ** 2), k = Math.min(1, 5.5 / d);
    at = { x: at.x + (next.x - at.x) * k, y: at.y + (next.y - at.y) * k };
    walked += d * k;
  }
  assert.deepEqual(at, { x: 40, y: 30 });
  assert.ok(walked < 111, `걸은 거리 ${walked}`);
  // 문 둘 가운데 먼 쪽으로 들어서야 곧은 길: 곧장 갈 수 있으면 점 하나
  const two = navMesh(flat(60, 40, { cell: 10 }, [[45, 15, 10, 10]]));
  assert.deepEqual(findPath(two, { x: 52, y: 35 }, { x: 20, y: 5 }), [{ x: 20, y: 5 }]);
  assert.deepEqual(findPath(two, { x: 20, y: 5 }, { x: 52, y: 35 }), [{ x: 52, y: 35 }]);
});

test("월드 크기가 칸의 배수가 아니어도 길은 월드 안", () => {
  const m = navMesh(flat(405, 105, { cell: 20 }));
  assert.deepEqual(findPath(m, { x: 10, y: 10 }, { x: 500, y: 500 }), [{ x: 405, y: 105 }]);
});

test("모서리만 맞닿은 상자 사이로는 지나가지 않는다", () => {
  const m = navMesh(flat(100, 100, { cell: 10 }, [[25, 25, 50, 50], [75, 75, 50, 50]]));
  const path = findPath(m, { x: 80, y: 20 }, { x: 20, y: 80 });
  assert.deepEqual(path[path.length - 1], { x: 50, y: 50 }, "건너편은 닿지 않으니 가장 가까운 자리까지");
  // 맞닿은 모서리를 지나는 격자선을 따라가도 새지 않는다
  const pinch = navMesh(flat(40, 40, { cell: 10 }, [[30, 10, 20, 20], [10, 30, 20, 20]]));
  assert.deepEqual(findPath(pinch, { x: 20, y: 5 }, { x: 20, y: 35 }), [{ x: 20, y: 20 }]);
  assert.deepEqual(findPath(pinch, { x: 5, y: 20 }, { x: 35, y: 20 }), [{ x: 20, y: 20 }]);
  // 그 모서리에 서서 다시 물어도 건너편으로 넘어가지 않는다 (매 틱 첫 점으로 걸어도 새지 않는다)
  assert.deepEqual(findPath(pinch, { x: 20, y: 20 }, { x: 20, y: 35 }), []);
  // 돌아갈 길이 있으면 돌아간다
  const around = navMesh(flat(60, 60, { cell: 10 }, [[40, 20, 20, 20], [20, 40, 20, 20]]));
  const detour = findPath(around, { x: 30, y: 15 }, { x: 30, y: 45 });
  walk(around, { x: 30, y: 15 }, detour);
  assert.deepEqual(detour[detour.length - 1], { x: 30, y: 45 });
  assert.ok(detour.length > 1, JSON.stringify(detour));
});

test("이어진 길이 없으면 도착점에 가장 가까이 가는 길", () => {
  // 월드를 둘로 가르는 벽
  const m = navMesh(flat(400, 300, { cell: 10 }, [[200, 150, 20, 300]]));
  const from = { x: 50, y: 40 }, path = findPath(m, from, { x: 350, y: 200 });
  walk(m, from, path);
  assert.deepEqual(path[path.length - 1], { x: 190, y: 200 });
});

test("step 이하 높이의 상자는 막지 않는다", () => {
  const low = flat(400, 300, { cell: 10, step: 12 }, [[200, 150, 20, 300]], 10);
  assert.deepEqual(findPath(navMesh(low), { x: 50, y: 40 }, { x: 350, y: 200 }), [{ x: 350, y: 200 }]);
});

test("지형: 땅이 없는 칸과 가파른 비탈은 돌아가고, 완만한 언덕은 넘는다", () => {
  const def = flat(500, 400, { cell: 25, climb: 1 });
  // 칸 100px. x 100~300 띠에서 y 100~300 은 구멍(null), y 200~400 은 높이 300 절벽이라 위쪽(y < 100)만 열려 있다. 오른쪽은 완만한 언덕(50)
  def.terrain = { cell: 100, color: "#0f0", heights: [[0, 0, 0, 0, 50, 0], [0, 0, 0, 0, 50, 0], [0, 0, null, 0, 50, 0], [0, 0, 300, 0, 50, 0], [0, 0, 300, 0, 50, 0]] };
  const m = navMesh(def);
  const from = { x: 50, y: 250 }, to = { x: 450, y: 250 };
  const path = findPath(m, from, to);
  walk(m, from, path);
  assert.deepEqual(path[path.length - 1], to, "언덕 너머까지 간다");
  assert.deepEqual(path.slice(0, -1), [{ x: 100, y: 100 }, { x: 300, y: 100 }], "구멍·절벽 띠의 위쪽 모서리를 돈다");
  assert.ok(!walkable(m, 212, 162) && !walkable(m, 212, 362), "구멍과 절벽은 못 걷는다");
  assert.ok(walkable(m, 412, 112), "기울기 0.5 언덕은 걷는다");
});

test("검증: cell·radius·climb·step·blocks", () => {
  const ok = flat(400, 300, { cell: 20 }, [[100, 100, 20, 20]]);
  assert.deepEqual(navErrors(ok, () => ok), []);
  // 게임의 nav 를 물려받은 씬도 그 씬의 지형·월드에 맞는지 본다
  const shared = flat(400, 400, { cell: 200 });
  const scene = { ...shared, terrain: { cell: 100, color: "#0f0", heights: [[0, 0, 0, 0, 0], [0, 0, 0, 0, 0], [0, 0, 0, 0, 0], [0, 0, 0, 0, 0], [0, 0, 0, 0, 0]] } };
  shared.scenes = { play: {} };
  assert.match(navErrors(shared, () => scene).join(), /scenes\.play\.nav\.cell: 지형 칸/);
  const bad = flat(400, 300, { cell: 0.5, radius: -1, climb: 0, step: -1, blocks: ["ghost"] });
  assert.equal(navErrors(bad, () => bad).length, 5);
  const zero = flat(400, 300, { cell: 0 });
  assert.match(navErrors(zero, () => zero).join(), /nav\.cell/);
  const huge = flat(400_000, 400_000, { cell: 10 });
  assert.match(navErrors(huge, () => huge).join(), /너무 크다/);
  const coarse = flat(400, 400, { cell: 200 });
  coarse.terrain = { cell: 100, color: "#0f0", heights: [[0, 0, 0, 0, 0], [0, 0, 0, 0, 0], [0, 0, 0, 0, 0], [0, 0, 0, 0, 0], [0, 0, 0, 0, 0]] };
  assert.match(navErrors(coarse, () => coarse).join(), /지형 칸/);
});

test("nav 가 없는 정의에서 길을 물으면 고칠 곳을 알려 주는 오류", () => {
  const def = flat(100, 100, { cell: 10 });
  delete def.nav;
  assert.throws(() => navMesh(def), /nav 가 없다/);
});

/** 타일맵 월드 (한 칸 10px, # 은 solid) */
const tiles = (rows: string[], nav: NavDef = { cell: 5 }): GameDef => ({
  ...flat(rows[0].length * 10, rows.length * 10, nav),
  tilemap: { tileSize: 10, legend: { "#": { solid: true } }, rows },
});

test("타일 벽: solid 칸을 돌아가는 꺾임점, 곧게 갈 수 있으면 바로, 막혔으면 가장 가까이까지", () => {
  const d = tiles(["..........", "..........", "#####.....", "..........", ".........."], { cell: 5, radius: 1 }); // 반지름이 있어 꺾임점이 벽 모서리에 딱 붙지 않는다
  const m = navMesh(d);
  assert.deepEqual(findPath(m, { x: 5, y: 5 }, { x: 95, y: 5 }), [{ x: 95, y: 5 }], "가리는 것이 없으면 목표 하나");
  const from = { x: 5, y: 45 }, p = findPath(m, from, { x: 5, y: 5 });
  assert.ok(p.length >= 2, `벽을 돌아간다 (${JSON.stringify(p)})`);
  assert.deepEqual(p.at(-1), { x: 5, y: 5 }, "마지막은 목표 그대로");
  walk(m, from, p);
  let at = from;
  for (const q of p) assert.equal(raycast(d, at, q), undefined, `꺾임점 사이는 벽이 없다 ${JSON.stringify(at)} → ${JSON.stringify(q)}`), (at = q);
  assert.deepEqual(findPath(navMesh(structuredClone(d)), from, { x: 5, y: 5 }), p, "같은 입력이면 같은 길");
  // 벽 칸 안의 목표는 가장 가까운 걸을 수 있는 자리로
  const inWall = findPath(m, from, { x: 15, y: 25 }).at(-1)!;
  assert.ok(walkable(m, inWall.x, inWall.y), `벽 칸 목표 → 걸을 수 있는 자리 ${JSON.stringify(inWall)}`);
  // 벽으로 갈린 곳: 건너편에 닿지 않는다 (마지막 점이 벽 이쪽)
  const cut = navMesh(tiles(["..#..", "..#..", "..#.."]));
  const end = findPath(cut, { x: 5, y: 5 }, { x: 45, y: 5 }).at(-1)!;
  assert.ok(end.x <= 20, `벽 너머로 가지 않는다 (벽 칸은 x 20~30) ${JSON.stringify(end)}`);
  // 대각선으로 벽 모서리 두 칸 사이를 빠져나가지 않는다
  const pinch = navMesh(tiles([".#", "#."]));
  const corner = findPath(pinch, { x: 5, y: 5 }, { x: 15, y: 15 }).at(-1);
  assert.ok(!corner || corner.x <= 10 || corner.y <= 10, `모서리 틈 (건너편 칸에 들어가지 않는다) ${JSON.stringify(corner)}`);
});

test("타일 벽 + radius: 몸 반지름만큼 벽에서 떨어져 걷고, 좁은 틈은 지나지 못한다", () => {
  // 두 칸(20px) 틈과 한 칸(10px) 틈
  const rows = ["..........", "..........", "###..#####", "..........", ".........."];
  const m = navMesh(tiles(rows, { cell: 2, radius: 4 }));
  const p = findPath(m, { x: 5, y: 45 }, { x: 5, y: 5 });
  assert.equal(p.at(-1)?.y, 5, "두 칸 틈으로 지나간다");
  walk(m, { x: 5, y: 45 }, p);
  const narrow = navMesh(tiles(["..........", "..........", "#####.####", "..........", ".........."], { cell: 2, radius: 6 }));
  assert.ok((findPath(narrow, { x: 5, y: 45 }, { x: 5, y: 5 }).at(-1)?.y ?? 45) > 25, "몸보다 좁은 한 칸 틈은 못 지난다");
});
