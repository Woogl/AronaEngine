// 3D 그림(sprites 의 solids)과 지형(terrain)을 삼각형으로 만든다: 도형(상자·공·원기둥·원뿔)마다 꼭짓점 (자리 3 + 법선 3 + 색 3). 렌더 전용이라 Math.cos 를 쓴다 (상태·해시와 무관).
import { parseColor } from "./render-atlas.ts";
import { terrainCell } from "../sim/terrain.ts";
import type { SolidPart, SolidSpriteDef, TerrainDef } from "../sim/types.ts";

/** 꼭짓점 하나의 숫자 수: 자리 x·y·z, 법선 x·y·z, 색 r·g·b, 텍스처 자리 u·v (입체·지형은 0, 0: 텍스처 없이 색만), 재질 거칠기·금속성 */
export const MESH_VERTEX_FLOATS = 13;
/** 재질 기본값: 거칠기 1·금속성 0 (반사 없이 빛만 받는 면) */
export const ROUGH_DEFAULT = 1, METAL_DEFAULT = 0;
/** 둥근 도형의 둘레 조각 수·공의 위아래 조각 수 (로우폴리로 보이되 둥글게 읽히는 만큼) */
const ROUND_SEGMENTS = 16, BALL_RINGS = 8;

type V3 = [number, number, number];
const RAD = Math.PI / 180;

/** 조각의 turn [x 축, y 축, z 축] 으로 벡터를 돌린다 (x → y → z 순서. z 축은 look.angle 과 같은 쪽: +x 가 +y 로) */
function turned(v: V3, turn: number[] | undefined): V3 {
  if (!turn) return v;
  let [x, y, z] = v;
  const [cx, sx] = [Math.cos(turn[0] * RAD), Math.sin(turn[0] * RAD)];
  [y, z] = [y * cx - z * sx, y * sx + z * cx];
  const [cy, sy] = [Math.cos(turn[1] * RAD), Math.sin(turn[1] * RAD)];
  [z, x] = [z * cy - x * sy, z * sy + x * cy];
  const [cz, sz] = [Math.cos(turn[2] * RAD), Math.sin(turn[2] * RAD)];
  [x, y] = [x * cz - y * sz, x * sz + y * cz];
  return [x, y, z];
}

/** 도형 하나의 삼각형들: 크기 1 (−0.5..0.5) 인 도형의 [자리, 법선] 꼭짓점을 세 개씩. 법선은 크기를 곱하기 전 기준 */
function unitTriangles(shape: SolidPart["shape"]): [V3, V3][] {
  const out: [V3, V3][] = [];
  const tri = (a: V3, b: V3, c: V3, na: V3, nb = na, nc = na) => void out.push([a, na], [b, nb], [c, nc]);
  const quad = (a: V3, b: V3, c: V3, d: V3, n: V3) => (tri(a, b, c, n), tri(a, c, d, n));
  if (shape === "box") {
    for (const axis of [0, 1, 2])
      for (const side of [-0.5, 0.5]) {
        const p = (u: number, v: number): V3 => {
          const q: V3 = [0, 0, 0];
          q[axis] = side;
          q[(axis + 1) % 3] = u;
          q[(axis + 2) % 3] = v;
          return q;
        };
        const n: V3 = [0, 0, 0];
        n[axis] = side * 2;
        quad(p(-0.5, -0.5), p(0.5, -0.5), p(0.5, 0.5), p(-0.5, 0.5), n);
      }
    return out;
  }
  const ring = (i: number): [number, number] => [Math.cos((i / ROUND_SEGMENTS) * 2 * Math.PI), Math.sin((i / ROUND_SEGMENTS) * 2 * Math.PI)];
  if (shape === "ball") {
    const at = (i: number, j: number): V3 => {
      const [c, s] = ring(i), lat = (j / BALL_RINGS - 0.5) * Math.PI;
      return [0.5 * c * Math.cos(lat), 0.5 * s * Math.cos(lat), 0.5 * Math.sin(lat)];
    };
    const n = (p: V3): V3 => [p[0] * 2, p[1] * 2, p[2] * 2];
    for (let i = 0; i < ROUND_SEGMENTS; i++)
      for (let j = 0; j < BALL_RINGS; j++) {
        const a = at(i, j), b = at(i + 1, j), c = at(i + 1, j + 1), d = at(i, j + 1);
        if (j > 0) tri(a, b, c, n(a), n(b), n(c));
        if (j < BALL_RINGS - 1) tri(a, c, d, n(a), n(c), n(d));
      }
    return out;
  }
  // 원기둥·원뿔: z 축으로 서 있다. 원뿔은 윗면 반지름이 0
  const top = shape === "cone" ? 0 : 0.5;
  const slant = shape === "cone" ? 0.5 : 0; // 옆면 법선의 z 성분 (원뿔은 위로 기운다)
  for (let i = 0; i < ROUND_SEGMENTS; i++) {
    const [c0, s0] = ring(i), [c1, s1] = ring(i + 1);
    const a: V3 = [0.5 * c0, 0.5 * s0, -0.5], b: V3 = [0.5 * c1, 0.5 * s1, -0.5];
    const c: V3 = [top * c1, top * s1, 0.5], d: V3 = [top * c0, top * s0, 0.5];
    const n0: V3 = [c0, s0, slant], n1: V3 = [c1, s1, slant];
    tri(a, b, c, n0, n1, n1);
    if (top > 0) tri(a, c, d, n0, n1, n0);
    tri([0, 0, -0.5], b, a, [0, 0, -1]);
    if (top > 0) tri([0, 0, 0.5], d, c, [0, 0, 1]);
  }
  return out;
}

