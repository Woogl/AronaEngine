// 흐름장 (ctx.flow): 한 목표로 가는 수천 엔티티가 함께 쓰는 길. 내비메시(nav.ts)의 칸마다 목표까지 거리를 한 번 구해 두고, 엔티티는 제 자리 칸에서 거리가 줄어드는 쪽을 읽는다. 목표가 곧장 보이는 칸에서는 목표를 똑바로 향한다. 정의와 목표에서만 나와 State 밖에 둔다 (결정론).
import { lineClear, type NavMesh } from "./nav.ts";
import type { Vec } from "./types.ts";

/** 한 목표의 흐름장 */
interface Flow {
  /** 목표가 든 칸 */
  cell: number;
  /** 칸 → 목표까지 거리 (가로·세로 한 칸 5, 대각선 7. 닿지 못하면 -1) */
  cost: Int32Array;
  /** 칸 → 그 칸 가운데에서 목표가 곧장 보이는가 (0 = 아직 안 봄, 1 = 보임, 2 = 가림). 물을 때 채운다 */
  sight: Uint8Array;
}

/** 메시마다 기억해 두는 흐름장 수 (넘으면 가장 오래 안 쓴 것을 버린다. 버려도 다시 만들면 같은 값이다) */
const FLOW_KEEP = 64;
const STRAIGHT = 5, DIAGONAL = 7;
/** 이웃 여덟 칸 (dc, dr, 거리): 가로·세로 먼저 */
const AROUND: readonly (readonly [number, number, number])[] = [[1, 0, STRAIGHT], [-1, 0, STRAIGHT], [0, 1, STRAIGHT], [0, -1, STRAIGHT], [1, 1, DIAGONAL], [-1, 1, DIAGONAL], [1, -1, DIAGONAL], [-1, -1, DIAGONAL]];

const flows = new WeakMap<NavMesh, Map<number, Flow>>();
let last: { m: NavMesh; f: Flow } | undefined;

const walkable = (m: NavMesh, c: number, r: number) => c >= 0 && r >= 0 && c < m.cols && r < m.rows && m.poly[r * m.cols + c] >= 0;

/** 점에 가장 가까운 걸을 수 있는 칸 (그 점이 든 칸이 걸을 수 있으면 그 칸). 가까운 고리부터 넓혀 가며 찾고, 같은 거리면 줄(y)·칸(x) 이 작은 쪽. 없으면 -1 */
function nearestCell(m: NavMesh, x: number, y: number): number {
  const c0 = Math.min(m.cols - 1, Math.max(0, Math.floor(x / m.cell))), r0 = Math.min(m.rows - 1, Math.max(0, Math.floor(y / m.cell)));
  if (walkable(m, c0, r0)) return r0 * m.cols + c0;
  let best = -1, bestD = Infinity;
  for (let ring = 1; ring < m.cols + m.rows; ring++) {
    if (best >= 0 && (ring - 1) * m.cell > bestD) break; // 더 먼 고리에는 더 가까운 칸이 없다
    for (let r = r0 - ring; r <= r0 + ring; r++)
      for (let c = c0 - ring; c <= c0 + ring; c += r === r0 - ring || r === r0 + ring ? 1 : 2 * ring) {
        if (!walkable(m, c, r)) continue;
        const dx = (c + 0.5) * m.cell - x, dy = (r + 0.5) * m.cell - y, d = Math.sqrt(dx * dx + dy * dy);
        if (d < bestD) [bestD, best] = [d, r * m.cols + c];
      }
  }
  return best;
}

function build(m: NavMesh, start: number): Flow {
  const { cols, rows } = m, n = cols * rows;
  const cost = new Int32Array(n).fill(-1);
  // 다익스트라: 열린 목록은 (거리 × 칸 수 + 칸 번호) 하나의 수로 된 이진 힙 (같은 거리면 번호가 작은 칸 먼저)
  const heap: number[] = [start];
  cost[start] = 0;
  while (heap.length) {
    const top = heap[0], last = heap.pop();
    if (last !== undefined && heap.length) {
      heap[0] = last;
      for (let i = 0; ; ) {
        const l = 2 * i + 1, r = l + 1;
        let min = i;
        if (l < heap.length && heap[l] < heap[min]) min = l;
        if (r < heap.length && heap[r] < heap[min]) min = r;
        if (min === i) break;
        [heap[i], heap[min]] = [heap[min], heap[i]];
        i = min;
      }
    }
    const at = top % n, d = (top - at) / n;
    if (d > cost[at]) continue;
    const c = at % cols, r = (at - c) / cols;
    for (const [dc, dr, w] of AROUND) {
      const cc = c + dc, rr = r + dr;
      if (!walkable(m, cc, rr)) continue;
      if (dc !== 0 && dr !== 0 && !(walkable(m, cc, r) && walkable(m, c, rr))) continue; // 대각선은 두 옆 칸이 다 열려 있어야 (모서리를 스치지 않게)
      const to2 = rr * cols + cc, nd = d + w;
      if (cost[to2] >= 0 && cost[to2] <= nd) continue;
      cost[to2] = nd;
      let i = heap.push(nd * n + to2) - 1;
      while (i > 0) {
        const up = (i - 1) >> 1;
        if (heap[i] >= heap[up]) break;
        [heap[i], heap[up]] = [heap[up], heap[i]];
        i = up;
      }
    }
  }
  return { cell: start, cost, sight: new Uint8Array(n) };
}

