// glTF 가져오기 테스트: .gltf → .glb 묶기, .glb 읽기(노드 순서·스킨·모프·애니메이션), 자세 계산(엔진 좌표·감는 순서), 조립의 models/.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parseGlb, type GltfModel } from "../engine/browser/gltf.ts";
import { clipTime, modelBounds, nodeMatrices, poseModel, RIG_SKIN_FLOATS, rigModel, rigPose, type PoseMore } from "../engine/browser/gltf-pose.ts";
import { MESH_VERTEX_FLOATS } from "../engine/browser/mesh-build.ts";
import { assembleGame } from "./assemble.ts";
import { gltfToGlb, makeGlb } from "./gltf-pack.ts";

const FLOAT = 5126, USHORT = 5123, UBYTE = 5121;

/** accessor 를 하나씩 쌓아 .gltf 의 buffers·bufferViews·accessors 를 만든다 */
function packer() {
  const chunks: Buffer[] = [], accessors: object[] = [], bufferViews: object[] = [];
  let length = 0;
  const add = (type: string, componentType: number, values: number[], extra: object = {}): number => {
    const each = componentType === FLOAT ? 4 : componentType === USHORT ? 2 : 1;
    const size = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[type] ?? 1;
    const b = Buffer.alloc(Math.ceil((values.length * each) / 4) * 4);
    values.forEach((v, i) => (componentType === FLOAT ? b.writeFloatLE(v, i * 4) : componentType === USHORT ? b.writeUInt16LE(v, i * 2) : b.writeUInt8(v, i)));
    bufferViews.push({ buffer: 0, byteOffset: length, byteLength: values.length * each });
    accessors.push({ bufferView: bufferViews.length - 1, componentType, count: values.length / size, type, ...extra });
    chunks.push(b);
    length += b.length;
    return accessors.length - 1;
  };
  return { add, accessors, bufferViews, bin: () => Buffer.concat(chunks) };
}

/** 뼈 둘(root, 그 위 1 에 tip)에 묶인 네모 (x 0~1, y 0~1). 아래 두 꼭짓점은 root, 위 두 꼭짓점은 tip 을 따른다. 클립 Lean: tip 이 1초 동안 +X 로 2 간다.
 *  노드는 일부러 자식(tip)을 부모(root)보다 앞에 적는다 */
function skinned() {
  const p = packer();
  const position = p.add("VEC3", FLOAT, [0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0]);
  const normal = p.add("VEC3", FLOAT, [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]);
  const uv = p.add("VEC2", FLOAT, [0, 1, 1, 1, 0, 0, 1, 0]);
  const joints = p.add("VEC4", UBYTE, [0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]);
  const weights = p.add("VEC4", FLOAT, [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]);
  const indices = p.add("SCALAR", USHORT, [0, 1, 2, 2, 1, 3]);
  const inverseBind = p.add("MAT4", FLOAT, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -1, 0, 1]);
  const times = p.add("SCALAR", FLOAT, [0, 1]);
  const moves = p.add("VEC3", FLOAT, [0, 1, 0, 2, 1, 0]);
  const json = {
    asset: { version: "2.0" },
    scene: 0,
    scenes: [{ nodes: [1, 2] }],
    nodes: [{ name: "tip", translation: [0, 1, 0] }, { name: "root", children: [0] }, { name: "body", mesh: 0, skin: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: position, NORMAL: normal, TEXCOORD_0: uv, JOINTS_0: joints, WEIGHTS_0: weights }, indices, material: 0 }] }],
    skins: [{ joints: [1, 0], inverseBindMatrices: inverseBind }],
    materials: [{ pbrMetallicRoughness: { baseColorFactor: [1, 0.5, 0, 1] } }],
    animations: [{ name: "Lean", channels: [{ sampler: 0, target: { node: 0, path: "translation" } }], samplers: [{ input: times, output: moves, interpolation: "LINEAR" }] }],
    accessors: p.accessors,
    bufferViews: p.bufferViews,
    buffers: [{ byteLength: p.bin().length }],
  };
  return { json, bin: p.bin() };
}

