// 공간 질의: 충돌 쌍 후보를 격자 칸으로 줄이는 공간 해시 (결과 순서는 모든 쌍 비교와 같다, 결정론), 한 점 둘레의 엔티티 찾기 (nearGrid·forEachNear), 3D 광선이 처음 닿는 몸 찾기 (rayHit), 화면의 점을 지나는 눈의 광선 (screenRay).
import { orbitView, viewAxes, viewSize } from "./camera.ts";
import { core, numCol, type SystemTable } from "./ecs.ts";
import type { GameDef, State, Vec } from "./types.ts";

export interface RowRef {
  t: SystemTable;
  row: number;
}

/** 이 정도보다 쌍이 적으면 격자를 만들지 않고 모두 비교한다 (작은 게임은 그게 더 빠르다) */
const GRID_MIN_PAIRS = 4096;
/** 격자 칸 수는 b 하나당 이만큼까지 (넘으면 칸을 키운다) */
const CELLS_PER_B = 16;
/** b 가 적어도 격자 칸은 이만큼까지 */
const CELLS_BASE = 1024;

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
  // 격자는 a 들이 살피는 범위와 b 들이 있는 범위가 겹치는 곳만 덮는다: 멀리 떨어진 엔티티 몇 개가 격자를 넓히지 않게.
  // 그 밖의 b 는 어떤 유한한 a 도 닿지 않으므로 격자에 넣지 않는다
  const half = maxB / 2;
  const reach = (c: ReturnType<typeof core>, row: number) => Math.max(c.w[row], c.h[row]) / 2 + half + Math.max(Math.abs(c.vx[row] * dt), Math.abs(c.vy[row] * dt)) + moveB;
  let loX = Infinity, loY = Infinity, hiX = -Infinity, hiY = -Infinity; // a 들이 살피는 범위 (유한한 a 만)
  for (const a of as) {
    const c = core(a.t), r = reach(c, a.row), x = c.x[a.row], y = c.y[a.row];
    if (!(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(r))) continue; // 하나씩 본다: 더하면 유한한 값끼리도 넘친다
    loX = Math.min(loX, x - r);
    hiX = Math.max(hiX, x + r);
    loY = Math.min(loY, y - r);
    hiY = Math.max(hiY, y + r);
  }
  loX = Math.max(loX, minX);
  hiX = Math.min(hiX, maxX);
  loY = Math.max(loY, minY);
  hiY = Math.min(hiY, maxY);
  // 겹치는 곳이 없으면 어떤 유한한 a 도 b 에 닿지 않는다 (유한하지 않은 a 는 아래에서 모든 b 를 본다)
  const apart = !(loX <= hiX && loY <= hiY);
  // 칸 크기: b 중 가장 큰 크기에서 시작해, 칸 수가 b 수에 견주어 너무 많으면 두 배씩 키운다 (칸이 커도 후보만 늘 뿐 결과는 같다)
  let cell = maxB;
  let gx0 = 0, gy0 = 0, cols = 1, rows = 1;
  while (!apart) {
    gx0 = Math.floor(loX / cell);
    gy0 = Math.floor(loY / cell);
    cols = Math.floor(hiX / cell) - gx0 + 1;
    rows = Math.floor(hiY / cell) - gy0 + 1;
    if (cols * rows <= bs.length * CELLS_PER_B + CELLS_BASE) break;
    cell *= 2;
  }
  const gx1 = gx0 + cols - 1, gy1 = gy0 + rows - 1;
  const at = new Int32Array(bs.length); // b 가 든 칸 (격자 밖이면 -1)
  for (let j = 0; j < bs.length; j++) {
    const b = bs[j], c = core(b.t);
    const cx = Math.floor(c.x[b.row] / cell), cy = Math.floor(c.y[b.row] / cell);
    at[j] = apart || cx < gx0 || cx > gx1 || cy < gy0 || cy > gy1 ? -1 : (cy - gy0) * cols + (cx - gx0);
  }
  const start = new Int32Array(cols * rows + 1);
  for (let j = 0; j < bs.length; j++) if (at[j] >= 0) start[at[j] + 1]++;
  for (let k = 0; k < cols * rows; k++) start[k + 1] += start[k];
  const fill = start.slice(0, cols * rows);
  const order = new Int32Array(bs.length);
  for (let j = 0; j < bs.length; j++) if (at[j] >= 0) order[fill[at[j]]++] = j;
  const found: number[] = [];
  for (const a of as) {
    const c = core(a.t);
    // 원끼리는 w 를 지름으로 보므로 넓은 쪽 크기로 양쪽을 덮는다. 쓸어 볼 때는 a·b 가 이번 틱 움직인 거리만큼 더
    const r = reach(c, a.row);
    const x = c.x[a.row], y = c.y[a.row];
    const x0 = Math.floor((x - r) / cell), x1 = Math.floor((x + r) / cell);
    const y0 = Math.floor((y - r) / cell), y1 = Math.floor((y + r) / cell);
    // 훑을 칸이 b 수보다 많거나(아주 큰 a) 유한하지 않으면 모든 b 를 차례로 (같은 결과, 무한 반복 없음)
    if (!((x1 - x0 + 1) * (y1 - y0 + 1) <= bs.length)) {
      for (let j = 0; j < bs.length; j++) visit(a, j);
      continue;
    }
    if (apart) continue;
    found.length = 0;
    const cx0 = Math.max(x0, gx0), cx1 = Math.min(x1, gx1);
    if (cx0 <= cx1)
      for (let cy = Math.max(y0, gy0), cyEnd = Math.min(y1, gy1); cy <= cyEnd; cy++) {
        const base = (cy - gy0) * cols - gx0;
        // 한 줄에서 이웃한 칸들은 order 에서도 이어져 있다
        for (let k = start[base + cx0], end = start[base + cx1 + 1]; k < end; k++) found.push(order[k]);
      }
    if (found.length > 1) found.sort((p, q) => p - q);
    for (let k = 0; k < found.length; k++) visit(a, found[k]);
  }
}

