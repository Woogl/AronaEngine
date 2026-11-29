// 3D 지형(terrain): 높이맵의 높이 읽기(terrainHeight)와 검증. 칸을 삼각형 둘로 나누는 방법은 렌더러(mesh-build.ts)와 같아서 발이 그려진 땅에 정확히 닿는다.
import type { GameDef, TerrainDef } from "./types.ts";

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** 지형 칸 (cx, cy) 의 네 모서리 높이 [왼쪽 위, 오른쪽 위, 왼쪽 아래, 오른쪽 아래] (y 가 작은 쪽이 위). 하나라도 null 이면 땅이 없는 칸이라 undefined */
export function terrainCell(t: TerrainDef, cx: number, cy: number): [number, number, number, number] | undefined {
  const a = t.heights[cy]?.[cx], b = t.heights[cy]?.[cx + 1], c = t.heights[cy + 1]?.[cx], d = t.heights[cy + 1]?.[cx + 1];
  return isNum(a) && isNum(b) && isNum(c) && isNum(d) ? [a, b, c, d] : undefined;
}

/** 바닥 평면 (x, y) 의 땅 높이. 지형 밖이거나 땅이 없는 칸이면 undefined.
 *  칸은 왼쪽 위 → 오른쪽 아래 대각선으로 나눈 삼각형 둘이다 (그려지는 면과 같다) */
export function terrainHeight(t: TerrainDef, x: number, y: number): number | undefined {
  const cols = (t.heights[0]?.length ?? 1) - 1, rows = t.heights.length - 1;
  const gx = x / t.cell, gy = y / t.cell;
  if (!(gx >= 0 && gy >= 0 && gx <= cols && gy <= rows)) return undefined;
  const cx = Math.min(cols - 1, Math.floor(gx)), cy = Math.min(rows - 1, Math.floor(gy));
  const h = terrainCell(t, cx, cy);
  if (!h) return undefined;
  const u = gx - cx, v = gy - cy;
  return u >= v ? h[0] + u * (h[1] - h[0]) + v * (h[3] - h[1]) : h[0] + u * (h[3] - h[2]) + v * (h[2] - h[0]);
}

/** 그 씬의 바닥 높이: 지형이 있으면 지형 높이(땅이 없으면 undefined), 지형이 없는 씬은 어디나 0 */
export const floorHeight = (def: GameDef, x: number, y: number): number | undefined => (def.terrain ? terrainHeight(def.terrain, x, y) : 0);

/** terrain 정의 오류. 씬이 있는 게임은 씬마다 본다 (sceneOf: 씬이 적용된 정의) */
export function terrainErrors(def: GameDef, sceneOf: (name: string) => GameDef): string[] {
  const errs: string[] = [];
  const need = (cond: unknown, msg: string) => void (!cond && errs.push(msg));
  const scenes: [string, GameDef][] = [["", def], ...Object.keys(def.scenes ?? {}).map((n): [string, GameDef] => [`scenes.${n}.`, sceneOf(n)])];
  const seen = new Set<TerrainDef>();
  for (const [where, d] of scenes) {
    const t = d.terrain;
    if (!t) continue;
    if (where === "" && def.scenes) continue; // 씬이 있는 게임은 씬마다 본다
    // 게임에서 물려받은 지형은 2D 씬(타이틀 등)에서 그냥 쓰이지 않는다. 그 자리에 직접 적은 지형만 3D 씬이어야 한다
    const own = where === "" ? true : def.scenes?.[where.slice("scenes.".length, -1)]?.terrain !== undefined;
    if (own) need(d.camera?.orbit, `${where}terrain: camera.orbit 이 있는 씬(3D)에서만 쓴다`);
    const rows = Array.isArray(t.heights) ? t.heights : [];
    const w = Array.isArray(rows[0]) ? rows[0].length : 0;
    if (isNum(t.cell) && t.cell > 0 && w >= 2 && rows.length >= 2)
      need((w - 1) * t.cell === d.world.width && (rows.length - 1) * t.cell === d.world.height, `${where}terrain: 크기 ${(w - 1) * t.cell}x${(rows.length - 1) * t.cell} ≠ world ${d.world.width}x${d.world.height} (heights 는 칸의 모서리라 가로·세로가 칸 수 + 1)`);
    if (seen.has(t)) continue; // 게임에서 물려받은 같은 지형은 한 번만
    seen.add(t);
    need(isNum(t.cell) && t.cell > 0, `${where}terrain.cell: 칸 크기(px) 양수`);
    need(w >= 2 && rows.length >= 2, `${where}terrain.heights: 모서리 높이가 가로·세로 둘 이상 필요`);
    rows.forEach((row, y) => {
      need(Array.isArray(row) && row.length === w, `${where}terrain.heights[${y}]: 너비 ${Array.isArray(row) ? row.length : 0} ≠ 첫 줄 ${w}`);
      need(!Array.isArray(row) || row.every((h) => h === null || isNum(h)), `${where}terrain.heights[${y}]: 높이는 숫자나 null(땅 없음)`);
    });
    need(typeof t.color === "string" && t.color !== "", `${where}terrain.color: 색이 필요`);
    let last = -Infinity;
    for (const [i, b] of (Array.isArray(t.bands) ? t.bands : []).entries()) {
      need(isNum(b?.above) && b.above > last && typeof b.color === "string" && b.color !== "", `${where}terrain.bands[${i}]: { above, color } 이고 above 는 앞 띠보다 높아야 한다`);
      if (isNum(b?.above)) last = b.above;
    }
    need(t.bands === undefined || Array.isArray(t.bands), `${where}terrain.bands: 배열`);
    need(t.side === undefined || (typeof t.side === "object" && t.side !== null && typeof t.side.color === "string" && t.side.color !== "" && isNum(t.side.to)), `${where}terrain.side: { color, to } (to 는 옆면이 내려가는 z)`);
  }
  return errs;
}