/** 세모 하나에 모프 타깃 하나 (모든 꼭짓점을 +Y 로 1). 클립 Grow: 가중치가 2초 동안 0 → 1 */
function morphed() {
  const p = packer();
  const position = p.add("VEC3", FLOAT, [0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const normal = p.add("VEC3", FLOAT, [0, 1, 0, 0, 1, 0, 0, 1, 0]);
  const target = p.add("VEC3", FLOAT, [0, 1, 0, 0, 1, 0, 0, 1, 0]);
  const times = p.add("SCALAR", FLOAT, [0, 2]);
  const weights = p.add("SCALAR", FLOAT, [0, 1]);
  const json = {
    asset: { version: "2.0" },
    nodes: [{ name: "tri", mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: position, NORMAL: normal }, targets: [{ POSITION: target }] }], weights: [0] }],
    animations: [{ name: "Grow", channels: [{ sampler: 0, target: { node: 0, path: "weights" } }], samplers: [{ input: times, output: weights }] }],
    accessors: p.accessors,
    bufferViews: p.bufferViews,
    buffers: [{ byteLength: p.bin().length }],
  };
  return { json, bin: p.bin() };
}

const round = (v: ArrayLike<number>, from: number, n: number) => Array.from({ length: n }, (_, i) => Math.round(v[from + i] * 1e4) / 1e4 + 0);
const spot = (v: Float32Array, i: number) => round(v, i * MESH_VERTEX_FLOATS, 3);

test("glb 읽기: 노드는 부모가 앞 번호가 되게 다시 세우고, 스킨·애니메이션의 노드 번호도 따라 바뀐다", () => {
  const { json, bin } = skinned();
  const m = parseGlb(makeGlb(json, bin));
  const names = m.nodes.map((n) => n.name);
  const root = names.indexOf("root"), tip = names.indexOf("tip");
  assert.ok(root < tip && m.nodes[tip].parent === root && m.nodes[root].parent === -1);
  assert.deepEqual(m.skins[0].joints, [root, tip]);
  assert.deepEqual(Object.keys(m.clips), ["Lean"]);
  assert.equal(m.clips.Lean.seconds, 1);
  assert.equal(m.clips.Lean.tracks[0].node, tip);
  // 재질 색: glTF 의 선형 값을 렌더러가 칠하는 sRGB 값으로 (0·1 은 그대로, 선형 0.5 는 sRGB 약 0.735)
  assert.deepEqual(m.materials[0].color.map((v) => Math.round(v * 1000) / 1000), [1, 0.735, 0, 1]);
  // 재질의 거칠기·금속성: glTF 기본은 둘 다 1, 범위 밖은 자르고, 그림이 적은 값(surface)이 모델 값을 대신한다
  assert.deepEqual([m.materials[0].rough, m.materials[0].metal], [1, 1]);
  const shiny = parseGlb(makeGlb({ ...json, materials: [{ pbrMetallicRoughness: { roughnessFactor: 0.25, metallicFactor: 7 } }] }, bin));
  assert.deepEqual([shiny.materials[0].rough, shiny.materials[0].metal], [0.25, 1]);
  const last = (v: Float32Array) => [...v.subarray(MESH_VERTEX_FLOATS - 2, MESH_VERTEX_FLOATS)];
  assert.deepEqual(last(poseModel(shiny, 1)[0].vertices), [0.25, 1]);
  assert.deepEqual(last(poseModel(shiny, 1, undefined, 0, undefined, { rough: 0.5 })[0].vertices), [0.5, 1]);
  const prim = m.meshes[0].primitives[0];
  assert.deepEqual([...prim.indices], [0, 1, 2, 2, 1, 3]);
  assert.deepEqual([...(prim.joints ?? [])].slice(8, 12), [1, 0, 0, 0]);
});