/** 한 점 둘레의 엔티티를 찾는 격자 (nearGrid 가 만든다). 만든 뒤 엔티티가 움직여도 만들 때의 자리로 찾는다 */
export interface NearGrid {
  cell: number;
  /** 격자 왼쪽 위 칸 번호와 칸 수 */
  cx0: number;
  cy0: number;
  cols: number;
  rows: number;
  /** 칸 k 의 엔티티 = order[start[k] .. start[k+1]) (넣은 순서) */
  start: Int32Array;
  order: Int32Array;
  /** 넣은 순서대로: 테이블, 행, 만들 때의 자리 */
  tables: SystemTable[];
  rowOf: Int32Array;
  xs: Float64Array;
  ys: Float64Array;
}

/**
 * 테이블들의 엔티티를 한 칸이 cell px 인 격자에 넣는다: 수천 엔티티가 저마다 둘레를 살필 때 (가까운 적 찾기·무리 지어 움직이기) 한 틱에 한 번 만들고 forEachNear 로 묻는다.
 * cell 은 흔히 묻는 반지름쯤. 자리가 유한하지 않은 엔티티는 넣지 않는다. 칸 수가 엔티티 수에 견주어 너무 많으면 칸을 키운다 (결과는 같다)
 */
export function nearGrid(tables: readonly SystemTable[], cell: number): NearGrid {
  let n = 0;
  for (const t of tables) n += t.ids.length;
  const ts: SystemTable[] = [], rowOf = new Int32Array(n), xs = new Float64Array(n), ys = new Float64Array(n);
  let k = 0, minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const t of tables) {
    const c = core(t);
    for (let r = 0; r < t.ids.length; r++) {
      const x = c.x[r], y = c.y[r];
      if (!(Number.isFinite(x) && Number.isFinite(y))) continue;
      ts.push(t);
      [rowOf[k], xs[k], ys[k]] = [r, x, y];
      k++;
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
    }
  }
  let size = cell > 0 && Number.isFinite(cell) ? cell : 1;
  let cx0 = 0, cy0 = 0, cols = 0, rows = 0;
  while (k > 0) {
    cx0 = Math.floor(minX / size);
    cy0 = Math.floor(minY / size);
    cols = Math.floor(maxX / size) - cx0 + 1;
    rows = Math.floor(maxY / size) - cy0 + 1;
    if (cols * rows <= k * CELLS_PER_B + CELLS_BASE) break;
    size *= 2;
  }
  const at = new Int32Array(k), start = new Int32Array(cols * rows + 1);
  for (let i = 0; i < k; i++) start[(at[i] = (Math.floor(ys[i] / size) - cy0) * cols + (Math.floor(xs[i] / size) - cx0)) + 1]++;
  for (let c = 0; c < cols * rows; c++) start[c + 1] += start[c];
  const fill = start.slice(0, cols * rows), order = new Int32Array(k);
  for (let i = 0; i < k; i++) order[fill[at[i]]++] = i;
  return { cell: size, cx0, cy0, cols, rows, start, order, tables: ts, rowOf, xs: xs.subarray(0, k), ys: ys.subarray(0, k) };
}

/**
 * (x, y) 에서 거리 r 안(같아도 든다)에 있는 엔티티마다 visit(테이블, 행, 거리의 제곱, 격자에 넣은 순번). 차례는 칸의 줄(y)·칸(x) 순, 칸 안은 넣은 순서라 늘 같다 (결정론).
 * 자기 자신도 나오니 부르는 쪽이 거른다. visit 이 true 를 돌려주면 거기서 그만둔다
 */
