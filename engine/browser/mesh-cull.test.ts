// 3D 입체 걸러 내기 테스트: 시야 안·걸친 것은 남기고, 눈 뒤·옆·먼 평면 밖은 뺀다.
import assert from "node:assert/strict";
import { test } from "node:test";
import { MESH_VERTEX_FLOATS } from "./mesh-build.ts";
import { boundOf, frustum } from "./mesh-cull.ts";
import type { View3d } from "../sim/camera.ts";

const view: View3d = { eye: [0, 0, 0], target: [100, 0, 0], fov: 60, light: { from: [0, 0, 1], color: "#fff", ambient: 0.5 } };
const unit = { x: 0, y: 0, z: 0, r: 1 };
const seen = frustum(view, 200, 100, 1000);
const at = (x: number, y: number, z: number, s = unit) => seen(s, x, y, z, 1, 0, 0, 0, 1);

test("걸러 내기: 앞에 있으면 보이고, 눈 뒤·시야 옆·위·먼 평면 너머는 뺀다", () => {
  assert.ok(at(50, 0, 0), "바로 앞");
  assert.ok(!at(-50, 0, 0), "눈 뒤");
  assert.ok(at(50, 55, 0), "가로 시야 안 (화면이 가로로 넓다)");
  assert.ok(!at(50, 200, 0), "가로 시야 밖");
  assert.ok(!at(50, 0, 60), "세로 시야 밖 (가로보다 좁다)");
  assert.ok(!at(1200, 0, 0), "먼 평면 너머");
});

test("걸러 내기: 시야 경계·눈에 걸친 큰 입체는 남긴다 (빠뜨리지 않는다)", () => {
  assert.ok(at(-0.5, 0, 0), "눈을 감싼 공");
  assert.ok(at(50, 75, 0, { x: 0, y: 0, z: 0, r: 20 }), "가장자리가 시야에 걸친 공");
  assert.ok(seen(unit, 50, 200, 0, 200, 0, 0, 0, 1), "배율로 커진 공");
});

test("걸러 내기: 공의 가운데는 배율·자세대로 옮긴다", () => {
  const off = { x: 0, y: 150, z: 0, r: 1 }; // 발에서 오른쪽으로 150 떨어진 몸
  assert.ok(!seen(off, 50, 0, 0, 1, 0, 0, 0, 1), "그대로면 시야 밖");
  const [s, c] = [Math.sin(Math.PI / 4), Math.cos(Math.PI / 4)]; // z 축으로 -90도: (0, 150) → (150, 0)
  assert.ok(seen(off, 50, 0, 0, 1, 0, 0, -s, c), "돌리면 앞");
  assert.ok(seen(off, 50, 0, 0, 0.2, 0, 0, 0, 1), "작게 하면 시야 안 (150 × 0.2 = 30)");
});

test("감싸는 공: 꼭짓점 상자의 가운데와 대각선 절반, 꼭짓점이 없으면 없음", () => {
  const v = new Float32Array(MESH_VERTEX_FLOATS * 2);
  v.set([0, 0, 0], 0);
  v.set([2, 4, 4], MESH_VERTEX_FLOATS);
  assert.deepEqual(boundOf([v]), { x: 1, y: 2, z: 2, r: 3 });
  assert.equal(boundOf([new Float32Array(0)]), undefined);
});

test("걸러 내기: 화면 흔들림(shift)으로 밀린 만큼 가장자리를 넓힌다", () => {
  const edge = (shift?: { x: number; y: number }) => frustum({ ...view, shift }, 200, 100, 1000)(unit, 50, 66, 0, 1, 0, 0, 0, 1);
  assert.ok(!edge(), "흔들림이 없으면 시야 밖");
  assert.ok(edge({ x: 40, y: 0 }), "크게 흔들리면 남긴다");
});