test("자세: 쉬는 자세는 glTF (X, Y, Z) 를 엔진 (Z, -X, Y) 로 옮기고 배율을 곱하며, 삼각형은 감는 순서를 바꿔 면이 법선 쪽을 향한다", () => {
  const { json, bin } = skinned();
  const [part] = poseModel(parseGlb(makeGlb(json, bin)), 10);
  assert.equal(part.vertices.length, 4 * MESH_VERTEX_FLOATS);
  assert.deepEqual([0, 1, 2, 3].map((i) => spot(part.vertices, i)), [[0, 0, 0], [0, -10, 0], [0, 0, 10], [0, -10, 10]]);
  assert.deepEqual(round(part.vertices, 3, 3), [1, 0, 0], "glTF 의 +Z 법선은 엔진의 +x (앞)");
  assert.deepEqual(round(part.vertices, 6, 5), [1, 0.7354, 0, 0, 1], "재질 바탕색 (선형 0.5 → sRGB) 과 UV");
  assert.deepEqual([...part.indices], [0, 2, 1, 2, 3, 1]);
  const [a, b, c] = [0, 1, 2].map((k) => spot(part.vertices, part.indices[k]));
  const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  assert.ok(e1[1] * e2[2] - e1[2] * e2[1] > 0, "(b − a) × (c − a) 가 법선(+x) 쪽");
});

test("자세: 뼈 애니메이션은 그 뼈에 묶인 꼭짓점만 옮기고, 클립 시간은 loop 면 돌고 아니면 끝에서 멈춘다", () => {
  const { json, bin } = skinned();
  const m = parseGlb(makeGlb(json, bin));
  const at = (seconds: number) => poseModel(m, 1, m.clips.Lean, seconds)[0].vertices;
  assert.deepEqual(spot(at(0.5), 0), [0, 0, 0], "root 에 묶인 아래 꼭짓점은 그대로");
  assert.deepEqual(spot(at(0.5), 2), [0, -1, 1], "tip 이 +X 로 1 → 엔진 -y 로 1");
  assert.deepEqual(spot(at(1), 3), [0, -3, 1]);
  assert.ok(Math.abs(clipTime(m.clips.Lean, 2.25, true) - 0.25) < 1e-9);
  assert.equal(clipTime(m.clips.Lean, 2.25, false), 1);
  assert.equal(clipTime(m.clips.Lean, -1, false), 0);
});

test("자세: 앞 클립에서 넘어가는 중(from)이면 mix 0 은 앞 자세, 1 은 새 자세, 그 사이는 뼈의 자리를 섞는다", () => {
  const { json, bin } = skinned();
  const m = parseGlb(makeGlb(json, bin));
  const blended = (mix: number) => spot(poseModel(m, 1, m.clips.Lean, 1, { from: { clip: m.clips.Lean, seconds: 0, mix } })[0].vertices, 3);
  assert.deepEqual(blended(0), spot(poseModel(m, 1, m.clips.Lean, 0)[0].vertices, 3));
  assert.deepEqual(blended(1), [0, -3, 1]);
  const half = blended(0.5), from = blended(0);
  assert.ok(Math.abs(half[1] - (from[1] - 3) / 2) < 1e-6, `가운데: ${half} (앞 ${from})`);
});

test("자세: 모프 타깃은 가중치만큼 꼭짓점을 옮기고, 클립이 없으면 메시의 기본 가중치를 쓴다. 재질이 없으면 흰색", () => {
  const { json, bin } = morphed();
  const m = parseGlb(makeGlb(json, bin));
  assert.deepEqual(spot(poseModel(m, 1)[0].vertices, 0), [0, 0, 0]);
  const half = poseModel(m, 1, m.clips.Grow, 1)[0].vertices;
  assert.deepEqual([0, 1, 2].map((i) => spot(half, i)), [[0, 0, 0.5], [0, -1, 0.5], [1, 0, 0.5]]);
  assert.deepEqual(round(half, 6, 3), [1, 1, 1]);
  assert.deepEqual([...poseModel(m, 1)[0].indices], [0, 2, 1], "indices 가 없으면 꼭짓점 순서대로");
  assert.deepEqual(modelBounds(m).map((v) => v + 0), [0, -1, 0, 1, 0, 0]);
});

