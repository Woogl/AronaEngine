// 공간 해시: 충돌 쌍 후보를 격자 칸으로 줄인다 (모든 쌍 비교 O(a×b) 대신). 결과 순서는 모든 쌍 비교와 같다 (결정론).
import { core, type SystemTable } from "./ecs.ts";

export interface RowRef {
  t: SystemTable;
  row: number;
}

/** 이 정도보다 쌍이 적으면 격자를 만들지 않고 모두 비교한다 (작은 게임은 그게 더 빠르다) */
const GRID_MIN_PAIRS = 4096;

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
  // 칸 크기: b 중 가장 큰 크기 (최소 8px). b 는 중심이 든 칸에 하나씩 넣는다
  let maxB = 8;
  let moveB = 0; // b 가 이번 틱에 가장 멀리 움직인 거리 (축마다)
  for (const b of bs) {
    const c = core(b.t);
    maxB = Math.max(maxB, c.w[b.row], c.h[b.row]);
    moveB = Math.max(moveB, Math.abs(c.vx[b.row] * dt), Math.abs(c.vy[b.row] * dt));
    // 위치·크기·이동이 유한하지 않은 b 가 있으면 격자를 쓰지 않는다 (모든 쌍 비교와 결과가 같도록)
    if (!Number.isFinite(c.x[b.row] + c.y[b.row] + c.w[b.row] + c.h[b.row] + moveB)) {
      for (const a of as) for (let j = 0; j < bs.length; j++) visit(a, j);
      return;
    }
  }
  const cell = maxB;
  const key = (cx: number, cy: number) => cx * 1000003 + cy; // 칸 좌표 → 키 (아주 먼 칸끼리 겹쳐도 후보만 늘 뿐 빠지지 않는다)
  const grid = new Map<number, number[]>();
  bs.forEach((b, j) => {
    const c = core(b.t);
    const k = key(Math.floor(c.x[b.row] / cell), Math.floor(c.y[b.row] / cell));
    const list = grid.get(k);
    if (list) list.push(j);
    else grid.set(k, [j]);
  });
  const seen = new Uint32Array(bs.length); // 이번 a 에서 이미 넣은 후보 표시 (도장 번호)
  let stamp = 0;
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
    stamp++;
    found.length = 0;
    for (let cy = y0; cy <= y1; cy++)
      for (let cx = x0; cx <= x1; cx++) {
        const list = grid.get(key(cx, cy));
        if (!list) continue;
        for (const j of list) if (seen[j] !== stamp) (seen[j] = stamp), found.push(j);
      }
    found.sort((p, q) => p - q);
    for (const j of found) visit(a, j);
  }
}