export function forEachNear(g: NearGrid, x: number, y: number, r: number, visit: (t: SystemTable, row: number, d2: number, index: number) => boolean | void) {
  if (!g.cols || !(r >= 0)) return;
  const x0 = Math.max(Math.floor((x - r) / g.cell), g.cx0), x1 = Math.min(Math.floor((x + r) / g.cell), g.cx0 + g.cols - 1);
  const y0 = Math.max(Math.floor((y - r) / g.cell), g.cy0), y1 = Math.min(Math.floor((y + r) / g.cell), g.cy0 + g.rows - 1);
  const r2 = r * r;
  for (let cy = y0; cy <= y1; cy++) {
    const base = (cy - g.cy0) * g.cols - g.cx0;
    for (let k = g.start[base + x0], end = x0 <= x1 ? g.start[base + x1 + 1] : 0; k < end; k++) {
      const i = g.order[k], dx = g.xs[i] - x, dy = g.ys[i] - y, d2 = dx * dx + dy * dy;
      if (d2 <= r2 && visit(g.tables[i], g.rowOf[i], d2, i)) return;
    }
  }
}

/** 3D 점·방향 (x·y 는 바닥 평면, z 는 위) */
export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** rayHit 가 찾은 것: 닿은 행, 거리, 닿은 점 */
export interface RayHit extends RowRef {
  id: number;
  dist: number;
  at: Vec3;
}

/**
 * 광선 집기: from 에서 dir 쪽(길이는 상관없다)으로 range 안에서 처음 닿는 행 (없으면 undefined).
 * 몸은 collider 바닥 사각형(pos 가운데, w·h) × 높이 height.z ~ z + tall (height 가 없으면 z 0 의 납작한 면) 상자다.
 * 거리가 range 와 같아도 닿는다. 시작점이 몸 안이면 거리 0. 거리가 같으면 rows 앞쪽. 고를 몸은 부르는 쪽이 거른다 (ctx.rows(...).filter(...)): 1인칭으로 보는 물건 고르기·히트스캔·시야 가림
 */
export function rayHit(from: Vec3, dir: Vec3, range: number, rows: readonly RowRef[]): RayHit | undefined {
  const len = Math.sqrt(dir.x * dir.x + dir.y * dir.y + dir.z * dir.z);
  if (!(len > 0 && Number.isFinite(len))) return undefined;
  const d = [dir.x / len, dir.y / len, dir.z / len], o = [from.x, from.y, from.z];
  let best: RayHit | undefined;
  for (const ref of rows) {
    const c = core(ref.t), r = ref.row, z = numCol(ref.t, "height.z")?.[r] ?? 0;
    const lo3 = [c.x[r] - c.w[r] / 2, c.y[r] - c.h[r] / 2, z], hi3 = [c.x[r] + c.w[r] / 2, c.y[r] + c.h[r] / 2, z + (numCol(ref.t, "height.tall")?.[r] ?? 0)];
    let lo = 0, hi = best ? best.dist : range;
    for (let k = 0; k < 3 && lo <= hi; k++) {
      if (d[k] === 0) {
        if (!(o[k] >= lo3[k] && o[k] <= hi3[k])) lo = Infinity;
        continue;
      }
      const t0 = (lo3[k] - o[k]) / d[k], t1 = (hi3[k] - o[k]) / d[k];
      lo = Math.max(lo, Math.min(t0, t1));
      hi = Math.min(hi, Math.max(t0, t1));
    }
    if (!(lo <= hi) || (best && lo >= best.dist)) continue; // NaN(자리·크기가 숫자가 아닌 몸)은 닿지 않은 것으로
    best = { t: ref.t, row: r, id: ref.t.ids[r], dist: lo, at: { x: o[0] + d[0] * lo, y: o[1] + d[1] * lo, z: o[2] + d[2] * lo } };
  }
  return best;
}

/**
 * 화면의 점 p (view px: 3D 씬의 ctx.pointer) 를 지나는 눈의 광선: 눈 자리 from 과 보는 쪽 dir (길이 1). orbit 카메라가 없는 씬이면 undefined.
 * 마우스로 가리킨 물건은 rayHit(from, dir, 거리, 행들), 바닥(z 0)의 자리는 dir.z < 0 일 때 from + dir × (−from.z / dir.z). 화면과 같은 눈(지난 틱 끝 카메라)이다.
 * def 는 씬이 적용된 정의 (시스템의 ctx.def), game 은 ctx.game. view.expand 로 넓힌 화면의 둘레는 view 밖이라 고를 수 없다
 */
export function screenRay(def: GameDef, game: Pick<State, "camera" | "vars">, p: Vec): { from: Vec3; dir: Vec3 } | undefined {
  const view = orbitView(def, game.camera, game.vars);
  if (!view) return undefined;
  const { width, height } = viewSize(def), { right, up, forward, t } = viewAxes(view);
  const half = height / 2, rx = (p.x - width / 2) / (t * half), uy = (half - p.y) / (t * half); // projectPoint 의 거꾸로: 깊이 1 에서 화면 오른쪽·위로 간 거리
  const d = [forward[0] + right[0] * rx + up[0] * uy, forward[1] + right[1] * rx + up[1] * uy, forward[2] + right[2] * rx + up[2] * uy];
  const n = Math.sqrt(d[0] * d[0] + d[1] * d[1] + d[2] * d[2]);
  return { from: { x: view.eye[0], y: view.eye[1], z: view.eye[2] }, dir: { x: d[0] / n, y: d[1] / n, z: d[2] / n } };
}