test("glb 읽기: 꼭짓점 색(COLOR_0)도 선형 rgb 를 sRGB 로 바꾸고 알파는 그대로, rgb 만 있으면 알파 1", () => {
  const { json } = morphed(), p = packer();
  const position = p.add("VEC3", FLOAT, [0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const rgba = p.add("VEC4", FLOAT, [0.5, 0, 1, 0.5, 0.5, 0, 1, 0.5, 0.5, 0, 1, 0.5]);
  const rgb = p.add("VEC3", FLOAT, [0.5, 0, 1, 0.5, 0, 1, 0.5, 0, 1]);
  const part = (color: number) => ({ attributes: { POSITION: position, COLOR_0: color } });
  const g = { ...json, meshes: [{ primitives: [part(rgba), part(rgb)] }], animations: [], accessors: p.accessors, bufferViews: p.bufferViews, buffers: [{ byteLength: p.bin().length }] };
  const [a, b] = parseGlb(makeGlb(g, p.bin())).meshes[0].primitives;
  assert.deepEqual(round(a.colors ?? [], 0, 4), [0.7354, 0, 1, 0.5]);
  assert.deepEqual(round(b.colors ?? [], 4, 4), [0.7354, 0, 1, 1]);
});

test("glb 읽기: glb 가 아닌 바이트·지원하지 않는 형식은 까닭을 알리며 던진다", () => {
  assert.throws(() => parseGlb(new Uint8Array(32)), /glb 파일이 아니다/);
  const { json, bin } = morphed();
  const lines = { ...json, meshes: [{ primitives: [{ ...json.meshes[0].primitives[0], mode: 1 }] }] };
  assert.throws(() => parseGlb(makeGlb(lines, bin)), /삼각형/);
  const sparse = { ...json, accessors: json.accessors.map((a, i) => (i === 0 ? { ...a, sparse: {} } : a)) };
  assert.throws(() => parseGlb(makeGlb(sparse, bin)), /sparse/);
});

test("glb 읽기: 모르는 필수 확장·둘째 UV 텍스처·없는 노드를 가리키는 애니메이션은 던지고, 씬 밖 노드의 메시는 그리지 않는다", () => {
  const { json, bin } = morphed();
  assert.throws(() => parseGlb(makeGlb({ ...json, extensionsRequired: ["KHR_draco_mesh_compression"] }, bin)), /지원하지 않는 확장 KHR_draco_mesh_compression/);
  assert.equal(parseGlb(makeGlb({ ...json, extensionsRequired: ["KHR_mesh_quantization"] }, bin)).meshes.length, 1);
  assert.throws(() => parseGlb(makeGlb({ ...json, materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0, texCoord: 1 } } }] }, bin)), /TEXCOORD_0/);
  const lost = { ...json, animations: [{ ...json.animations[0], channels: [{ sampler: 0, target: { node: 7, path: "weights" } }] }] };
  assert.throws(() => parseGlb(makeGlb(lost, bin)), /없는 노드 7/);
  const spare = { ...json, nodes: [{ name: "tri", mesh: 0 }, { name: "spare", mesh: 0 }, { name: "group", children: [0] }], scene: 0, scenes: [{ nodes: [2] }] };
  assert.equal(poseModel(parseGlb(makeGlb(spare, bin)), 1).length, 1);
  assert.equal(poseModel(parseGlb(makeGlb({ ...spare, scenes: undefined }, bin)), 1).length, 2, "씬이 없으면 모든 노드");
});

test("자세: 거울처럼 뒤집는 노드의 삼각형은 감는 순서를 한 번 더 바꿔 면이 바깥을 향하게 둔다", () => {
  const { json, bin } = morphed();
  const face = (scale: number[]) => {
    const [part] = poseModel(parseGlb(makeGlb({ ...json, nodes: [{ name: "tri", mesh: 0, scale }] }, bin)), 1);
    const [a, b, c] = [0, 1, 2].map((k) => spot(part.vertices, part.indices[k]));
    const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    return Math.sign(e1[0] * e2[1] - e1[1] * e2[0]); // 면이 향하는 쪽의 z
  };
  // 이 세모는 glTF 에서 반시계로 보면 -Y 를 향한다 = 엔진 -z. x 를 뒤집어도 면은 같은 쪽을 향해야 한다
  assert.equal(face([1, 1, 1]), -1);
  assert.equal(face([-1, 1, 1]), -1);
  assert.equal(face([-1, -1, 1]), 1, "y 까지 뒤집으면 면도 +z 로");
});

