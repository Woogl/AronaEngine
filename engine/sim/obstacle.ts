// 막는 엔티티 (moveAndCollide 의 obstacles·pushables): 움직이는 몸을 사각형(collider w·h)으로 막고, 밀리고, 겹친 몸을 빼낸다. 많으면 공간 격자로 가까운 것만 본다.
import { core, type CoreCols } from "./ecs.ts";
import type { RowRef } from "./spatial.ts";
import { overlappingTiles, STAND_EPS, tileAt } from "./tilemap.ts";
import type { GameDef, Vec } from "./types.ts";

/** 이보다 얕게 겹친 것은 맞닿은 것으로 본다 (px, 나란히 놓인 상자 이음매에 걸리지 않게) */
const TOUCH_EPS = 0.001;
/** 막는 엔티티가 이보다 적으면 격자 없이 모두 본다 */
const GRID_MIN = 32;
/** 격자 한 칸은 막는 엔티티 평균 크기의 CELL_SIZES 배 (px, 이 범위 안에서): 엔티티 하나가 한두 칸에만 걸친다 */
const CELL_SIZES = 4;
const CELL_MIN = 32;
const CELL_MAX = 512;
/** 격자에 넣을 때 칸의 이만큼(1/CELL_SLACK) 넉넉히 덮는다: 조금 움직여도(밀림·걷기) 다시 넣지 않는다 */
const CELL_SLACK = 8;
/** 한 엔티티가 이보다 많은 칸을 덮으면(긴 벽) 칸에 넣지 않고 늘 본다 */
const BIG_CELLS = 16;

type Axis = "x" | "y";

interface Obstacle {
  id: number;
  c: CoreCols;
  row: number;
  /** 밀리는가 (pushables) */
  push: boolean;
  /** 격자에 넣을 때 덮은 범위 [x0, y0, x1, y1]. 이 밖으로 나가면 다시 넣는다 */
  box: [number, number, number, number];
}

/** moveAndCollide 한 번(한 틱의 한 줄) 동안 쓰는 막는 엔티티 묶음. 자리는 늘 열에서 바로 읽으므로 밀리거나 움직인 뒤에도 맞다 */
export interface ObstacleField {
  /** 한 몸을 옮기기 전에 먼저 부른다. 이미 겹쳐 있는 막는 엔티티 밖으로 pos 를 빼낸다 (움직이는 벽·오르는 바닥이 미는 것도 이것): 덜 겹친 축으로, 그 자리가 solid 타일이면 다른 축으로, 둘 다 안 되면 그대로 둔다 (끼임).
   *  reach = 이 몸이 이번 틱에 가장 멀리 갈 거리 (px): 그 안의 막는 엔티티를 한 번만 찾아 두고 ride·block 이 같이 쓴다 */
  free(id: number, pos: Vec, half: Vec, reach: number): void;
  /** (free 뒤에) 발밑의 움직이는 막는 엔티티가 이번 틱에 실어 가는 거리 (vel*dt, 위로 오르는 몫은 free 가 밀어 올리므로 0). 없으면 undefined */
  ride(id: number, pos: Vec, half: Vec, dt: number): Vec | undefined;
  /** (free 뒤에) 한 축을 from 에서 pos 까지 옮긴 뒤: 가는 길의 막는 엔티티 면에 pos 를 맞춘다 (밀리는 것은 밀 수 있는 만큼 밀고 따라간다). 막혔으면 true.
   *  옮기기 전에 이미 겹쳐 있던 것은 막지 않는다 (걸어 나올 수 있게) */
  block(axis: Axis, id: number, pos: Vec, half: Vec, from: number): boolean;
  /** 이 시스템이 방금 옮긴 엔티티가 막는 엔티티이기도 하면 격자의 자리를 고친다 */
  moved(id: number): void;
}

