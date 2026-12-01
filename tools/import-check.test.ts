// 가져오기 검증기: 깨진 값·범위 밖 번호·거꾸로 가는 시간·상한 넘는 삼각형과 텍스처를 잡고, 멀쩡한 모델은 통과시킨다.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { GltfModel, GltfPrimitive } from "../engine/browser/gltf.ts";
import { IMPORT_LIMITS, imageSize, modelErrors, pictureErrors } from "./import-check.ts";

/** w×h PNG 머리 (서명 + IHDR) */
const png = (w: number, h: number) => {
  const b = new Uint8Array(33);
  const v = new DataView(b.buffer);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  v.setUint32(8, 13);
  b.set([0x49, 0x48, 0x44, 0x52], 12);
  v.setUint32(16, w);
  v.setUint32(20, h);
  return b;
};
/** w×h JPEG 머리 (SOI, APP0 조각 하나, SOF0) */
const jpeg = (w: number, h: number) => {
  const b = new Uint8Array(2 + 6 + 11);
  const v = new DataView(b.buffer);
  b.set([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0, 0, 0xff, 0xc0, 0x00, 0x11, 8]);
  v.setUint16(13, h);
  v.setUint16(15, w);
  return b;
};

const prim = (over: Partial<GltfPrimitive> = {}): GltfPrimitive => ({
  positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
  normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
  indices: new Uint32Array([0, 1, 2]),
  material: 0,
  targets: [],
  ...over,
});
const model = (p: GltfPrimitive, over: Partial<GltfModel> = {}): GltfModel => ({ nodes: [], meshes: [{ primitives: [p], weights: [] }], skins: [], materials: [], images: [], clips: {}, ...over });
const track = (times: number[], values: number[]) => ({ node: 0, path: "t" as const, times: new Float32Array(times), values: new Float32Array(values), size: 3, step: false });

test("가져오기: PNG·JPEG 머리에서 크기를 읽고, 모르는 바이트는 undefined", () => {
  assert.deepEqual(imageSize(png(300, 20)), [300, 20]);
  assert.deepEqual(imageSize(jpeg(640, 480)), [640, 480]);
  assert.equal(imageSize(new Uint8Array([1, 2, 3, 4, 5])), undefined);
});

test("가져오기: 멀쩡한 모델·그림은 오류가 없다", () => {
  const clean = model(prim(), { images: [{ mime: "image/png", bytes: png(1024, 1024) }], clips: { walk: { seconds: 1, tracks: [track([0, 1], [0, 0, 0, 1, 0, 0])] } } });
  assert.deepEqual(modelErrors(clean, 1000), []);
  assert.deepEqual(pictureErrors(png(IMPORT_LIMITS.textureSide - 2, 58)), [], "아틀라스 둘레 2px 를 빼고 한 변 상한까지");
});

test("가져오기: 숫자가 아닌 자리·범위 밖 삼각형 번호·3 의 배수가 아닌 번호 수를 잡는다", () => {
  const errs = modelErrors(model(prim({ positions: new Float32Array([0, Number.NaN, 0, 1, 0, 0, 0, 1, 0]), indices: new Uint32Array([0, 1, 5, 2]) })), 1000);
  assert.equal(errs.length, 3, errs.join("\n"));
  assert.match(errs[0], /POSITION: 숫자가 아닌/);
  assert.match(errs[1], /3 의 배수가 아니다/);
  assert.match(errs[2], /삼각형 번호 5 가 꼭짓점 수 3/);
});

test("가져오기: 거꾸로 가는 키 시간·숫자가 아닌 애니메이션 값을 잡는다", () => {
  const clips = { a: { seconds: 1, tracks: [track([0, 1, 0.5], new Array(9).fill(0)), track([0, 1], [0, 0, 0, Number.POSITIVE_INFINITY, 0, 0])] } };
  assert.deepEqual(modelErrors(model(prim(), { clips }), 1000), ['애니메이션 "a" 트랙 0: 키 시간이 거꾸로 간다', '애니메이션 "a" 트랙 1: 숫자가 아닌 값이 있다']);
});

test("가져오기: 삼각형 수·파일 크기·텍스처 한 변 상한을 넘으면 잡는다", () => {
  const n = IMPORT_LIMITS.modelTriangles + 1;
  const big = model(prim({ indices: new Uint32Array(n * 3) }), { images: [{ mime: "image/jpeg", bytes: jpeg(IMPORT_LIMITS.textureSide + 1, 16) }] });
  const errs = modelErrors(big, IMPORT_LIMITS.modelBytes + 1);
  assert.equal(errs.length, 3, errs.join("\n"));
  assert.match(errs[0], new RegExp(`삼각형 ${n}개`));
  assert.match(errs[1], /파일 .* 상한/);
  assert.match(errs[2], /images\[0\] \(image\/jpeg\): 8193×16/);
  assert.match(pictureErrors(png(16, IMPORT_LIMITS.textureSide - 1))[0], /한 변 상한 8190px/);
  assert.match(pictureErrors(png(0, 10))[0], /크기가 0/);
});
