// 타일맵 조회. 타일맵은 정적 데이터(def)이므로 State 에 들어가지 않는다.
// 바뀌어야 하는 것(코인, 문 등)은 타일 대신 legend 의 prefab 마커로 엔티티를 스폰한다.
import type { GameDef, TileDef, Vec } from "./types.ts";

const EMPTY: TileDef = {};

export function tileAt(def: GameDef, tx: number, ty: number): TileDef {
  const tm = def.tilemap;
  if (!tm) return EMPTY;
  const row = tm.rows[ty];
  if (row === undefined || tx < 0 || tx >= row.length) return EMPTY;
  const t = tm.legend[row[tx]];
  return !t || t.prefab ? EMPTY : t;
}

/** 엔티티 AABB 와 겹치는 타일 좌표들 */
export function overlappingTiles(def: GameDef, pos: Vec, size: Vec): [number, number][] {
  const ts = def.tilemap?.tileSize ?? 1;
  const eps = 0.001;
  const x0 = Math.floor((pos.x - size.x / 2) / ts);
  const x1 = Math.floor((pos.x + size.x / 2 - eps) / ts);
  const y0 = Math.floor((pos.y - size.y / 2) / ts);
  const y1 = Math.floor((pos.y + size.y / 2 - eps) / ts);
  const out: [number, number][] = [];
  for (let ty = y0; ty <= y1; ty++) for (let tx = x0; tx <= x1; tx++) out.push([tx, ty]);
  return out;
}

/** 월드 좌표가 solid 타일 안인지 */
export function solidAt(def: GameDef, x: number, y: number): boolean {
  const ts = def.tilemap?.tileSize ?? 1;
  return !!tileAt(def, Math.floor(x / ts), Math.floor(y / ts)).solid;
}

/** 월드 좌표에 발을 디딜 수 있는지: solid·platform 타일 안이거나 경사 표면 아래 (낭떠러지 판단용. 벽 판단은 solidAt) */
export function groundAt(def: GameDef, x: number, y: number): boolean {
  const ts = def.tilemap?.tileSize ?? 1;
  const tx = Math.floor(x / ts), ty = Math.floor(y / ts);
  const s = slopeSurface(def, tx, ty, x);
  return s === undefined ? solidAt(def, x, y) || !!tileAt(def, tx, ty).platform : y >= s;
}

/** 위에서만 밟히는 면: 발판 엔티티와 platform 타일이 같이 쓴다. x 는 가운데, top 은 윗면, dx·dy 는 이번 틱 이동량 */
export interface PlatformTop {
  id: number;
  x: number;
  top: number;
  half: number;
  dx: number;
  dy: number;
}

/** 가로 [left, right] 와 겹치고 윗면이 [fromY, toY] 안에 있는 platform 타일들 (움직이지 않으니 dx·dy 0, id -1) */
export function platformTiles(def: GameDef, left: number, right: number, fromY: number, toY: number): PlatformTop[] {
  if (!def.tilemap) return [];
  const ts = def.tilemap.tileSize;
  const out: PlatformTop[] = [];
  for (let ty = Math.ceil(fromY / ts); ty * ts <= toY; ty++)
    for (let tx = Math.floor(left / ts); tx * ts < right; tx++) if (tileAt(def, tx, ty).platform) out.push({ id: -1, x: (tx + 0.5) * ts, top: ty * ts, half: ts / 2, dx: 0, dy: 0 });
  return out;
}

/** 경사 칸 (tx, ty) 의 표면 높이(월드 y). 칸 안 가로 위치는 월드 x 로 준다 (칸 밖이면 끝 높이). 경사가 아니면 undefined */
export function slopeSurface(def: GameDef, tx: number, ty: number, x: number): number | undefined {
  const slope = tileAt(def, tx, ty).slope;
  if (!slope) return undefined;
  const ts = def.tilemap?.tileSize ?? 1;
  const fx = Math.min(ts, Math.max(0, x - tx * ts));
  return ty * ts + (slope === "up" ? ts - fx : fx);
}

/** 발판·경사 모서리에서 "서 있다"고 보는 높이 차 (px) */
export const STAND_EPS = 0.5;

/** solid 칸 (tx, ty) 가 경사 꼭대기에 붙어 있고, 발(bottom)이 그 윗면에서 몸 반 너비 안인가: 경사에서 올라서는 중이라 옆으로 막지 않는다 (moveAndCollide·patrol 이 같은 기준을 쓴다) */
export function slopeStep(def: GameDef, tx: number, ty: number, bottom: number, halfWidth: number): boolean {
  const ts = def.tilemap?.tileSize ?? 1;
  const top = tileAt(def, tx - 1, ty).slope === "up" || tileAt(def, tx + 1, ty).slope === "down";
  return top && bottom <= ty * ts + halfWidth + STAND_EPS;
}

