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

export function hazardAt(def: GameDef, x: number, y: number): boolean {
  const ts = def.tilemap?.tileSize ?? 1;
  return !!tileAt(def, Math.floor(x / ts), Math.floor(y / ts)).hazard;
}

/** 프리팹 마커 목록 (createState 가 사용) */
export function tileSpawns(def: GameDef): { prefab: string; pos: { x: number; y: number } }[] {
  const tm = def.tilemap;
  if (!tm) return [];
  const out: { prefab: string; pos: { x: number; y: number } }[] = [];
  tm.rows.forEach((row, ty) =>
    [...row].forEach((ch, tx) => {
      const p = tm.legend[ch]?.prefab;
      if (p) out.push({ prefab: p, pos: { x: (tx + 0.5) * tm.tileSize, y: (ty + 0.5) * tm.tileSize } });
    }),
  );
  return out;
}