/** rigModel·rigPose 의 결과를 GPU 셰이더와 같은 식으로 옮겨 (행렬을 가중치로 섞는다) poseModel 과 견준다. 돌려주는 값은 가장 큰 자리 차이와 감싸는 공 밖으로 나간 거리 */
function rigGap(m: GltfModel, scale: number, clip: string | undefined, seconds: number, more?: PoseMore) {
  const rig = rigModel(m, { rough: 0.5 });
  assert.ok(rig);
  const out = new Float32Array(16 + rig.count * 16), at = 16;
  const bound = rigPose(m, rig, scale, clip ? m.clips[clip] : undefined, seconds, more, out, at);
  const cpu = poseModel(m, scale, clip ? m.clips[clip] : undefined, seconds, more, { rough: 0.5 });
  assert.equal(rig.parts.length, cpu.length);
  let gap = 0, outside = 0;
  rig.parts.forEach((part, i) => {
    assert.deepEqual([...part.indices], [...cpu[i].indices], "삼각형 번호");
    for (let v = 0; v * MESH_VERTEX_FLOATS < part.vertices.length; v++) {
      const o = v * MESH_VERTEX_FLOATS, k = v * RIG_SKIN_FLOATS, mtx = new Float64Array(16);
      for (let c = 0; c < 4; c++) for (let e = 0; e < 16; e++) mtx[e] += out[at + part.skin[k + c] * 16 + e] * part.skin[k + 4 + c];
      const [x, y, z] = [part.vertices[o], part.vertices[o + 1], part.vertices[o + 2]], [nx, ny, nz] = [part.vertices[o + 3], part.vertices[o + 4], part.vertices[o + 5]];
      const pos = [0, 1, 2].map((r) => mtx[r] * x + mtx[4 + r] * y + mtx[8 + r] * z + mtx[12 + r]);
      const nor = [0, 1, 2].map((r) => mtx[r] * nx + mtx[4 + r] * ny + mtx[8 + r] * nz), len = Math.hypot(nor[0], nor[1], nor[2]) || 1;
      for (let r = 0; r < 3; r++) gap = Math.max(gap, Math.abs(pos[r] - cpu[i].vertices[o + r]), Math.abs(nor[r] / len - cpu[i].vertices[o + 3 + r]));
      for (let r = 6; r < MESH_VERTEX_FLOATS; r++) assert.equal(part.vertices[o + r], cpu[i].vertices[o + r], "색·UV·재질은 그대로");
      if (bound) outside = Math.max(outside, Math.hypot(pos[0] - bound.x, pos[1] - bound.y, pos[2] - bound.z) - bound.r);
    }
  });
  return { gap, outside, bound, count: rig.count };
}

test("뼈대로 옮기기 (GPU): rigModel 의 꼭짓점을 rigPose 의 행렬로 옮기면 poseModel 과 같고, 감싸는 공이 모든 꼭짓점을 덮는다", () => {
  const lean = parseGlb(makeGlb(skinned().json, skinned().bin));
  for (const [seconds, from] of [[0, undefined], [0.5, undefined], [1, { from: { clip: lean.clips.Lean, seconds: 0, mix: 0.25 } }]] as const) {
    const { gap, outside, count } = rigGap(lean, 3, "Lean", seconds, from);
    assert.ok(gap < 1e-5 && outside < 1e-5, `${seconds} 초: 차이 ${gap}, 공 밖 ${outside}`);
    assert.equal(count, 3, "메시 노드 1 + 뼈 2");
  }
  // 뼈에 묶이지 않은 조각은 제 노드의 행렬 하나로 옮긴다 (거울처럼 뒤집는 노드도)
  const { json, bin } = morphed();
  const plain = { ...json, meshes: [{ primitives: [{ attributes: json.meshes[0].primitives[0].attributes }] }], animations: undefined };
  for (const scale of [[1, 1, 1], [-1, 2, 1]]) assert.ok(rigGap(parseGlb(makeGlb({ ...plain, nodes: [{ name: "tri", mesh: 0, scale, translation: [1, 2, 3] }] }, bin)), 2, undefined, 0).gap < 1e-5);
  assert.equal(rigModel(parseGlb(makeGlb(json, bin))), undefined, "모프 타깃이 있는 모델은 poseModel 로 옮긴다");
});