/** 삼각형 하나를 꼭짓점 배열에 더한다. 감는 방향을 맞춘다: (b − a) × (c − a) 가 늘 바깥(첫 법선) 쪽 */
function pushTriangle(data: number[], corner: [V3, V3][], color: number[], rough = ROUGH_DEFAULT, metal = METAL_DEFAULT) {
  const [a, b, c] = corner.map(([p]) => p);
  const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  const face = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
  const n0 = corner[0][1];
  const order = face[0] * n0[0] + face[1] * n0[1] + face[2] * n0[2] < 0 ? [corner[0], corner[2], corner[1]] : corner;
  for (const [p, n] of order) data.push(p[0], p[1], p[2], n[0], n[1], n[2], color[0], color[1], color[2], 0, 0, rough, metal);
}

/** 입체 그림이나 지형 → 삼각형 목록의 꼭짓점 배열 (MESH_VERTEX_FLOATS 씩). 좌표는 그림의 원점(엔티티 발, 지형은 월드 원점) 기준 */
export function buildMesh(sp: SolidSpriteDef | TerrainDef): Float32Array {
  if (!("solids" in sp)) return buildTerrain(sp);
  const data: number[] = [];
  for (const part of sp.solids) {
    const color = parseColor(part.color);
    const [sx, sy, sz] = part.size, at = part.at ?? [0, 0, 0];
    const tris = unitTriangles(part.shape);
    for (let i = 0; i < tris.length; i += 3) {
      const corner = tris.slice(i, i + 3).map(([p, n]): [V3, V3] => {
        // 크기를 곱하면 법선은 크기로 나눈 쪽을 향한다 (타원체·납작한 원뿔)
        const q = turned([p[0] * sx, p[1] * sy, p[2] * sz], part.turn), m = turned([n[0] / sx, n[1] / sy, n[2] / sz], part.turn);
        const len = Math.hypot(m[0], m[1], m[2]) || 1;
        return [[q[0] + at[0], q[1] + at[1], q[2] + at[2]], [m[0] / len, m[1] / len, m[2] / len]];
      });
      pushTriangle(data, corner, color, part.rough, part.metal);
    }
  }
  return new Float32Array(data);
}

/** 지형 → 삼각형. 칸마다 왼쪽 위 → 오른쪽 아래 대각선으로 나눈 삼각형 둘 (sim 의 terrainHeight 와 같은 면), 면마다 법선 하나(각진 로우폴리),
 *  색은 면의 평균 높이로 고른 띠 색. side 가 있으면 땅이 끝나는 변(구멍·월드 끝)마다 z = side.to 까지 옆면을 내린다 */
function buildTerrain(t: TerrainDef): Float32Array {
  const data: number[] = [];
  const base = parseColor(t.color), bands = (t.bands ?? []).map((b) => ({ above: b.above, color: parseColor(b.color) }));
  const side = t.side ? { to: t.side.to, color: parseColor(t.side.color) } : undefined;
  const face = (a: V3, b: V3, c: V3, color: number[], toward: V3) => {
    const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    let n: V3 = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    if (n[0] * toward[0] + n[1] * toward[1] + n[2] * toward[2] < 0) n = [-n[0], -n[1], -n[2]];
    const len = Math.hypot(n[0], n[1], n[2]) || 1;
    n = [n[0] / len, n[1] / len, n[2] / len];
    pushTriangle(data, [[a, n], [b, n], [c, n]], color);
  };
  const rows = t.heights.length - 1, cols = (t.heights[0]?.length ?? 1) - 1, s = t.cell;
  for (let cy = 0; cy < rows; cy++)
    for (let cx = 0; cx < cols; cx++) {
      const h = terrainCell(t, cx, cy);
      if (!h) continue;
      const p00: V3 = [cx * s, cy * s, h[0]], p10: V3 = [(cx + 1) * s, cy * s, h[1]], p01: V3 = [cx * s, (cy + 1) * s, h[2]], p11: V3 = [(cx + 1) * s, (cy + 1) * s, h[3]];
      for (const [a, b, c] of [[p00, p10, p11], [p00, p11, p01]]) {
        const mean = (a[2] + b[2] + c[2]) / 3;
        let color = base;
        for (const band of bands) if (mean >= band.above) color = band.color;
        face(a, b, c, color, [0, 0, 1]);
      }
      if (!side) continue;
      // 이웃 칸에 땅이 없으면 그 변에 옆면
      const edges: [V3, V3, number, number, V3][] = [[p00, p10, 0, -1, [0, -1, 0]], [p01, p11, 0, 1, [0, 1, 0]], [p00, p01, -1, 0, [-1, 0, 0]], [p10, p11, 1, 0, [1, 0, 0]]];
      for (const [a, b, dx, dy, out] of edges) {
        if (terrainCell(t, cx + dx, cy + dy)) continue;
        const a0: V3 = [a[0], a[1], side.to], b0: V3 = [b[0], b[1], side.to];
        face(a, b, b0, side.color, out);
        face(a, b0, a0, side.color, out);
      }
    }
  return new Float32Array(data);
}