/** from → to 선분이 처음 지나는 solid 타일 (시작 칸부터 지나는 칸 순서대로 본다). 맞으면 그 칸과 선분이 칸에 들어간 점, 막히지 않으면 undefined.
 *  사칙연산·floor 만 써서 결정론. 칸 모서리를 정확히 지나면 세로로 이웃한 칸을 먼저 본다 (대각선 틈으로 새지 않는다) */
export function raycast(def: GameDef, from: Vec, to: Vec): { x: number; y: number; tx: number; ty: number } | undefined {
  if (!def.tilemap) return undefined;
  const dx = to.x - from.x, dy = to.y - from.y;
  if (!Number.isFinite(from.x + from.y + dx + dy)) return undefined;
  const ts = def.tilemap.tileSize;
  let tx = Math.floor(from.x / ts), ty = Math.floor(from.y / ts);
  const sx = Math.sign(dx), sy = Math.sign(dy);
  // 다음 세로선·가로선까지의 비율 t (0..1) 와 한 칸 건널 때 늘어나는 t
  let nextX = sx > 0 ? ((tx + 1) * ts - from.x) / dx : sx < 0 ? (tx * ts - from.x) / dx : Infinity;
  let nextY = sy > 0 ? ((ty + 1) * ts - from.y) / dy : sy < 0 ? (ty * ts - from.y) / dy : Infinity;
  const stepX = sx ? ts / Math.abs(dx) : Infinity, stepY = sy ? ts / Math.abs(dy) : Infinity;
  const cells = Math.abs(Math.floor(to.x / ts) - tx) + Math.abs(Math.floor(to.y / ts) - ty); // 끝 칸까지 건너는 칸 수
  let entered: "x" | "y" | undefined; // 마지막으로 건넌 선 (들어간 점은 그 선 위에서 다시 계산해 오차가 쌓이지 않게)
  for (let i = 0; ; i++) {
    if (tileAt(def, tx, ty).solid) {
      if (entered === "x") {
        const x = (sx > 0 ? tx : tx + 1) * ts;
        return { x, y: from.y + (dy * (x - from.x)) / dx, tx, ty };
      }
      if (entered === "y") {
        const y = (sy > 0 ? ty : ty + 1) * ts;
        return { x: from.x + (dx * (y - from.y)) / dy, y, tx, ty };
      }
      return { x: from.x, y: from.y, tx, ty };
    }
    if (i >= cells) return undefined;
    if (nextX < nextY) (nextX += stepX), (tx += sx), (entered = "x");
    else (nextY += stepY), (ty += sy), (entered = "y");
  }
}

export function hazardAt(def: GameDef, x: number, y: number): boolean {
  const ts = def.tilemap?.tileSize ?? 1;
  return !!tileAt(def, Math.floor(x / ts), Math.floor(y / ts)).hazard;
}

/** 프리팹 마커 목록 (createState 가 사용) */
export function tileSpawns(def: GameDef): GameDef["initial"] {
  const tm = def.tilemap;
  if (!tm) return [];
  const out: GameDef["initial"] = [];
  tm.rows.forEach((row, ty) =>
    [...row].forEach((ch, tx) => {
      const p = tm.legend[ch]?.prefab;
      if (p) out.push({ prefab: p, pos: { x: (tx + 0.5) * tm.tileSize, y: (ty + 0.5) * tm.tileSize } });
    }),
  );
  return out;
}

/** findPath 가 걷는 8방향 (가로세로 먼저) */
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const;

/** from → to 사이를 solid 타일을 피해 걷는 길 (탑다운 클릭 이동·추격용). 칸 단위 A*(8방향, 벽 모서리를 대각선으로 스치지 않는다) 뒤
 *  radius(걷는 엔티티 폭의 반) 만큼 벽에서 떨어져 곧게 갈 수 있는 꺾임점은 건너뛴다. 돌려주는 점은 꺾임점들(칸 가운데)과 마지막의 to 그대로.
 *  출발 칸은 넣지 않는다 (바로 갈 수 있으면 [to]). to 가 solid 칸이거나 길이 없거나 maxNodes 칸을 넘게 찾아야 하면 undefined.
 *  정수 비용(가로세로 10·대각선 14)과 고정된 순서로 같은 입력이면 늘 같은 길 (결정론). radius 는 tileSize 보다 작다고 본다 (가운데·양옆 세 선만 검사) */