test("자세: 겹친 클립(layer)은 그 뼈와 아래만 mix 만큼 덮는다", () => {
  const { json, bin } = skinned();
  const m = parseGlb(makeGlb(json, bin)), tip = m.nodes.findIndex((n) => n.name === "tip"), root = m.nodes.findIndex((n) => n.name === "root");
  const over = (bone: number, mix: number) => spot(poseModel(m, 1, undefined, 0, { layer: { clip: m.clips.Lean, seconds: 1, bone, mix } })[0].vertices, 3);
  assert.deepEqual(over(tip, 1), [0, -3, 1], "tip 은 Lean 1초 자세");
  assert.deepEqual(over(tip, 0), spot(poseModel(m, 1)[0].vertices, 3), "mix 0 은 그대로");
  assert.ok(Math.abs(over(tip, 0.5)[1] + 2) < 1e-6, "가운데는 반만");
  assert.deepEqual(over(root, 1), [0, -3, 1], "root 를 고르면 그 아래 tip 도 덮는다");
  assert.deepEqual(spot(poseModel(m, 1, undefined, 0, { layer: { clip: m.clips.Lean, seconds: 1, bone: tip, mix: 1 } })[0].vertices, 0), [0, 0, 0], "root 에 묶인 꼭짓점은 그대로");
});

test("자세: 샘플 기사가 걸으며 상체만 아이템 쓰기를 겹치면 다리는 걷는 자세 그대로다", () => {
  const b = readFileSync("games/sample/cinder-oath/models/knight.glb"), m = parseGlb(new Uint8Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)));
  const bone = (name: string) => m.nodes.findIndex((n) => n.name === name), chest = bone("chest");
  const walk = nodeMatrices(m, m.clips.Walking_A, 0.4).global;
  const both = (mix: number) => nodeMatrices(m, m.clips.Walking_A, 0.4, { layer: { clip: m.clips.Use_Item, seconds: 0.5, bone: chest, mix } }).global;
  const node = (g: Float32Array, name: string) => [...g.subarray(bone(name) * 16, bone(name) * 16 + 16)];
  for (const leg of ["foot.l", "lowerleg.r", "hips", "spine"]) assert.deepEqual(node(both(1), leg), node(walk, leg), `${leg} 은 걷는 자세`);
  assert.deepEqual(node(both(0), "hand.r"), node(walk, "hand.r"));
  const hand = node(both(1), "hand.r"), was = node(walk, "hand.r");
  assert.ok(Math.hypot(hand[12] - was[12], hand[13] - was[13], hand[14] - was[14]) > 0.05, "손은 아이템 쓰기 자세로 옮겨 간다");
});

