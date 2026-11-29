// 길 찾기 (내비메시): game.json nav 로 걸을 수 있는 곳(지형 기울기·땅 없는 칸·타일맵 solid 칸·처음 배치의 상자)을 사각형 메시로 만들고, A* 와 깔때기(funnel)로 꺾이는 점만 남긴 길을 낸다 (ctx.path). 사칙연산·sqrt 만 써서 결정론이고, 메시는 정의에서만 나와 State 밖에 둔다.
import { DEFAULT_COLLIDER, resolvePrefab } from "./prefabs.ts";
import { floorHeight } from "./terrain.ts";
import { tileAt, tileSpawns } from "./tilemap.ts";
import type { GameDef, Vec } from "./types.ts";

/** 이웃 사각형으로 넘어가는 문: 맞닿은 변의 한 구간 (a → b 는 좌표가 커지는 쪽) */
interface Link {
  to: number;
  ax: number;
  ay: number;
  bx: number;
  by: number;
}

/** 걸을 수 있는 사각형 하나 (월드 px) */
export interface NavRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  links: Link[];
}

export interface NavMesh {
  cell: number;
  cols: number;
  rows: number;
  /** 칸 → 사각형 번호 (-1 = 못 걷는 칸). 줄(y) 먼저 */
  poly: Int32Array;
  rects: NavRect[];
  /** 길 찾기 한 번이 쓰는 작업 칸 (사각형마다: 물음 번호, 닫힘, 거리, 들어선 점, 온 사각형, 온 문). 물음마다 새로 만들지 않아 큰 지도에서도 가까운 길은 빠르다. 답에는 영향이 없다 */
  work: { stamp: number; seen: Int32Array; done: Int32Array; cost: Float64Array; ex: Float64Array; ey: Float64Array; via: Int32Array; door: Int32Array };
}

/** 격자 칸 수 상한 (넘으면 검증 오류: cell 을 키운다) */
export const NAV_MAX_CELLS = 4_000_000;
/** 기울기 비교의 여유 (move3d 의 STAND_EPS 와 같은 크기) */
const EPS = 1e-6;

const meshes = new WeakMap<GameDef, NavMesh>();

/** 그 정의(씬이 적용된 것)의 내비메시. 정의마다 한 번 만든다 */
export function navMesh(def: GameDef): NavMesh {
  let m = meshes.get(def);
  if (!m) meshes.set(def, (m = buildMesh(def)));
  return m;
}

