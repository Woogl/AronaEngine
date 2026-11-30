// 막는 엔티티 (moveAndCollide 의 obstacles·pushables): 움직이는 몸을 사각형(collider w·h)으로 막고, 밀리고, 겹친 몸을 빼낸다. 많으면 공간 격자로 가까운 것만 본다.
import { core, type CoreCols } from "./ecs.ts";
import type { RowRef } from "./spatial.ts";
import { overlappingTiles, platformTiles, STAND_EPS, tileAt } from "./tilemap.ts";
import type { GameDef, Vec } from "./types.ts";
import { clamp } from "./math.ts";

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
/** free 가 한 틱에 겹친 막는 엔티티에서 빼내는 횟수의 상한 (빼낸 자리에서 또 겹치면 다시 본다) */
const FREE_TRIES = 4;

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
  /** (free 뒤에) 한 축을 from 에서 pos 까지 옮긴 뒤: 가는 길의 막는 엔티티 면에 pos 를 맞춘다 (밀리는 것은 밀 수 있는 만큼 밀고 따라간다).
   *  막혔으면 가던 쪽 (+ 쪽으로 가다 막히면 1, - 쪽이면 -1), 아니면 0. 옮기기 전에 이미 겹쳐 있던 것은 막지 않는다 (걸어 나올 수 있게) */
  block(axis: Axis, id: number, pos: Vec, half: Vec, from: number): -1 | 0 | 1;
  /** 이 시스템이 방금 옮긴 엔티티가 막는 엔티티이기도 하면 격자의 자리를 고친다 */
  moved(id: number): void;
}

