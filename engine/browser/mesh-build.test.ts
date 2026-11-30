// 3D 그림의 삼각형 만들기와 눈 행렬: 도형마다 면이 바깥을 향하고 법선 길이가 1 이며, 행렬이 바라보는 점을 화면 가운데에 둔다.
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildMesh, MESH_VERTEX_FLOATS } from "./mesh-build.ts";
import { shadowProjection, viewProjection } from "./render-mesh.ts";
import { orbitView } from "../sim/camera.ts";
import { SOLID_SHAPES } from "../sim/solid.ts";
import type { GameDef, SolidPart } from "../sim/types.ts";

const tris = (part: SolidPart) => {
  const v = buildMesh({ solids: [part] });
  const out: number[][][] = [];
  for (let i = 0; i < v.length; i += MESH_VERTEX_FLOATS * 3) out.push([0, 1, 2].map((k) => [...v.subarray(i + k * MESH_VERTEX_FLOATS, i + (k + 1) * MESH_VERTEX_FLOATS)]));
  return out;
};

test("도형마다: 삼각형이 있고, 감싼 상자 안에 있고, 면과 법선이 바깥을 향하고, 법선 길이는 1, 색은 조각 색", () => {
  for (const shape of SOLID_SHAPES) {
    const list = tris({ shape, size: [20, 10, 30], at: [100, 50, 15], color: "#ff8000" });
    assert.ok(list.length >= 12, `${shape}: 삼각형 ${list.length}개`);
    for (const t of list) {
      const [a, b, c] = t;
      for (const p of t) {
        assert.ok(Math.abs(p[0] - 100) <= 10 + 1e-4 && Math.abs(p[1] - 50) <= 5 + 1e-4 && Math.abs(p[2] - 15) <= 15 + 1e-4, `${shape}: 상자 밖 ${p.slice(0, 3)}`);
        assert.ok(Math.abs(Math.hypot(p[3], p[4], p[5]) - 1) < 1e-4, `${shape}: 법선 길이`);
        assert.deepEqual(p.slice(6, 9).map((n) => Math.round(n * 255)), [255, 128, 0]);
      }
      const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const face = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
      const mid = [(a[0] + b[0] + c[0]) / 3 - 100, (a[1] + b[1] + c[1]) / 3 - 50, (a[2] + b[2] + c[2]) / 3 - 15];
      assert.ok(face[0] * mid[0] + face[1] * mid[1] + face[2] * mid[2] > 0, `${shape}: 면이 안쪽을 향한다`);
      for (const p of t) assert.ok(p[3] * face[0] + p[4] * face[1] + p[5] * face[2] > 0, `${shape}: 법선이 면과 반대쪽`);
    }
  }
});

test("turn: z 축 둘레 90도는 +x 를 +y 로 (look.angle 과 같은 쪽), x 축 둘레 180도는 위아래를 뒤집는다", () => {
  const top = (turn: number[]) => {
    // 원뿔의 꼭짓점: 가운데 축 위의 점 (반지름 0)
    const v = buildMesh({ solids: [{ shape: "cone", size: [10, 10, 10], turn, color: "#fff" }] });
    for (let i = 0; i < v.length; i += MESH_VERTEX_FLOATS) if (Math.abs(Math.hypot(v[i], v[i + 1], v[i + 2]) - 5) < 1e-4 && Math.abs(v[i] * v[i + 1]) < 1e-4 && Math.hypot(v[i], v[i + 1]) < 1e-3) return [v[i], v[i + 1], v[i + 2]].map((n) => Math.round(n) + 0);
    return undefined;
  };
  assert.deepEqual(top([0, 0, 0]), [0, 0, 5]);
  assert.deepEqual(top([180, 0, 0]), [0, 0, -5]);
  const long = buildMesh({ solids: [{ shape: "box", size: [10, 2, 2], turn: [0, 0, 90], color: "#fff" }] });
  let maxY = 0;
  for (let i = 0; i < long.length; i += MESH_VERTEX_FLOATS) maxY = Math.max(maxY, long[i + 1]);
  assert.ok(Math.abs(maxY - 5) < 1e-4, "x 로 긴 상자가 y 로 눕는다");
});

test("눈 행렬: 바라보는 점은 화면 가운데·깊이 0~1 사이, 오른쪽(+x)은 오른쪽·위(+z)는 위, 흔들림은 화면을 옮긴다", () => {
  const def = { camera: { follow: "p", orbit: { distance: 100, pitch: 30 } }, vars: {} } as unknown as GameDef;
  const view = orbitView(def, { x: 0, y: 0, zoom: 1, look: { x: 5, y: 6, z: 7 } }, {})!;
  const clip = (m: Float32Array, p: number[]) => {
    const w = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15];
    return [0, 1, 2].map((r) => (m[r] * p[0] + m[4 + r] * p[1] + m[8 + r] * p[2] + m[12 + r]) / w);
  };
  const m = viewProjection(view, 200, 100);
  const mid = clip(m, [5, 6, 7]);
  assert.ok(Math.abs(mid[0]) < 1e-5 && Math.abs(mid[1]) < 1e-5 && mid[2] > 0 && mid[2] < 1, `가운데 ${mid}`);
  assert.ok(clip(m, [15, 6, 7])[0] > 0 && clip(m, [5, 6, 17])[1] > 0);
  assert.ok(clip(m, [5, -20, 7])[2] > mid[2], "먼 점의 깊이가 더 크다");
  const shaken = clip(viewProjection({ ...view, shift: { x: 10, y: 5 } }, 200, 100), [5, 6, 7]);
  assert.ok(Math.abs(shaken[0] - 0.1) < 1e-5 && Math.abs(shaken[1] + 0.1) < 1e-5, `흔들림 ${shaken}`);
});