function buildMesh(def: GameDef): NavMesh {
  const nav = def.nav;
  if (!nav) throw new Error("ctx.path: game.json 에 nav 가 없다 (길 찾기를 쓰는 게임·씬에 nav 를 적는다)");
  const cell = nav.cell, radius = nav.radius ?? 0, climb = nav.climb ?? 1, step = nav.step ?? 0;
  const { width, height } = def.world;
  const cols = Math.ceil(width / cell), rows = Math.ceil(height / cell);
  // 1) 칸마다: 네 모서리(땅 가장자리에 딱 붙은 칸도 되게 아주 조금 안쪽)에 땅이 있고, 변을 따라 기울기가 climb 이하인가
  const raw = new Uint8Array(cols * rows);
  const inset = cell / 1024;
  // 타일맵 solid 칸: 걸친 길 찾기 칸은 못 걷는다 (탑다운 벽)
  const ts = def.tilemap?.tileSize ?? 0;
  const walled = (x0: number, y0: number, x1: number, y1: number) => {
    if (!ts) return false;
    for (let ty = Math.floor(y0 / ts); ty <= Math.floor(y1 / ts); ty++) for (let tx = Math.floor(x0 / ts); tx <= Math.floor(x1 / ts); tx++) if (tileAt(def, tx, ty).solid) return true;
    return false;
  };
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const x0 = c * cell + inset, x1 = Math.min((c + 1) * cell, width) - inset, y0 = r * cell + inset, y1 = Math.min((r + 1) * cell, height) - inset;
      const a = floorHeight(def, x0, y0), b = floorHeight(def, x1, y0), d = floorHeight(def, x0, y1), e = floorHeight(def, x1, y1);
      if (a === undefined || b === undefined || d === undefined || e === undefined) continue;
      if (walled(x0, y0, x1, y1)) continue;
      const steep = Math.max(Math.abs(b - a), Math.abs(e - d), Math.abs(d - a), Math.abs(e - b));
      if (steep <= cell * climb + EPS) raw[r * cols + c] = 1;
    }
  // 2) 몸 반지름만큼 물러선다: 못 걷는 칸·월드 밖에서 radius(칸 단위로 올림) 안의 칸은 뺀다
  const k = Math.ceil(radius / cell);
  const walk = new Uint8Array(cols * rows);
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      let ok = 1;
      for (let dr = -k; ok && dr <= k; dr++)
        for (let dc = -k; ok && dc <= k; dc++) {
          const rr = r + dr, cc = c + dc;
          if (rr < 0 || cc < 0 || rr >= rows || cc >= cols || !raw[rr * cols + cc]) ok = 0;
        }
      walk[r * cols + c] = ok;
    }
  // 3) 처음 배치의 상자: collider 를 radius 만큼 넓힌 사각형에 걸친 칸을 뺀다 (step 이하 높이는 걸어 오르니 그대로)
  const blocks = nav.blocks ?? [];
  for (const init of blocks.length ? [...def.initial, ...tileSpawns(def)] : []) {
    const pf = resolvePrefab(def, init.prefab);
    if (!pf || !blocks.some((b) => pf.components && Object.hasOwn(pf.components, b))) continue;
    const tall = Number(pf.components?.height?.tall ?? Infinity);
    if (tall <= step) continue;
    const x = init.pos?.x ?? pf.pos?.x ?? 0, y = init.pos?.y ?? pf.pos?.y ?? 0;
    const hw = (pf.collider?.w ?? DEFAULT_COLLIDER.w) / 2 + radius, hh = (pf.collider?.h ?? DEFAULT_COLLIDER.h) / 2 + radius;
    const c0 = Math.max(0, Math.floor((x - hw) / cell)), c1 = Math.min(cols - 1, Math.ceil((x + hw) / cell) - 1);
    const r0 = Math.max(0, Math.floor((y - hh) / cell)), r1 = Math.min(rows - 1, Math.ceil((y + hh) / cell) - 1);
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) walk[r * cols + c] = 0;
  }
  // 모서리만 맞닿은 칸(대각선 둘만 열린 2x2)은 아래쪽 칸을 뺀다: 폭이 0 인 틈이라 지나갈 수 없는데, 그 꼭짓점에 선 점이 건너편 칸으로 읽히지 않게
  for (let again = true; again; ) {
    again = false;
    for (let r = 0; r + 1 < rows; r++)
      for (let c = 0; c + 1 < cols; c++) {
        const a = walk[r * cols + c], b = walk[r * cols + c + 1], d = walk[(r + 1) * cols + c], e = walk[(r + 1) * cols + c + 1];
        if (a && e && !b && !d) (walk[(r + 1) * cols + c + 1] = 0), (again = true);
        else if (b && d && !a && !e) (walk[(r + 1) * cols + c] = 0), (again = true);
      }
  }
  // 4) 걸을 수 있는 칸을 큰 사각형으로 묶는다: 오른쪽으로 끝까지, 그 폭 그대로 아래로 끝까지
  const poly = new Int32Array(cols * rows).fill(-1);
  const rects: NavRect[] = [];
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      if (!walk[r * cols + c] || poly[r * cols + c] >= 0) continue;
      let c1 = c;
      while (c1 + 1 < cols && walk[r * cols + c1 + 1] && poly[r * cols + c1 + 1] < 0) c1++;
      let r1 = r;
      for (;;) {
        if (r1 + 1 >= rows) break;
        let free = true;
        for (let cc = c; free && cc <= c1; cc++) free = !!walk[(r1 + 1) * cols + cc] && poly[(r1 + 1) * cols + cc] < 0;
        if (!free) break;
        r1++;
      }
      for (let rr = r; rr <= r1; rr++) for (let cc = c; cc <= c1; cc++) poly[rr * cols + cc] = rects.length;
      rects.push({ x0: c * cell, y0: r * cell, x1: Math.min((c1 + 1) * cell, width), y1: Math.min((r1 + 1) * cell, height), links: [] });
    }
  // 5) 문: 사각형의 오른쪽·아래쪽 변을 따라가며 맞닿은 이웃마다 구간 하나 (양쪽에 같은 구간을 적는다)
  const link = (a: number, b: number, ax: number, ay: number, bx: number, by: number) => {
    rects[a].links.push({ to: b, ax, ay, bx, by });
    rects[b].links.push({ to: a, ax, ay, bx, by });
  };
  rects.forEach((q, i) => {
    const c0 = q.x0 / cell, c1 = Math.ceil(q.x1 / cell), r0 = q.y0 / cell, r1 = Math.ceil(q.y1 / cell); // 월드 끝에서 잘린 사각형도 칸 번호로
    for (let r = r0, from = r0; c1 < cols && r < r1; r++) {
      const n = poly[r * cols + c1];
      if (r + 1 < r1 && poly[(r + 1) * cols + c1] === n) continue;
      if (n >= 0) link(i, n, q.x1, from * cell, q.x1, Math.min((r + 1) * cell, height));
      from = r + 1;
    }
    for (let c = c0, from = c0; r1 < rows && c < c1; c++) {
      const n = poly[r1 * cols + c];
      if (c + 1 < c1 && poly[r1 * cols + c + 1] === n) continue;
      if (n >= 0) link(i, n, from * cell, q.y1, Math.min((c + 1) * cell, width), q.y1);
      from = c + 1;
    }
  });
  const n = rects.length;
  const work = { stamp: 0, seen: new Int32Array(n), done: new Int32Array(n), cost: new Float64Array(n), ex: new Float64Array(n), ey: new Float64Array(n), via: new Int32Array(n), door: new Int32Array(n) };
  return { cell, cols, rows, poly, rects, work };
}

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const dist = (ax: number, ay: number, bx: number, by: number) => Math.sqrt((bx - ax) * (bx - ax) + (by - ay) * (by - ay));
const rectDist = (q: NavRect, x: number, y: number) => dist(x, y, clamp(x, q.x0, q.x1), clamp(y, q.y0, q.y1));

