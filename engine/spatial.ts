// 공간 해시: 충돌 쌍 후보를 격자 칸으로 줄인다 (모든 쌍 비교 O(a×b) 대신). 결과 순서는 모든 쌍 비교와 같다 (결정론).
import { core, type Table } from "./ecs.ts";

export interface RowRef {
  t: Table;
  row: number;
}

/** 이 정도보다 쌍이 적으면 격자를 만들지 않고 모두 비교한다 (작은 게임은 그게 더 빠르다) */
const GRID_MIN_PAIRS = 4096;

/**
 * a 하나마다, 겹칠 수도 있는 b 들의 인덱스(bs 안, 오름차순)를 넘긴다. 실제 겹침 판정은 부르는 쪽이 한다.
 * bs 순서 그대로(번호 순)라 모든 쌍을 비교할 때와 같은 순서로 이벤트가 난다.
 */
export function forEachCandidate(as: RowRef[], bs: RowRef[], visit: (a: RowRef, bIndex: number) => void) {
  if (as.length * bs.length < GRID_MIN_PAIRS) {
    for (const a of as) for (let j = 0; j < bs.length; j++) visit(a, j);
    return;
  }
  // 칸 크기: b 중 가장 큰 크기 (최소 8px). b 는 중심이 든 칸에 하나씩 넣는다
  let maxB = 8;
  for (const b of bs) {
    const c = core(b.t);
    maxB = Math.max(maxB, c.w[b.row], c.h[b.row]);
  }
  const cell = maxB;
  const key = (cx: number, cy: number) => cx * 1000003 + cy; // 정수 칸 좌표 → 키 (충돌 없이 넉넉한 범위)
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
    const x = c.x[a.row], y = c.y[a.row], hw = c.w[a.row] / 2 + half, hh = c.h[a.row] / 2 + half;
    const x0 = Math.floor((x - hw) / cell), x1 = Math.floor((x + hw) / cell);
    const y0 = Math.floor((y - hh) / cell), y1 = Math.floor((y + hh) / cell);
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