function flowOf(m: NavMesh, to: Vec): Flow | undefined {
  const start = nearestCell(m, to.x, to.y);
  if (start < 0) return undefined;
  if (last && last.m === m && last.f.cell === start) return last.f; // 한 무리가 같은 목표를 잇달아 묻는 흔한 경우
  let kept = flows.get(m);
  if (!kept) flows.set(m, (kept = new Map()));
  // 같은 칸 안의 다른 점을 가리키면 거리는 같고 도착점만 다르다
  let f = kept.get(start);
  if (f) kept.delete(start);
  else f = build(m, start);
  kept.set(start, f); // 방금 쓴 것을 맨 뒤로
  if (kept.size > FLOW_KEEP) for (const k of kept.keys()) {
    kept.delete(k);
    break;
  }
  last = { m, f };
  return f;
}

/**
 * from 에 선 엔티티가 to 로 가려면 지금 향할 쪽 (길이 1. 도착했거나 길이 없으면 0, 0).
 * 같은 to 를 묻는 엔티티가 아무리 많아도 목표마다 한 번만 계산한다 (to 가 든 칸이 같으면 같은 흐름장).
 * 못 걷는 자리의 to 는 가장 가까운 걸을 수 있는 칸으로, 못 걷는 자리의 from 은 가장 가까운 걸을 수 있는 칸 쪽으로 이끈다
 */
export function flowDir(m: NavMesh, from: Vec, to: Vec): Vec {
  const f = flowOf(m, to);
  if (!f || !(Number.isFinite(from.x) && Number.isFinite(from.y))) return { x: 0, y: 0 };
  const { cols, cell } = m;
  // 도착점: to 를 목표 칸 안으로 옮긴 자리 (못 걷는 자리를 가리켰을 때)
  const gc = f.cell % cols, gr = (f.cell - gc) / cols;
  const edge = cell - cell / 1024; // 칸의 오른쪽·아래 변은 옆 칸이라 아주 조금 안쪽까지
  const gx = Math.min(gc * cell + edge, Math.max(gc * cell, to.x)), gy = Math.min(gr * cell + edge, Math.max(gr * cell, to.y));
  const c = Math.floor(from.x / cell), r = Math.floor(from.y / cell);
  const unit = (dx: number, dy: number): Vec => {
    const d = Math.sqrt(dx * dx + dy * dy);
    return d > 0 ? { x: dx / d, y: dy / d } : { x: 0, y: 0 };
  };
  if (!walkable(m, c, r)) {
    const near = nearestCell(m, from.x, from.y);
    if (near < 0) return { x: 0, y: 0 };
    const nc = near % cols, nr = (near - nc) / cols;
    return unit((nc + 0.5) * cell - from.x, (nr + 0.5) * cell - from.y);
  }
  const at = r * cols + c;
  if (f.cost[at] < 0) return { x: 0, y: 0 };
  // 목표 칸이 곧장 보이는 칸: 도착점으로 똑바로 간다. 두 칸의 같은 쪽 모서리끼리 이은 네 선이 모두 트여 있으면 칸 안 어느 점에서 목표 칸 안 어느 점으로 가도 걸을 수 있는 칸만 지난다
  if (f.sight[at] === 0) {
    const e = cell / 1024, lo = e, hi = cell - e;
    const open = at === f.cell || [[lo, lo], [hi, lo], [lo, hi], [hi, hi]].every(([ox, oy]) => lineClear(m, { x: c * cell + ox, y: r * cell + oy }, { x: gc * cell + ox, y: gr * cell + oy }));
    f.sight[at] = open ? 1 : 2;
  }
  if (f.sight[at] === 1) return unit(gx - from.x, gy - from.y);
  // 가려진 칸: 거리가 가장 많이 줄어드는 이웃 칸 쪽 (같으면 AROUND 의 앞쪽)
  let best = f.cost[at], bx = 0, by = 0;
  for (const [dc, dr] of AROUND) {
    const cc = c + dc, rr = r + dr;
    if (!walkable(m, cc, rr)) continue;
    if (dc !== 0 && dr !== 0 && !(walkable(m, cc, r) && walkable(m, c, rr))) continue;
    const v = f.cost[rr * cols + cc];
    if (v >= 0 && v < best) [best, bx, by] = [v, dc, dr];
  }
  // 그 이웃 칸의 가운데를 향한다 (칸 안 어디에 있든 벽 모서리를 돌아 나가게)
  return bx === 0 && by === 0 ? { x: 0, y: 0 } : unit((c + bx + 0.5) * cell - from.x, (r + by + 0.5) * cell - from.y);
}

/** 그 자리가 걸을 수 있는 칸인가 (내비메시의 칸 단위) */
export function canWalk(m: NavMesh, x: number, y: number): boolean {
  return walkable(m, Math.floor(x / m.cell), Math.floor(y / m.cell));
}

/** 그 자리에서 가장 가까운 걸을 수 있는 칸 안의 점 (이미 걸을 수 있는 칸이면 그대로). 걸을 수 있는 칸이 없으면 그대로 */
export function walkPoint(m: NavMesh, x: number, y: number): Vec {
  if (canWalk(m, x, y) || !(Number.isFinite(x) && Number.isFinite(y))) return { x, y };
  const near = nearestCell(m, x, y);
  if (near < 0) return { x, y };
  const c = near % m.cols, r = (near - c) / m.cols, inset = m.cell / 1024; // 칸의 오른쪽·아래 변은 옆 칸이라 아주 조금 안쪽으로
  return { x: Math.min((c + 1) * m.cell - inset, Math.max(c * m.cell, x)), y: Math.min((r + 1) * m.cell - inset, Math.max(r * m.cell, y)) };
}