/** 점이 든 사각형과 그 안으로 옮긴 점. 못 걷는 자리면 가장 가까운 사각형 (같으면 번호가 작은 쪽). 메시가 비었으면 undefined */
function snap(m: NavMesh, p: Vec): { id: number; x: number; y: number } | undefined {
  const c = Math.floor(p.x / m.cell), r = Math.floor(p.y / m.cell);
  let id = c >= 0 && r >= 0 && c < m.cols && r < m.rows ? m.poly[r * m.cols + c] : -1;
  if (id < 0) {
    let best = Infinity;
    m.rects.forEach((q, i) => {
      const d = rectDist(q, p.x, p.y);
      if (d < best) [best, id] = [d, i];
    });
  }
  if (id < 0) return undefined;
  const q = m.rects[id];
  return { id, x: clamp(p.x, q.x0, q.x1), y: clamp(p.y, q.y0, q.y1) };
}

/** 문 위에서 (px, py) → (gx, gy) 직선에 가장 가까운 점 (직선이 문을 지나면 그 자리, 아니면 문의 끝) */
function cross(l: Link, px: number, py: number, gx: number, gy: number): [number, number] {
  if (l.ax === l.bx) {
    const t = gx === px ? 0 : clamp((l.ax - px) / (gx - px), 0, 1);
    return [l.ax, clamp(py + t * (gy - py), l.ay, l.by)];
  }
  const t = gy === py ? 0 : clamp((l.ay - py) / (gy - py), 0, 1);
  return [clamp(px + t * (gx - px), l.ax, l.bx), l.ay];
}