test("그림자 행렬: 바라보는 점 둘레 range 네모가 -1..1, 빛 쪽에 가까운 점일수록 깊이가 작고, 깊이는 0~1 사이", () => {
  const def = { camera: { follow: "p", orbit: { distance: 100 } }, light: { from: [0, 0, 1], shadow: { range: 400 } }, vars: {} } as unknown as GameDef;
  const view = orbitView(def, { x: 0, y: 0, zoom: 1, look: { x: 100, y: 50, z: 0 } }, {})!;
  assert.deepEqual(view.light.shadow, { range: 400, strength: 0.7 });
  const m = shadowProjection(view, 400);
  const at = (p: number[]) => [0, 1, 2].map((r) => m[r] * p[0] + m[4 + r] * p[1] + m[8 + r] * p[2] + m[12 + r]);
  const mid = at([100, 50, 0]);
  assert.ok(Math.abs(mid[0]) < 0.01 && Math.abs(mid[1]) < 0.01 && mid[2] > 0 && mid[2] < 1, `가운데 ${mid}`);
  assert.ok(Math.abs(Math.abs(at([300, 50, 0])[0]) + Math.abs(at([300, 50, 0])[1]) - 1) < 0.01, "range/2 떨어진 점은 가장자리");
  assert.ok(at([100, 50, 50])[2] < mid[2], "빛(위)에 가까운 점의 깊이가 더 작다");
  assert.ok(at([100, 50, 700])[2] > 0 && at([100, 50, -700])[2] < 1, "range 의 두 배 안 높이는 깊이 범위 안");
});

test("지형: 땅이 있는 칸마다 위를 향한 삼각형 둘, 색은 평균 높이의 띠, side 가 있으면 땅이 끝나는 변에 옆면이 바깥을 향한다", () => {
  const flat = buildMesh({ cell: 10, heights: [[0, 0, null], [0, 0, 0], [30, 30, 30]], color: "#00ff00", bands: [{ above: 10, color: "#ffffff" }] });
  const n = MESH_VERTEX_FLOATS;
  assert.equal(flat.length / n / 3, 6, "땅이 있는 칸 3개 × 삼각형 2개 (null 이 낀 칸은 없다)");
  for (let i = 0; i < flat.length; i += n * 3) {
    const [a, b, c] = [0, 1, 2].map((k) => [...flat.subarray(i + k * n, i + (k + 1) * n)]);
    const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    assert.ok(e1[0] * e2[1] - e1[1] * e2[0] > 0 && a[5] > 0, "면과 법선이 위(+z)를 향한다");
    const mean = (a[2] + b[2] + c[2]) / 3;
    assert.deepEqual(a.slice(6, 9).map((v) => Math.round(v * 255)), mean >= 10 ? [255, 255, 255] : [0, 255, 0]);
  }
  const island = buildMesh({ cell: 10, heights: [[5, 5], [5, 5]], color: "#00ff00", side: { color: "#804000", to: -20 } });
  assert.equal(island.length / n / 3, 2 + 4 * 2, "윗면 2 + 네 변의 옆면 2씩");
  for (let i = n * 6; i < island.length; i += n) {
    const p = [...island.subarray(i, i + n)];
    assert.ok(p[2] === 5 || p[2] === -20);
    assert.ok(p[5] === 0 && (p[3] !== 0 ? Math.sign(p[3]) === Math.sign(p[0] - 5) : Math.sign(p[4]) === Math.sign(p[1] - 5)), `옆면 법선은 섬 바깥쪽: ${p}`);
  }
});

test("재질: 조각의 rough·metal 이 꼭짓점 끝 두 칸에 들어가고, 안 적으면 거칠기 1·금속성 0 (반사 없음)", () => {
  const ends = (part: SolidPart) => {
    const v = buildMesh({ solids: [part] });
    const seen = new Set<string>();
    for (let i = 0; i < v.length; i += MESH_VERTEX_FLOATS) seen.add(`${v[i + MESH_VERTEX_FLOATS - 2]},${v[i + MESH_VERTEX_FLOATS - 1]}`);
    return [...seen];
  };
  assert.deepEqual(ends({ shape: "box", size: [2, 2, 2], color: "#fff" }), ["1,0"]);
  assert.deepEqual(ends({ shape: "ball", size: [2, 2, 2], color: "#fff", rough: 0.25, metal: 0.5 }), ["0.25,0.5"]);
});