export function findPath(def: GameDef, from: Vec, to: Vec, radius = 0, maxNodes = 4000): Vec[] | undefined {
  const tm = def.tilemap;
  if (!tm) return [to];
  const ts = tm.tileSize, w = tm.rows.reduce((m, r) => Math.max(m, r.length), 0), h = tm.rows.length;
  const sx = Math.floor(from.x / ts), sy = Math.floor(from.y / ts), gx = Math.floor(to.x / ts), gy = Math.floor(to.y / ts);
  const open = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && !tileAt(def, x, y).solid;
  if (!open(gx, gy)) return undefined;
  if ((sx === gx && sy === gy) || clearLine(def, from, to, radius)) return [to]; // 같은 칸이면 곧장
  const key = (x: number, y: number) => y * w + x;
  const heur = (x: number, y: number) => {
    const dx = Math.abs(x - gx), dy = Math.abs(y - gy);
    return 10 * Math.max(dx, dy) + 4 * Math.min(dx, dy);
  };
  const g = new Map<number, number>([[key(sx, sy), 0]]);
  const came = new Map<number, number>();
  // 열린 목록: [f, h, 넣은 순서, x, y] 최소 힙 (같은 f 면 h 가 작은 것, 그다음 먼저 넣은 것: 순서가 고정이라 결정론)
  const heap: [number, number, number, number, number][] = [];
  let order = 0;
  const less = (a: (typeof heap)[number], b: (typeof heap)[number]) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
  const push = (n: (typeof heap)[number]) => {
    heap.push(n);
    for (let i = heap.length - 1; i > 0; ) {
      const p = (i - 1) >> 1;
      if (less(heap[i], heap[p]) >= 0) break;
      [heap[i], heap[p]] = [heap[p], heap[i]];
      i = p;
    }
  };
  const pop = () => {
    const top = heap[0], last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      for (let i = 0; ; ) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < heap.length && less(heap[l], heap[m]) < 0) m = l;
        if (r < heap.length && less(heap[r], heap[m]) < 0) m = r;
        if (m === i) break;
        [heap[i], heap[m]] = [heap[m], heap[i]];
        i = m;
      }
    }
    return top;
  };
  push([heur(sx, sy), heur(sx, sy), order++, sx, sy]);
  const closed = new Set<number>();
  let found = false;
  while (heap.length && closed.size < maxNodes) {
    const [, , , x, y] = pop();
    const k = key(x, y);
    if (closed.has(k)) continue;
    closed.add(k);
    if (x === gx && y === gy) {
      found = true;
      break;
    }
    for (const [dx, dy] of DIRS) {
      const nx = x + dx, ny = y + dy;
      if (!open(nx, ny) || (dx && dy && (!open(x + dx, y) || !open(x, y + dy)))) continue;
      const nk = key(nx, ny);
      const ng = g.get(k)! + (dx && dy ? 14 : 10);
      if (closed.has(nk) || ng >= (g.get(nk) ?? Infinity)) continue;
      g.set(nk, ng);
      came.set(nk, k);
      push([ng + heur(nx, ny), heur(nx, ny), order++, nx, ny]);
    }
  }
  if (!found) return undefined;
  const cells: Vec[] = [];
  for (let k = key(gx, gy); k !== key(sx, sy); k = came.get(k)!) cells.unshift({ x: ((k % w) + 0.5) * ts, y: (Math.floor(k / w) + 0.5) * ts });
  cells[cells.length - 1] = to;
  // 곧게 갈 수 있는 꺾임점 건너뛰기: 지금 자리에서 보이는 가장 먼 점으로
  const out: Vec[] = [];
  let at = from;
  for (let i = 0; i < cells.length; ) {
    let j = cells.length - 1;
    while (j > i && !clearLine(def, at, cells[j], radius)) j--;
    out.push(cells[j]);
    at = cells[j];
    i = j + 1;
  }
  return out;
}

/** from → to 를 폭 2×radius 로 곧게 갈 때 solid 칸에 닿지 않는지 (가운데 선과 양옆으로 radius 떨어진 두 선을 raycast) */
function clearLine(def: GameDef, from: Vec, to: Vec, radius: number): boolean {
  const dx = to.x - from.x, dy = to.y - from.y, len = Math.sqrt(dx * dx + dy * dy);
  if (raycast(def, from, to)) return false;
  if (radius <= 0 || len === 0) return true;
  const ox = (-dy / len) * radius, oy = (dx / len) * radius;
  return !raycast(def, { x: from.x + ox, y: from.y + oy }, { x: to.x + ox, y: to.y + oy }) && !raycast(def, { x: from.x - ox, y: from.y - oy }, { x: to.x - ox, y: to.y - oy });
}