/** 칸 (c, r) 을 걸을 수 있는가 */
const open = (m: NavMesh, c: number, r: number) => c >= 0 && r >= 0 && c < m.cols && r < m.rows && m.poly[r * m.cols + c] >= 0;

/** a 에서 b 까지 곧장 걸을 수 있는가: 선분이 지나는 칸이 모두 걸을 수 있는 칸인가. 칸의 경계선을 따라가면 어느 한쪽이, 모서리를 대각선으로 지나면 그 옆 칸 하나가 걸을 수 있어야 한다 */
function clear(m: NavMesh, a: Vec, b: Vec): boolean {
  const dx = b.x - a.x, dy = b.y - a.y, cell = m.cell;
  // 선분이 격자선을 넘는 자리 (0~1) 를 차례로 놓고, 사이 구간마다 가운데 점이 든 칸을 본다
  const ts = [0, 1];
  for (const [p, d] of [[a.x, dx], [a.y, dy]]) {
    if (d === 0) continue;
    const lo = Math.min(p, p + d), hi = Math.max(p, p + d);
    for (let k = Math.floor(lo / cell) + 1; k * cell < hi; k++) ts.push((k * cell - p) / d);
  }
  ts.sort((x, y) => x - y);
  let pc = NaN, pr = NaN;
  let lo = true, hi = true; // 경계선을 따라갈 때 선의 어느 쪽(작은 쪽 칸·큰 쪽 칸)으로 지금까지 이어져 왔는가
  for (let i = 1; i < ts.length; i++) {
    if (ts[i] === ts[i - 1]) continue;
    const t = (ts[i - 1] + ts[i]) / 2, x = a.x + dx * t, y = a.y + dy * t;
    const c = Math.floor(x / cell), r = Math.floor(y / cell);
    const onX = dx === 0 && c * cell === x, onY = dy === 0 && r * cell === y;
    if (onX || onY) {
      // 경계선 위를 따라가는 구간: 선 양쪽 칸 중 이어져 온 쪽이 열려 있어야 한다 (둘 다 열린 구간에서만 쪽을 바꾼다. 모서리만 맞닿은 틈으로 새지 않게)
      const less = onX ? open(m, c - 1, r) : open(m, c, r - 1), more = open(m, c, r);
      const reach: boolean = (less && lo) || (more && hi);
      [lo, hi] = [less && reach, more && reach];
      if (!reach) return false;
      continue;
    }
    if (!open(m, c, r)) return false;
    if (i > 1 && c !== pc && r !== pr && !open(m, c, pr) && !open(m, pc, r)) return false;
    [pc, pr] = [c, r];
  }
  return true;
}

const area2 = (a: Vec, b: Vec, c: Vec) => (c.x - a.x) * (b.y - a.y) - (b.x - a.x) * (c.y - a.y);
const same = (a: Vec, b: Vec) => a.x === b.x && a.y === b.y;

/** from 에서 to 로 걸어가는 길: 차례로 지나갈 점들 (from 은 빼고 마지막이 도착점). 곧장 걸어갈 수 있으면 점 하나, 이미 도착점이면 빈 목록. 가장 짧은 길이거나 그에 가깝다 (사각형 단위로 찾아서 드물게 조금 돈다).
 *  from·to 가 못 걷는 자리면 가장 가까운 걸을 수 있는 자리로 옮겨서 찾고 (길은 옮긴 출발 자리부터 잰 것이고, to 는 옮긴 자리가 도착점), 이어진 길이 없으면 to 에 가장 가까이 가는 길을 낸다 */