test("발 맞추기 (IK): 비탈만큼 발을 올리고 내리며, 몸은 가장 낮은 발만큼 내려앉고, 뼈 길이와 발 방향은 그대로다", () => {
  const b = readFileSync("games/sample/cinder-oath/models/knight.glb"), m = parseGlb(new Uint8Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)));
  const bone = (name: string) => m.nodes.findIndex((n) => n.name === name);
  const feet = [bone("foot.l"), bone("foot.r")];
  const at = (g: Float32Array, i: number) => [g[i * 16 + 12], g[i * 16 + 13], g[i * 16 + 14]];
  const gap = (a: number[], c: number[]) => Math.hypot(a[0] - c[0], a[1] - c[1], a[2] - c[2]);
  for (const [clip, seconds, forward, side] of [["Idle_A", 0.3, 0, 0.4], ["Walking_A", 0.2, 0.35, -0.15], ["Walking_A", 0.7, -0.3, 0.25], ["Walking_A", 0.4, 0.4, 0], ["Walking_A", 0.4, 0.6, 0.3]] as const) {
    const flat = nodeMatrices(m, m.clips[clip], seconds).global, slope = nodeMatrices(m, m.clips[clip], seconds, { feet: { bones: feet, forward, side } }).global;
    // glTF 좌표: 엔진 앞 x = Z, 엔진 y = -X 라 땅이 오르는 높이는 forward·Z − side·X
    const lifts = feet.map((f) => forward * at(flat, f)[2] - side * at(flat, f)[0]);
    assert.ok(Math.max(...lifts) - Math.min(...lifts) > 0.02, `${clip}: 두 발의 높이가 달라야 시험이 된다 (${lifts})`);
    feet.forEach((f, k) => {
      const want = at(flat, f);
      want[1] += lifts[k];
      assert.ok(gap(at(slope, f), want) < 1e-4, `${clip}: 발 ${k} 가 땅에 (${at(slope, f)} ≠ ${want})`);
      for (let e = 0; e < 11; e++) if (e % 4 !== 3) assert.ok(Math.abs(slope[f * 16 + e] - flat[f * 16 + e]) < 1e-4, `${clip}: 발 방향은 그대로`);
      const knee = m.nodes[f].parent, hip = m.nodes[knee].parent;
      assert.ok(Math.abs(gap(at(slope, knee), at(slope, hip)) - gap(at(flat, knee), at(flat, hip))) < 1e-4, "넓적다리 길이");
      assert.ok(Math.abs(gap(at(slope, f), at(slope, knee)) - gap(at(flat, f), at(flat, knee))) < 1e-4, "정강이 길이");
      // 무릎은 처음 굽던 쪽으로 굽는다: 엉덩이→무릎 × 엉덩이→발 의 옆(X) 성분 부호가 처음과 같다 (반대면 무릎이 뒤로 꺾인 것)
      const bent = (g: Float32Array) => {
        const h = at(g, hip), kn = at(g, knee), ft = at(g, f);
        return (kn[1] - h[1]) * (ft[2] - h[2]) - (kn[2] - h[2]) * (ft[1] - h[1]);
      };
      if (Math.abs(bent(flat)) > 1e-3) assert.ok(Math.sign(bent(slope)) === Math.sign(bent(flat)), `${clip} ${seconds}: 무릎 ${k} 이 뒤로 꺾였다 (${bent(flat)} → ${bent(slope)})`);
    });
    const drop = Math.min(0, ...lifts), hips = bone("hips");
    assert.ok(Math.abs(at(slope, hips)[1] - at(flat, hips)[1] - drop) < 1e-5, `${clip}: 엉덩이는 가장 낮은 발만큼 내려간다`);
    assert.ok(gap(at(slope, bone("head")), at(flat, bone("head"))) - Math.abs(drop) < 1e-5, "상체는 그만큼만 옮겨 간다");
  }
  assert.deepEqual(nodeMatrices(m, m.clips.Idle_A, 0.3, { feet: { bones: feet, forward: 0, side: 0 } }).global, nodeMatrices(m, m.clips.Idle_A, 0.3).global, "평평하면 그대로");
});

test("뼈대로 옮기기 (GPU): 샘플 게임의 움직이는 모델도 CPU 자세와 같다", () => {
  for (const [file, clip] of [["games/sample/hookwing/models/walker_a.glb", "walk"], ["games/sample/cinder-oath/models/knight.glb", "Running_A"]]) {
    const b = readFileSync(file), m = parseGlb(new Uint8Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)));
    for (const seconds of [0, 0.31]) {
      const { gap, outside, bound } = rigGap(m, 20, clip, seconds, { from: { clip: m.clips[Object.keys(m.clips)[1]], seconds: 0.2, mix: 0.6 } });
      assert.ok(gap < 2e-3 && outside < 1e-3 && bound, `${file} ${seconds} 초: 차이 ${gap}, 공 밖 ${outside}`);
    }
  }
});

test(".gltf 묶기: 옆 파일(.bin·그림)과 data URI 를 BIN 하나로 모으고 그림은 bufferView 로 바꾼다", () => {
  const { json, bin } = skinned();
  const image = Uint8Array.from([137, 80, 78, 71, 1, 2, 3]);
  const asked: string[] = [];
  const glb = gltfToGlb({ ...json, buffers: [{ uri: "body.bin", byteLength: bin.length }], images: [{ uri: "skin%20a.png" }, { uri: `data:image/jpeg;base64,${Buffer.from(image).toString("base64")}` }] }, (uri) => {
    asked.push(uri);
    return uri === "body.bin" ? new Uint8Array(bin) : image;
  });
  assert.deepEqual(asked, ["body.bin", "skin a.png"]);
  const m = parseGlb(glb);
  assert.deepEqual(m.images.map((i) => [i.mime, [...i.bytes]]), [["image/png", [...image]], ["image/jpeg", [...image]]]);
  assert.deepEqual(spot(poseModel(m, 1)[0].vertices, 3), [0, -1, 1]);
  assert.throws(() => gltfToGlb({ ...json, buffers: [{ byteLength: 4 }] }, () => new Uint8Array(4)), /buffers\[0\]: uri 가 없다/);
});