/** rows: 막는 엔티티 (번호 순, ctx.rows), pushable: 그중 밀리는 것 */
export function obstacleField(def: GameDef, rows: RowRef[], pushable: (row: RowRef) => boolean): ObstacleField {
  const list: Obstacle[] = rows.map((r) => ({ id: r.t.ids[r.row], c: core(r.t), row: r.row, push: pushable(r), box: [0, 0, 0, 0] }));
  const ts = def.tilemap?.tileSize ?? 1;
  const all = list.map((_, i) => i);

  // 격자: 칸 → 그 칸에 걸친 막는 엔티티 번호들 (list 안 순서). 자리를 옮기면 새 칸에 더 넣기만 한다 (옛 칸에 남은 것은 후보만 늘린다: 판정은 늘 지금 자리로 한다)
  let cell = 0;
  let size = 0;
  for (const b of list) size += Math.max(b.c.w[b.row], b.c.h[b.row]);
  if (list.length >= GRID_MIN && Number.isFinite(size)) cell = Math.min(CELL_MAX, Math.max(CELL_MIN, (size / list.length) * CELL_SIZES));
  const grid = new Map<number, number[]>();
  const big: number[] = [];
  const byId = new Map<number, number>();
  const key = (cx: number, cy: number) => cx * 1000003 + cy; // 먼 칸끼리 겹쳐도 후보만 늘 뿐 빠지지 않는다
  const insert = (i: number) => {
    const b = list[i];
    const x = b.c.x[b.row], y = b.c.y[b.row], hw = b.c.w[b.row] / 2, hh = b.c.h[b.row] / 2;
    const slack = cell / CELL_SLACK;
    b.box = [x - hw - slack, y - hh - slack, x + hw + slack, y + hh + slack];
    const x0 = Math.floor(b.box[0] / cell), x1 = Math.floor(b.box[2] / cell), y0 = Math.floor(b.box[1] / cell), y1 = Math.floor(b.box[3] / cell);
    if (!((x1 - x0 + 1) * (y1 - y0 + 1) <= BIG_CELLS)) {
      // 큰 것·자리가 유한하지 않은 것은 늘 본다
      b.box = [-Infinity, -Infinity, Infinity, Infinity];
      big.push(i);
      return;
    }
    for (let cy = y0; cy <= y1; cy++)
      for (let cx = x0; cx <= x1; cx++) {
        const k = key(cx, cy);
        const bucket = grid.get(k);
        if (bucket) bucket.push(i);
        else grid.set(k, [i]);
      }
  };
  if (cell) list.forEach((b, i) => (byId.set(b.id, i), insert(i)));
  const seen = cell ? new Uint32Array(list.length) : undefined;
  let stamp = 0;

  /** 이 범위에 걸칠 수 있는 막는 엔티티들 (list 안 번호, 오름차순 = 엔티티 번호 순). 격자가 있든 없든 판정 결과와 순서가 같다 */
  const near = (x0: number, y0: number, x1: number, y1: number): number[] => {
    if (!cell || !seen) return all;
    const cx0 = Math.floor(x0 / cell), cx1 = Math.floor(x1 / cell), cy0 = Math.floor(y0 / cell), cy1 = Math.floor(y1 / cell);
    if (!((cx1 - cx0 + 1) * (cy1 - cy0 + 1) <= list.length)) return all; // 아주 넓거나 유한하지 않은 범위
    stamp++;
    const found: number[] = [];
    for (const i of big) (seen[i] = stamp), found.push(i);
    for (let cy = cy0; cy <= cy1; cy++)
      for (let cx = cx0; cx <= cx1; cx++) {
        const bucket = grid.get(key(cx, cy));
        if (!bucket) continue;
        for (const i of bucket) if (seen[i] !== stamp) (seen[i] = stamp), found.push(i);
      }
    return found.sort((p, q) => p - q);
  };
  /** 자리가 바뀐 막는 엔티티가 넣어 둔 범위를 벗어났으면 다시 넣는다 */
  const moved = (i: number) => {
    if (!cell) return;
    const b = list[i];
    const x = b.c.x[b.row], y = b.c.y[b.row], hw = b.c.w[b.row] / 2, hh = b.c.h[b.row] / 2;
    if (!(x - hw >= b.box[0] && y - hh >= b.box[1] && x + hw <= b.box[2] && y + hh <= b.box[3])) insert(i);
  };

  const at = (b: Obstacle, axis: Axis) => (axis === "x" ? b.c.x[b.row] : b.c.y[b.row]);
  const halfOf = (b: Obstacle, axis: Axis) => (axis === "x" ? b.c.w[b.row] : b.c.h[b.row]) / 2;
  const inSolid = (pos: Vec, half: Vec) => !!def.tilemap && overlappingTiles(def, pos, { x: half.x * 2, y: half.y * 2 }).some(([tx, ty]) => tileAt(def, tx, ty).solid);

  /** 몸(중심 pos, 반 크기 half)이 한 축으로 from 에서 pos 로 갈 때 b 가 막는 자리 (몸 중심). 옆 축이 겹치지 않거나, 옮기기 전에 이미 그 면을 넘어 있었으면 undefined */
  const face = (b: Obstacle, axis: Axis, pos: Vec, half: Vec, from: number): number | undefined => {
    const side = axis === "x" ? "y" : "x";
    if (half[side] + halfOf(b, side) - Math.abs(pos[side] - at(b, side)) <= TOUCH_EPS) return undefined;
    const forward = pos[axis] > from;
    const f = forward ? at(b, axis) - halfOf(b, axis) - half[axis] : at(b, axis) + halfOf(b, axis) + half[axis];
    return (forward ? from > f + TOUCH_EPS : from < f - TOUCH_EPS) ? undefined : f;
  };

  /** 밀리는 엔티티 i 를 한 축으로 want 만큼 민다: solid 타일·월드 좌우 끝·다른 막는 엔티티(밀리는 것도, 미는 몸 by 는 빼고)에 막힌 데까지. 실제로 간 거리 */
  const push = (i: number, axis: Axis, want: number, by: number): number => {
    const b = list[i];
    const pos = { x: b.c.x[b.row], y: b.c.y[b.row] };
    const half = { x: b.c.w[b.row] / 2, y: b.c.h[b.row] / 2 };
    const start = pos[axis], goal = start + want;
    const forward = want > 0;
    const stop = (f: number) => void (pos[axis] = forward ? Math.min(pos[axis], f) : Math.max(pos[axis], f));
    pos[axis] = goal;
    if (def.tilemap)
      for (const [tx, ty] of overlappingTiles(def, pos, { x: half.x * 2, y: half.y * 2 })) {
        if (!tileAt(def, tx, ty).solid) continue;
        const k = axis === "x" ? tx : ty;
        stop(forward ? k * ts - half[axis] : (k + 1) * ts + half[axis]);
      }
    if (axis === "x") stop(forward ? def.world.width - half.x : half.x);
    const lo = Math.min(start, pos[axis]) - half[axis], hi = Math.max(start, pos[axis]) + half[axis];
    for (const j of axis === "x" ? near(lo, pos.y - half.y, hi, pos.y + half.y) : near(pos.x - half.x, lo, pos.x + half.x, hi)) {
      if (j === i || list[j].id === by) continue;
      const f = face(list[j], axis, pos, half, start);
      if (f !== undefined) stop(f);
    }
    // 이미 타일·다른 엔티티에 묻혀 있던 것을 뒤로 당기지는 않는다
    pos[axis] = forward ? Math.max(start, pos[axis]) : Math.min(start, pos[axis]);
    if (axis === "x") b.c.x[b.row] = pos.x;
    else b.c.y[b.row] = pos.y;
    moved(i);
    return pos[axis] === goal ? want : pos[axis] - start; // 다 갔으면 받은 값 그대로 (미는 몸이 반올림 오차로 멈추지 않게)
  };

  /** 가장 빠른 막는 엔티티의 속력 (px/s): 0 이면 실어 갈 것이 없다 */
  let fastest = 0;
  for (const b of list) fastest = Math.max(fastest, Math.abs(b.c.vx[b.row]), Math.abs(b.c.vy[b.row]));
  /** 지금 옮기는 몸 둘레의 막는 엔티티 (free 가 정한다) */
  let around = all;

  return {
    free(id, pos, half, reach) {
      const look = () => (around = near(pos.x - half.x - reach, pos.y - half.y - reach, pos.x + half.x + reach, pos.y + half.y + reach));
      const from = { x: pos.x, y: pos.y };
      for (const i of look()) {
        const b = list[i];
        if (b.id === id) continue;
        const px = half.x + halfOf(b, "x") - Math.abs(pos.x - at(b, "x"));
        const py = half.y + halfOf(b, "y") - Math.abs(pos.y - at(b, "y"));
        if (!(px > TOUCH_EPS && py > TOUCH_EPS)) continue;
        for (const axis of px <= py ? (["x", "y"] as const) : (["y", "x"] as const)) {
          const to = { x: pos.x, y: pos.y };
          to[axis] += (axis === "x" ? px : py) * (pos[axis] < at(b, axis) ? -1 : 1);
          if (inSolid(to, half)) continue;
          pos[axis] = to[axis];
          break;
        }
      }
      if (pos.x !== from.x || pos.y !== from.y) look(); // 빼낸 자리 둘레로 다시
    },

    ride(id, pos, half, dt) {
      if (!(fastest > 0)) return undefined;
      const bottom = pos.y + half.y;
      for (const i of around) {
        const b = list[i];
        const dx = b.c.vx[b.row] * dt, dy = b.c.vy[b.row] * dt;
        if (b.id === id || (dx === 0 && dy === 0)) continue;
        // 이번 틱에 이미 움직였든 아직이든 탄 것으로 본다: 발이 지금 윗면이나 움직이기 전 윗면에 있다
        const x = at(b, "x"), top = at(b, "y") - halfOf(b, "y"), wide = halfOf(b, "x") + half.x;
        const over = Math.abs(pos.x - x) < wide || Math.abs(pos.x - (x - dx)) < wide;
        if (over && (Math.abs(bottom - top) <= STAND_EPS || Math.abs(bottom - (top - dy)) <= STAND_EPS)) return { x: dx, y: Math.max(0, dy) };
      }
      return undefined;
    },

    block(axis, id, pos, half, from) {
      if (pos[axis] === from) return false;
      const forward = pos[axis] > from;
      const reached = (f: number, limit: number) => (forward ? limit > f : limit < f);
      // 1) 밀리지 않는 것이 막는 자리까지 줄이고  2) 밀리는 것은 번호 순으로, 거기까지 가는 데 걸리는 만큼 민다
      let limit = pos[axis];
      const pushes: number[] = [];
      for (const i of around) {
        const b = list[i];
        if (b.id === id) continue;
        const f = face(b, axis, pos, half, from);
        if (f === undefined || !reached(f, limit)) continue;
        if (b.push) pushes.push(i);
        else limit = f;
      }
      for (const i of pushes) {
        const f = face(list[i], axis, pos, half, from);
        if (f === undefined || !reached(f, limit)) continue;
        const want = limit - f;
        const got = push(i, axis, want, id);
        if (got !== want) limit = f + got;
      }
      if (limit === pos[axis]) return false;
      pos[axis] = limit;
      return true;
    },

    moved(id) {
      const i = byId.get(id);
      if (i !== undefined) moved(i);
    },
  };
}