/** rows: 막는 엔티티 (번호 순, ctx.rows), pushable: 그중 밀리는 것, pushAxes: 미는 축 ("x" 면 옆으로만 밀고 위아래로는 밀리지 않는 것처럼 막는다) */
export function obstacleField(def: GameDef, rows: RowRef[], pushable: (row: RowRef) => boolean, pushAxes: "x" | "xy"): ObstacleField {
  const list: Obstacle[] = rows.map((r) => ({ id: r.t.ids[r.row], c: core(r.t), row: r.row, push: pushable(r), box: [0, 0, 0, 0] }));
  const ts = def.tilemap?.tileSize ?? 1;
  const all = list.map((_, i) => i);

  // 격자: 칸 → 그 칸에 걸친 막는 엔티티 번호들 (list 안 순서). 자리를 옮기면 새 칸에 더 넣기만 한다 (옛 칸에 남은 것은 후보만 늘린다: 판정은 늘 지금 자리로 한다)
  let cell = 0;
  let size = 0;
  for (const b of list) size += Math.max(b.c.w[b.row], b.c.h[b.row]);
  if (list.length >= GRID_MIN && Number.isFinite(size)) cell = clamp((size / list.length) * CELL_SIZES, CELL_MIN, CELL_MAX);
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

  /** 밀리는 엔티티 i 를 한 축으로 want 만큼 민다: solid·slope 타일(경사는 오르지 못한다), 아래로 밀 때의 platform 타일, 월드 좌우 끝, 다른 막는 엔티티(밀리는 것도, 미는 몸 by 는 빼고)에 막힌 데까지.
   *  실제로 간 거리. dry 면 옮기지 않고 갈 수 있는 거리만 잰다 */
  const push = (i: number, axis: Axis, want: number, by: number, dry: boolean): number => {
    const b = list[i];
    const pos = { x: b.c.x[b.row], y: b.c.y[b.row] };
    const half = { x: b.c.w[b.row] / 2, y: b.c.h[b.row] / 2 };
    const start = pos[axis], goal = start + want;
    const forward = want > 0;
    const stop = (f: number) => void (pos[axis] = forward ? Math.min(pos[axis], f) : Math.max(pos[axis], f));
    pos[axis] = goal;
    if (def.tilemap) {
      for (const [tx, ty] of overlappingTiles(def, pos, { x: half.x * 2, y: half.y * 2 })) {
        const tile = tileAt(def, tx, ty);
        if (!tile.solid && !tile.slope) continue;
        const k = axis === "x" ? tx : ty;
        stop(forward ? k * ts - half[axis] : (k + 1) * ts + half[axis]);
      }
      if (axis === "y" && forward) for (const q of platformTiles(def, pos.x - half.x, pos.x + half.x, start + half.y - TOUCH_EPS, goal + half.y)) stop(q.top - half.y);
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
    if (!dry) {
      if (axis === "x") b.c.x[b.row] = pos.x;
      else b.c.y[b.row] = pos.y;
      moved(i);
    }
    return pos[axis] === goal ? want : pos[axis] - start; // 다 갔으면 받은 값 그대로 (미는 몸이 반올림 오차로 멈추지 않게)
  };

  /** 가장 빠른 막는 엔티티의 속력 (px/s): 0 이면 실어 갈 것이 없다 */
  let fastest = 0;
  for (const b of list) fastest = Math.max(fastest, Math.abs(b.c.vx[b.row]), Math.abs(b.c.vy[b.row]));
  /** 지금 옮기는 몸 둘레의 막는 엔티티와 그것을 찾은 범위 (free 가 정하고, block 이 그 밖으로 나가면 넓힌다) */
  let around = all;
  let seenBox: [number, number, number, number] = [0, 0, 0, 0];
  const look = (x0: number, y0: number, x1: number, y1: number) => {
    seenBox = [x0, y0, x1, y1];
    around = near(x0, y0, x1, y1);
  };

  return {
    free(id, pos, half, reach) {
      // 겹친 것 가운데 번호가 가장 앞서고 뺄 수 있는 것 하나에서 빼낸 뒤, 새 자리 둘레를 다시 찾아 되풀이한다 (격자가 있든 없든 같은 순서)
      for (let tries = 0; ; tries++) {
        look(pos.x - half.x - reach, pos.y - half.y - reach, pos.x + half.x + reach, pos.y + half.y + reach);
        if (tries >= FREE_TRIES) return;
        let freed = false;
        for (const i of around) {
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
            freed = true;
            break;
          }
          if (freed) break;
        }
        if (!freed) return;
      }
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
      if (pos[axis] === from) return 0;
      const forward = pos[axis] > from;
      // 쓸고 간 길이 찾아 둔 범위를 벗어났으면 (타일이 묻힌 몸을 멀리 밀어냈을 때) 그만큼 넓혀 다시 찾는다
      const lo = Math.min(from, pos[axis]) - half[axis], hi = Math.max(from, pos[axis]) + half[axis];
      const [x0, y0, x1, y1] = axis === "x" ? [lo, pos.y - half.y, hi, pos.y + half.y] : [pos.x - half.x, lo, pos.x + half.x, hi];
      if (!(x0 >= seenBox[0] && y0 >= seenBox[1] && x1 <= seenBox[2] && y1 <= seenBox[3])) look(Math.min(x0, seenBox[0]), Math.min(y0, seenBox[1]), Math.max(x1, seenBox[2]), Math.max(y1, seenBox[3]));
      const reached = (f: number, limit: number) => (forward ? limit > f : limit < f);
      // 1) 밀리지 않는 것이 막는 자리까지 줄이고  2) 밀리는 것마다 거기까지 갈 수 있는지 재어 더 줄인 뒤  3) 그 자리까지만 민다 (하나가 막히면 나머지도 그만큼만)
      let limit = pos[axis];
      const pushes: number[] = [];
      for (const i of around) {
        const b = list[i];
        if (b.id === id) continue;
        const f = face(b, axis, pos, half, from);
        if (f === undefined || !reached(f, limit)) continue;
        if (b.push && (axis === "x" || pushAxes === "xy")) pushes.push(i);
        else limit = f;
      }
      for (const dry of [true, false])
        for (const i of pushes) {
          const f = face(list[i], axis, pos, half, from);
          if (f === undefined || !reached(f, limit)) continue;
          const want = limit - f;
          const got = push(i, axis, want, id, dry);
          if (got !== want) limit = f + got;
        }
      if (limit === pos[axis]) return 0;
      pos[axis] = limit;
      return forward ? 1 : -1;
    },

    moved(id) {
      const i = byId.get(id);
      if (i !== undefined) moved(i);
    },
  };
}