export function findPath(m: NavMesh, from: Vec, to: Vec): Vec[] {
  const s = snap(m, from), g = snap(m, to);
  if (!s || !g) return [];
  if (from.x === g.x && from.y === g.y) return [];
  const start: Vec = { x: s.x, y: s.y };
  if (clear(m, start, g)) return [{ x: g.x, y: g.y }];
  // A*: 마디 = 사각형, 들어선 점(문 위)까지의 거리로 잰다. 열린 목록은 (f, 번호) 순 이진 힙
  const { seen, done, cost, ex, ey, via, door } = m.work;
  const stamp = ++m.work.stamp;
  const heap: [number, number][] = [];
  const less = (a: [number, number], b: [number, number]) => a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]);
  const push = (e: [number, number]) => {
    let i = heap.push(e) - 1;
    while (i > 0) {
      const up = (i - 1) >> 1;
      if (!less(heap[i], heap[up])) break;
      [heap[i], heap[up]] = [heap[up], heap[i]];
      i = up;
    }
  };
  const pop = () => {
    const top = heap[0], last = heap.pop();
    if (last && heap.length) {
      heap[0] = last;
      for (let i = 0; ; ) {
        const l = 2 * i + 1, r = l + 1;
        let min = i;
        if (l < heap.length && less(heap[l], heap[min])) min = l;
        if (r < heap.length && less(heap[r], heap[min])) min = r;
        if (min === i) break;
        [heap[i], heap[min]] = [heap[min], heap[i]];
        i = min;
      }
    }
    return top;
  };
  [seen[s.id], cost[s.id], ex[s.id], ey[s.id], via[s.id]] = [stamp, 0, s.x, s.y, -1];
  push([dist(s.x, s.y, g.x, g.y), s.id]);
  let end = s.id, near = rectDist(m.rects[s.id], g.x, g.y);
  while (heap.length) {
    const cur = pop()[1];
    if (done[cur] === stamp) continue;
    done[cur] = stamp;
    const d = rectDist(m.rects[cur], g.x, g.y);
    if (d < near) [near, end] = [d, cur];
    if (cur === g.id) break;
    const links = m.rects[cur].links;
    for (let i = 0; i < links.length; i++) {
      const l = links[i];
      if (done[l.to] === stamp) continue;
      const [x, y] = cross(l, ex[cur], ey[cur], g.x, g.y);
      const c = cost[cur] + dist(ex[cur], ey[cur], x, y), f = c + dist(x, y, g.x, g.y);
      // 들어서는 문이 다르면 거리(c)끼리는 못 견준다: 도착점까지 어림을 더한 값(f)으로 견준다
      if (seen[l.to] === stamp && f >= cost[l.to] + dist(ex[l.to], ey[l.to], g.x, g.y)) continue;
      [seen[l.to], cost[l.to], ex[l.to], ey[l.to], via[l.to], door[l.to]] = [stamp, c, x, y, cur, i];
      push([f, l.to]);
    }
  }
  if (done[g.id] === stamp) end = g.id;
  const q = m.rects[end];
  const goal: Vec = { x: clamp(g.x, q.x0, q.x1), y: clamp(g.y, q.y0, q.y1) };
  // 지나온 문들을 가는 방향에서 본 (왼쪽, 오른쪽) 으로 놓는다
  const gates: [Vec, Vec][] = [];
  for (let at = end; via[at] >= 0; at = via[at]) {
    const prev = m.rects[via[at]], l = prev.links[door[at]];
    const a = { x: l.ax, y: l.ay }, b = { x: l.bx, y: l.by };
    const forward = l.ax === l.bx ? l.ax === prev.x1 : l.ay !== prev.y1; // 깔때기의 (왼쪽, 오른쪽): 세로 문은 +x 로, 가로 문은 -y 로 갈 때 (b, a)
    gates.push(forward ? [b, a] : [a, b]);
  }
  gates.reverse();
  gates.push([goal, goal]);
  // 깔때기: 문들을 지나며 왼쪽·오른쪽 벽을 좁히다가 서로 넘어가면 그 모서리를 길에 넣는다 (한 줄로 겹치기만 한 것은 넘어간 것이 아니다)
  const out: Vec[] = [];
  let apex = start, left = start, right = start, li = -1, ri = -1;
  for (let i = 0; i < gates.length; i++) {
    const [l, r] = gates[i];
    if (area2(apex, right, r) <= 0) {
      if (same(apex, right) || area2(apex, left, r) >= 0) [right, ri] = [r, i];
      else {
        out.push(left);
        [apex, right, i, ri] = [left, left, li, li];
        continue;
      }
    }
    if (area2(apex, left, l) >= 0) {
      if (same(apex, left) || area2(apex, right, l) <= 0) [left, li] = [l, i];
      else {
        out.push(right);
        [apex, left, i, li] = [right, right, ri, ri];
      }
    }
  }
  out.push(goal);
  // 다듬기: 지금 자리에서 곧장 걸어갈 수 있는 다음다음 점이 있으면 사이 점을 건너뛴다 (출발점이 문 위에 있을 때처럼 깔때기가 남긴 군더더기)
  const path: Vec[] = [];
  let at = start;
  for (let i = 0; i < out.length; i++) {
    if (same(out[i], at)) continue;
    if (i + 1 < out.length && clear(m, at, out[i + 1])) continue;
    path.push((at = { x: out[i].x, y: out[i].y }));
  }
  if (!path.length && !same(from, goal)) path.push({ x: goal.x, y: goal.y }); // 못 걷는 자리에서 출발해 옮긴 자리가 곧 도착점일 때
  return path;
}

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** nav 정의 오류. 씬이 있는 게임은 씬마다 본다 (sceneOf: 씬이 적용된 정의) */
export function navErrors(def: GameDef, sceneOf: (name: string) => GameDef): string[] {
  const errs: string[] = [];
  const need = (cond: unknown, msg: string) => void (!cond && errs.push(msg));
  const seen = new Set<unknown>();
  for (const [where, d] of [["", def], ...Object.keys(def.scenes ?? {}).map((n): [string, GameDef] => [`scenes.${n}.`, sceneOf(n)])] as [string, GameDef][]) {
    const nav = d.nav;
    if (!nav) continue;
    // 월드·지형에 맞는지는 쓰는 씬마다 본다 (게임의 nav 를 물려받은 씬도). 씬이 있는 게임의 맨 위 정의는 실행되지 않으니 건너뛴다
    if (isNum(nav.cell) && nav.cell > 0 && !(where === "" && def.scenes)) {
      const cells = Math.ceil(d.world.width / nav.cell) * Math.ceil(d.world.height / nav.cell);
      need(cells <= NAV_MAX_CELLS, `${where}nav.cell: 격자가 ${cells} 칸으로 너무 크다 (상한 ${NAV_MAX_CELLS}: cell 을 키운다)`);
      if (isNum(d.terrain?.cell)) need(nav.cell <= d.terrain.cell, `${where}nav.cell: 지형 칸(terrain.cell ${d.terrain.cell})보다 크면 땅 없는 칸을 놓친다 (${nav.cell})`);
    }
    if (seen.has(nav)) continue; // 게임에서 물려받은 같은 nav 의 값 검사는 한 번만
    seen.add(nav);
    need(Number.isInteger(nav.cell) && nav.cell > 0, `${where}nav.cell: 칸 크기(px) 양의 정수`);
    need(nav.radius === undefined || (isNum(nav.radius) && nav.radius >= 0), `${where}nav.radius: 0 이상`);
    need(nav.climb === undefined || (isNum(nav.climb) && nav.climb > 0), `${where}nav.climb: 양수`);
    need(nav.step === undefined || (isNum(nav.step) && nav.step >= 0), `${where}nav.step: 0 이상`);
    need(nav.blocks === undefined || (Array.isArray(nav.blocks) && nav.blocks.every((b) => typeof b === "string")), `${where}nav.blocks: 컴포넌트 이름 배열`);
    for (const b of Array.isArray(nav.blocks) ? nav.blocks : []) {
      const used = Object.keys(d.prefabs ?? {}).some((pf) => {
        try {
          return Object.hasOwn(resolvePrefab(d, pf)?.components ?? {}, b);
        } catch {
          return true; // extends 순환은 검증기가 따로 거부한다
        }
      });
      need(used, `${where}nav.blocks: "${b}" 컴포넌트를 가진 프리팹이 없다`);
    }
  }
  return errs;
}
