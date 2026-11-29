// 공간 해시: 충돌 쌍 후보를 격자 칸으로 줄인다 (모든 쌍 비교 O(a×b) 대신). 결과 순서는 모든 쌍 비교와 같다 (결정론).
import { core, type SystemTable } from "./ecs.ts";

export interface RowRef {
  t: SystemTable;
  row: number;
}

/** 이 정도보다 쌍이 적으면 격자를 만들지 않고 모두 비교한다 (작은 게임은 그게 더 빠르다) */
const GRID_MIN_PAIRS = 4096;
/** 격자 칸 수는 b 하나당 이만큼까지 (넘으면 칸을 키운다) */
const CELLS_PER_B = 16;

/**
 * a 하나마다, 겹칠 수도 있는 b 들의 인덱스(bs 안, 오름차순)를 넘긴다. 실제 겹침 판정은 부르는 쪽이 한다.
 * bs 순서 그대로(번호 순)라 모든 쌍을 비교할 때와 같은 순서로 이벤트가 난다.
 * dt 를 주면 이번 틱 이동 경로(pos - vel*dt → pos)를 쓸어 판정할 후보까지 덮는다 (overlaps 의 dt 와 같이 쓴다).
 */
export function forEachCandidate(as: RowRef[], bs: RowRef[], visit: (a: RowRef, bIndex: number) => void, dt = 0) {
  if (as.length * bs.length < GRID_MIN_PAIRS) {
    for (const a of as) for (let j = 0; j < bs.length; j++) visit(a, j);
    return;
  }
  let maxB = 8;
  let moveB = 0; // b 가 이번 틱에 가장 멀리 움직인 거리 (축마다)
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity; // b 중심들이 덮는 범위
  for (const b of bs) {
    const c = core(b.t);
    maxB = Math.max(maxB, c.w[b.row], c.h[b.row]);
    minX = Math.min(minX, c.x[b.row]);
    maxX = Math.max(maxX, c.x[b.row]);
    minY = Math.min(minY, c.y[b.row]);
    maxY = Math.max(maxY, c.y[b.row]);
    moveB = Math.max(moveB, Math.abs(c.vx[b.row] * dt), Math.abs(c.vy[b.row] * dt));
    // 위치·크기·이동이 유한하지 않은 b 가 있으면 격자를 쓰지 않는다 (모든 쌍 비교와 결과가 같도록)
    if (!Number.isFinite(c.x[b.row] + c.y[b.row] + c.w[b.row] + c.h[b.row] + moveB)) {
      for (const a of as) for (let j = 0; j < bs.length; j++) visit(a, j);
      return;
    }
  }
  // 격자: b 를 중심이 든 칸에 하나씩 넣는다. b 들이 덮는 칸 범위를 촘촘한 배열 하나로 두고, 칸마다 b 인덱스를 오름차순으로 이어 붙인다
  // (칸 c 의 b 들 = order[start[c] .. start[c+1])). b 는 한 칸에만 있으므로 후보가 겹쳐 나오지 않는다.
  // 칸 크기: b 중 가장 큰 크기에서 시작해, 칸 수가 b 수에 견주어 너무 많으면(넓게 흩어진 b) 두 배씩 키운다 (칸이 커도 후보만 늘 뿐 결과는 같다)
  let cell = maxB;
  let gx0 = 0, gy0 = 0, cols = 0, rows = 0;
  for (;;) {
    gx0 = Math.floor(minX / cell);
    gy0 = Math.floor(minY / cell);
    cols = Math.floor(maxX / cell) - gx0 + 1;
    rows = Math.floor(maxY / cell) - gy0 + 1;
    if (cols * rows <= bs.length * CELLS_PER_B + 1024) break;
    cell *= 2;
  }
  const gx1 = gx0 + cols - 1, gy1 = gy0 + rows - 1;
  const at = new Int32Array(bs.length); // b 가 든 칸
  for (let j = 0; j < bs.length; j++) {
    const b = bs[j], c = core(b.t);
    at[j] = (Math.floor(c.y[b.row] / cell) - gy0) * cols + (Math.floor(c.x[b.row] / cell) - gx0);
  }
  const start = new Int32Array(cols * rows + 1);
  for (let j = 0; j < bs.length; j++) start[at[j] + 1]++;
  for (let k = 0; k < cols * rows; k++) start[k + 1] += start[k];
  const fill = start.slice(0, cols * rows);
  const order = new Int32Array(bs.length);
  for (let j = 0; j < bs.length; j++) order[fill[at[j]]++] = j;
  const found: number[] = [];
  const half = maxB / 2;
  for (const a of as) {
    const c = core(a.t);
    // 원끼리는 w 를 지름으로 보므로 넓은 쪽 크기로 양쪽을 덮는다. 쓸어 볼 때는 a·b 가 이번 틱 움직인 거리만큼 더
    const r = Math.max(c.w[a.row], c.h[a.row]) / 2 + half + Math.max(Math.abs(c.vx[a.row] * dt), Math.abs(c.vy[a.row] * dt)) + moveB;
    const x = c.x[a.row], y = c.y[a.row];
    const x0 = Math.floor((x - r) / cell), x1 = Math.floor((x + r) / cell);
    const y0 = Math.floor((y - r) / cell), y1 = Math.floor((y + r) / cell);
    // 훑을 칸이 b 수보다 많거나(아주 큰 a) 유한하지 않으면 모든 b 를 차례로 (같은 결과, 무한 반복 없음)
    if (!((x1 - x0 + 1) * (y1 - y0 + 1) <= bs.length)) {
      for (let j = 0; j < bs.length; j++) visit(a, j);
      continue;
    }
    found.length = 0;
    const cx0 = Math.max(x0, gx0), cx1 = Math.min(x1, gx1);
    for (let cy = Math.max(y0, gy0), cyEnd = Math.min(y1, gy1); cy <= cyEnd; cy++) {
      const base = (cy - gy0) * cols - gx0;
      // 한 줄에서 이웃한 칸들은 order 에서도 이어져 있다
      if (cx0 <= cx1) for (let k = start[base + cx0], end = start[base + cx1 + 1]; k < end; k++) found.push(order[k]);
    }
    if (found.length > 1) found.sort((p, q) => p - q);
    for (let k = 0; k < found.length; k++) visit(a, found[k]);
  }
}