function fixture(files: Record<string, string | Uint8Array>): string {
  const root = mkdtempSync(join(tmpdir(), "arona-gltf-"));
  for (const [p, body] of Object.entries(files)) {
    mkdirSync(join(root, p, ".."), { recursive: true });
    writeFileSync(join(root, p), body);
  }
  return root;
}

test("models/<이름>.glb·.gltf: 정의의 models 에 .glb data URI·클립 길이·쉬는 자세 크기로 들어간다", () => {
  const a = skinned(), b = morphed();
  const glb = makeGlb(a.json, a.bin);
  const root = fixture({
    "game.json": JSON.stringify({ schemaVersion: 1, id: "x", sprites: { hero: { model: "hero" }, leaf: { model: "leaf", scale: 2 } } }),
    "models/hero.glb": glb,
    "models/leaf.gltf": JSON.stringify({ ...b.json, buffers: [{ uri: "leaf.bin", byteLength: b.bin.length }] }),
    "models/leaf.bin": b.bin,
  });
  try {
    const { def, errors } = assembleGame(root);
    assert.deepEqual(errors, []);
    const models = def.models as Record<string, { src: string; clips: Record<string, number>; size: number[] }>;
    assert.equal(models.hero.src, `data:model/gltf-binary;base64,${Buffer.from(glb).toString("base64")}`);
    assert.deepEqual([models.hero.clips, models.hero.size], [{ Lean: 1 }, [0, 1, 1]]);
    assert.deepEqual([models.leaf.clips, models.leaf.size], [{ Grow: 2 }, [1, 1, 0]]);
    assert.deepEqual(parseGlb(Uint8Array.from(Buffer.from(models.leaf.src.split(",")[1], "base64"))).meshes[0].weights, [0], ".gltf 는 .glb 로 묶여 들어간다");
  } finally {
    rmSync(root, { recursive: true });
  }
});

test("models/: 읽지 못하는 모델·없는 모델·쓰지 않는 모델·다른 파일·없는 옆 파일·game.json 에 직접 쓴 models 는 오류", () => {
  const a = skinned(), b = morphed();
  const root = fixture({
    "game.json": JSON.stringify({ schemaVersion: 1, id: "x", models: {}, sprites: { a: { model: "gone" }, b: { model: "broken" }, c: { model: "lost" } } }),
    "models/broken.glb": "not a glb",
    "models/spare.glb": makeGlb(a.json, a.bin),
    "models/lost.gltf": JSON.stringify({ ...b.json, buffers: [{ uri: "nowhere.bin", byteLength: b.bin.length }] }),
    "models/notes.txt": "",
    "models/orphan.bin": "",
  });
  try {
    const errs = assembleGame(root).errors.join("\n");
    assert.match(errs, /game\.json: models 는 직접 쓰지 않는다/);
    assert.match(errs, /models\/broken\.glb: 모델을 읽지 못했다 \(glb 파일이 아니다/);
    assert.match(errs, /models\/lost\.gltf: 모델을 읽지 못했다 \("nowhere\.bin" 가 models\/ 에 없다/);
    assert.match(errs, /models\/notes\.txt: models\/ 에는 <이름>\.glb/);
    assert.match(errs, /sprites\.a\.model "gone": .*models\/gone\.glb 가 없다/);
    assert.match(errs, /models\/orphan\.bin: 어느 \.gltf 도 가리키지 않는 파일/);
    assert.match(errs, /models\/spare: 어느 스프라이트도 쓰지 않는 모델/);
    assert.equal((errs.match(/broken/g) ?? []).length, 1, "읽지 못한 모델은 한 번만 알린다");
  } finally {
    rmSync(root, { recursive: true });
  }
});
