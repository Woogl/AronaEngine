// glTF 모델의 자세 잡기 (렌더 전용): 애니메이션 클립의 시간 t 에서 노드 행렬을 구한다. 움직이는 모델은 꼭짓점을 한 번만 올리고 자세마다 행렬만 내어 GPU 가 옮기고 (rigModel·rigPose), 쉬는 자세와 모프 타깃이 있는 모델은 CPU 에서 꼭짓점을 옮긴다 (poseModel).
// 좌표 바꾸기: glTF (X 오른쪽, Y 위, Z 앞, 오른손) → 엔진 (x 앞, y 오른쪽의 반대, z 위, 왼손) 은 (x, y, z) = (Z, -X, Y). 그래서 모델의 앞(+Z)이 엔진의 앞(+x)이 된다.
// 상태·해시와 무관하다 (그리기만): sim 은 클립 이름과 시간만 정한다.
import type { GltfClip, GltfModel, GltfTrack } from "./gltf.ts";
import { MESH_VERTEX_FLOATS } from "./mesh-build.ts";
import type { Sphere } from "./mesh-cull.ts";
import { clamp } from "../sim/math.ts";

type Mat = Float32Array; // 4x4 열 우선

function trs(t: ArrayLike<number>, r: ArrayLike<number>, s: ArrayLike<number>, out: Mat) {
  const [x, y, z, w] = [r[0], r[1], r[2], r[3]];
  const xx = x * x, yy = y * y, zz = z * z, xy = x * y, xz = x * z, yz = y * z, wx = w * x, wy = w * y, wz = w * z;
  out[0] = (1 - 2 * (yy + zz)) * s[0];
  out[1] = 2 * (xy + wz) * s[0];
  out[2] = 2 * (xz - wy) * s[0];
  out[4] = 2 * (xy - wz) * s[1];
  out[5] = (1 - 2 * (xx + zz)) * s[1];
  out[6] = 2 * (yz + wx) * s[1];
  out[8] = 2 * (xz + wy) * s[2];
  out[9] = 2 * (yz - wx) * s[2];
  out[10] = (1 - 2 * (xx + yy)) * s[2];
  out[12] = t[0];
  out[13] = t[1];
  out[14] = t[2];
  out[3] = out[7] = out[11] = 0;
  out[15] = 1;
}

/** out = a × b (아핀: 마지막 행은 0 0 0 1) */
function mul(a: ArrayLike<number>, ao: number, b: ArrayLike<number>, bo: number, out: Mat, oo: number) {
  for (let c = 0; c < 4; c++) {
    const b0 = b[bo + c * 4], b1 = b[bo + c * 4 + 1], b2 = b[bo + c * 4 + 2], b3 = b[bo + c * 4 + 3];
    for (let r = 0; r < 3; r++) out[oo + c * 4 + r] = a[ao + r] * b0 + a[ao + 4 + r] * b1 + a[ao + 8 + r] * b2 + a[ao + 12 + r] * b3;
    out[oo + c * 4 + 3] = c === 3 ? 1 : 0;
  }
}

/** 트랙의 시간 t 값 (size 개). 키 사이는 직선 (돌리기는 가까운 쪽으로 섞어 길이를 1 로), STEP 은 앞 키 */
function sample(tr: GltfTrack, t: number, out: number[]) {
  const n = tr.times.length;
  let i = 0;
  while (i < n - 1 && tr.times[i + 1] <= t) i++;
  const j = Math.min(n - 1, i + 1);
  const span = tr.times[j] - tr.times[i];
  const k = tr.step || span <= 0 ? 0 : clamp((t - tr.times[i]) / span, 0, 1);
  const a = i * tr.size, b = j * tr.size;
  let sign = 1;
  if (tr.path === "r") {
    let d = 0;
    for (let c = 0; c < 4; c++) d += tr.values[a + c] * tr.values[b + c];
    if (d < 0) sign = -1;
  }
  for (let c = 0; c < tr.size; c++) out[c] = tr.values[a + c] * (1 - k) + tr.values[b + c] * k * sign;
  if (tr.path === "r") {
    const len = Math.hypot(out[0], out[1], out[2], out[3]) || 1;
    for (let c = 0; c < 4; c++) out[c] /= len;
  }
}

/** 클립 안의 시간: loop 면 길이로 나눈 나머지, 아니면 끝에서 멈춘다 */
export function clipTime(clip: GltfClip, seconds: number, loop: boolean): number {
  if (clip.seconds <= 0) return 0;
  return loop ? ((seconds % clip.seconds) + clip.seconds) % clip.seconds : clamp(seconds, 0, clip.seconds);
}

/** 그릴 조각 하나: 꼭짓점 (MESH_VERTEX_FLOATS 씩: 자리·법선·색·UV·거칠기·금속성, 엔진 좌표), 삼각형 번호, 재질 */
export interface PosedPart {
  vertices: Float32Array;
  indices: Uint32Array;
  material: number;
}

/** 노드마다의 자리·돌리기·배율과 모프 가중치: 쉬는 자세에 clip 의 seconds 초 값을 덮는다 */
function nodePose(m: GltfModel, clip: GltfClip | undefined, seconds: number) {
  const n = m.nodes.length;
  const t = m.nodes.map((x) => [...x.t]), r = m.nodes.map((x) => [...x.r]), s = m.nodes.map((x) => [...x.s]);
  const morph = new Map<number, number[]>();
  for (const tr of clip?.tracks ?? []) {
    if (tr.node < 0 || tr.node >= n) continue;
    if (tr.path === "w") {
      const w = new Array<number>(tr.size).fill(0);
      sample(tr, seconds, w);
      morph.set(tr.node, w);
    } else sample(tr, seconds, tr.path === "t" ? t[tr.node] : tr.path === "r" ? r[tr.node] : s[tr.node]);
  }
  return { t, r, s, morph };
}

/** 앞 클립에서 넘어가는 중: 앞 자세(from)를 mix 만큼 이 자세(to)로 섞어 to 에 쓴다 (자리·배율·모프는 직선, 돌리기는 가까운 쪽으로 섞어 길이 1) */
function mixPose(m: GltfModel, to: ReturnType<typeof nodePose>, from: ReturnType<typeof nodePose>, mix: number) {
  const a = 1 - mix;
  for (let i = 0; i < m.nodes.length; i++) {
    for (let c = 0; c < 3; c++) (to.t[i][c] = from.t[i][c] * a + to.t[i][c] * mix), (to.s[i][c] = from.s[i][c] * a + to.s[i][c] * mix);
    const q = to.r[i], p = from.r[i];
    const sign = p[0] * q[0] + p[1] * q[1] + p[2] * q[2] + p[3] * q[3] < 0 ? -1 : 1;
    for (let c = 0; c < 4; c++) q[c] = p[c] * a + q[c] * mix * sign;
    const len = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
    for (let c = 0; c < 4; c++) q[c] /= len;
  }
  for (const [node, wf] of from.morph) {
    const wt = to.morph.get(node) ?? m.meshes[m.nodes[node].mesh ?? -1]?.weights ?? [];
    to.morph.set(node, wf.map((w, k) => w * a + (wt[k] ?? 0) * mix));
  }
  for (const [node, wt] of to.morph) {
    if (from.morph.has(node)) continue;
    const wf = m.meshes[m.nodes[node].mesh ?? -1]?.weights ?? [];
    to.morph.set(node, wt.map((w, k) => (wf[k] ?? 0) * a + w * mix));
  }
}

/** 넘어가는 중인 앞 클립: 그 클립의 seconds 초 자세를 mix(0 = 앞 자세 그대로, 1 = 새 자세만)만큼 새 자세로 섞는다 */
export interface PoseFrom {
  clip: GltfClip;
  seconds: number;
  mix: number;
}

/** 노드의 모델 공간 행렬 (노드마다 16칸, 부모가 늘 앞 번호) 과 모프 가중치: clip 의 seconds 초 자세 (clip 이 없으면 쉬는 자세, from 이 있으면 그 자세에서 섞는다) */
function nodeMatrices(m: GltfModel, clip?: GltfClip, seconds = 0, from?: PoseFrom) {
  const n = m.nodes.length;
  const pose = nodePose(m, clip, seconds);
  if (from && from.mix < 1) mixPose(m, pose, nodePose(m, from.clip, from.seconds), Math.max(0, from.mix));
  const { t, r, s, morph } = pose;
  const global = new Float32Array(n * 16), local = new Float32Array(16);
  for (let i = 0; i < n; i++) {
    trs(t[i], r[i], s[i], local);
    if (m.nodes[i].parent < 0) global.set(local, i * 16);
    else mul(global, m.nodes[i].parent * 16, local, 0, global, i * 16);
  }
  return { global, morph };
}

/** 노드 ni 의 행렬이 거울처럼 뒤집는가 (배율의 부호가 음수) */
function mirrored(global: Float32Array, ni: number): boolean {
  const g = ni * 16;
  return global[g] * (global[g + 5] * global[g + 10] - global[g + 6] * global[g + 9]) - global[g + 4] * (global[g + 1] * global[g + 10] - global[g + 2] * global[g + 9]) + global[g + 8] * (global[g + 1] * global[g + 6] - global[g + 2] * global[g + 5]) < 0;
}

/** 삼각형 번호: 좌표를 바꾸면 손 방향이 뒤집히므로 감는 순서를 바꾼다 (엔진: (b − a) × (c − a) 가 바깥). swap 이 false 면 그대로 */
function wound(src: Uint32Array, swap: boolean): Uint32Array {
  const indices = new Uint32Array(src.length);
  for (let i = 0; i + 2 < indices.length; i += 3) (indices[i] = src[i]), (indices[i + 1] = src[i + (swap ? 2 : 1)]), (indices[i + 2] = src[i + (swap ? 1 : 2)]);
  return indices;
}

/** 모델을 clip 의 seconds 초 자세로 (clip 이 없으면 쉬는 자세, from 이 있으면 그 자세에서 섞어) 엔진 좌표의 조각들로 만든다. scale 은 모델 배율 */
export function poseModel(m: GltfModel, scale: number, clip?: GltfClip, seconds = 0, from?: PoseFrom, surface?: { rough?: number; metal?: number }): PosedPart[] {
  const { global, morph } = nodeMatrices(m, clip, seconds, from);
  const parts: PosedPart[] = [];
  const joint = new Float32Array(16);
  m.nodes.forEach((node, ni) => {
    const mesh = node.mesh === undefined ? undefined : m.meshes[node.mesh];
    if (!mesh) return;
    const skin = node.skin === undefined ? undefined : m.skins[node.skin];
    const bones = skin ? new Float32Array(skin.joints.length * 16) : undefined;
    if (skin && bones) skin.joints.forEach((j, k) => mul(global, j * 16, skin.inverseBind, k * 16, bones, k * 16));
    const weights = morph.get(ni) ?? mesh.weights;
    for (const p of mesh.primitives) {
      const count = p.positions.length / 3;
      const mat = m.materials[p.material] ?? m.materials[m.materials.length - 1];
      const out = new Float32Array(count * MESH_VERTEX_FLOATS);
      for (let v = 0; v < count; v++) {
        let px = p.positions[v * 3], py = p.positions[v * 3 + 1], pz = p.positions[v * 3 + 2];
        for (let k = 0; k < p.targets.length; k++) {
          const w = weights[k] ?? 0;
          if (!w) continue;
          px += p.targets[k][v * 3] * w;
          py += p.targets[k][v * 3 + 1] * w;
          pz += p.targets[k][v * 3 + 2] * w;
        }
        const nx = p.normals[v * 3], ny = p.normals[v * 3 + 1], nz = p.normals[v * 3 + 2];
        // 꼭짓점을 옮기는 행렬: 뼈 가중치가 있으면 뼈 행렬을 가중치로 섞고, 없으면 이 노드의 행렬
        let mtx: ArrayLike<number> = global, mo = ni * 16;
        if (bones && p.joints && p.weights) {
          joint.fill(0);
          let total = 0;
          for (let k = 0; k < 4; k++) {
            const w = p.weights[v * 4 + k], b = p.joints[v * 4 + k] * 16;
            if (!w || b >= bones.length) continue;
            total += w;
            for (let e = 0; e < 16; e++) joint[e] += bones[b + e] * w;
          }
          if (total > 0) {
            if (total !== 1) for (let e = 0; e < 16; e++) joint[e] /= total;
            (mtx = joint), (mo = 0);
          }
        }
        const gx = mtx[mo] * px + mtx[mo + 4] * py + mtx[mo + 8] * pz + mtx[mo + 12];
        const gy = mtx[mo + 1] * px + mtx[mo + 5] * py + mtx[mo + 9] * pz + mtx[mo + 13];
        const gz = mtx[mo + 2] * px + mtx[mo + 6] * py + mtx[mo + 10] * pz + mtx[mo + 14];
        let hx = mtx[mo] * nx + mtx[mo + 4] * ny + mtx[mo + 8] * nz;
        let hy = mtx[mo + 1] * nx + mtx[mo + 5] * ny + mtx[mo + 9] * nz;
        let hz = mtx[mo + 2] * nx + mtx[mo + 6] * ny + mtx[mo + 10] * nz;
        const len = Math.hypot(hx, hy, hz) || 1;
        (hx /= len), (hy /= len), (hz /= len);
        const o = v * MESH_VERTEX_FLOATS;
        // glTF (X, Y, Z) → 엔진 (Z, -X, Y)
        out[o] = gz * scale;
        out[o + 1] = -gx * scale;
        out[o + 2] = gy * scale;
        out[o + 3] = hz;
        out[o + 4] = -hx;
        out[o + 5] = hy;
        out[o + 6] = mat.color[0] * (p.colors ? p.colors[v * 4] : 1);
        out[o + 7] = mat.color[1] * (p.colors ? p.colors[v * 4 + 1] : 1);
        out[o + 8] = mat.color[2] * (p.colors ? p.colors[v * 4 + 2] : 1);
        out[o + 9] = p.uvs ? p.uvs[v * 2] : 0;
        out[o + 10] = p.uvs ? p.uvs[v * 2 + 1] : 0;
        out[o + 11] = surface?.rough ?? mat.rough;
        out[o + 12] = surface?.metal ?? mat.metal;
      }
      // 거울처럼 뒤집는 노드는 이미 한 번 뒤집혔으니 감는 순서를 그대로 둔다 (뼈에 묶인 조각은 노드 행렬을 쓰지 않는다)
      const indices = wound(p.indices, bones && p.joints && p.weights ? true : !mirrored(global, ni));
      parts.push({ vertices: out, indices, material: p.material });
    }
  });
  return parts;
}

/** GPU 가 뼈대로 옮길 조각: vertices 는 poseModel 과 같은 칸이되 자리·법선이 옮기기 전 값 (glTF 좌표), skin 은 꼭짓점마다 행렬 번호 4 + 가중치 4 (합 1) */
export interface RigPart {
  vertices: Float32Array;
  skin: Float32Array;
  indices: Uint32Array;
  material: number;
}

/** 꼭짓점마다 skin 칸 수 (행렬 번호 4 + 가중치 4) */
export const RIG_SKIN_FLOATS = 8;

/** 뼈대로 옮길 모델: 자세마다 행렬 count 개 (앞은 메시 노드 nodes 의 행렬, 뒤는 스킨 skins 의 뼈 행렬들). reach 는 행렬마다 그 행렬이 옮기는 꼭짓점을 감싸는 공 (x, y, z, r. 없으면 r 이 음수) */
export interface Rig {
  parts: RigPart[];
  count: number;
  nodes: number[];
  skins: { skin: number; base: number }[];
  reach: Float32Array;
}

/** 모델을 한 번만 올릴 꼭짓점과 자세마다 바뀌는 행렬 자리로 나눈다 (자세는 rigPose 가 행렬로 낸다. 결과는 poseModel 과 같다). 모프 타깃이 있는 모델은 undefined (poseModel 로 옮긴다) */
export function rigModel(m: GltfModel, surface?: { rough?: number; metal?: number }): Rig | undefined {
  if (m.meshes.some((mesh) => mesh.primitives.some((p) => p.targets.length > 0))) return undefined;
  const { global } = nodeMatrices(m);
  const nodes: number[] = [], skins: Rig["skins"] = [];
  m.nodes.forEach((node, ni) => node.mesh !== undefined && m.meshes[node.mesh] && nodes.push(ni));
  let count = nodes.length;
  for (const ni of nodes) {
    const si = m.nodes[ni].skin;
    if (si === undefined || !m.skins[si] || skins.some((k) => k.skin === si)) continue;
    skins.push({ skin: si, base: count });
    count += m.skins[si].joints.length;
  }
  const box = new Float64Array(count * 6);
  for (let e = 0; e < count; e++) box.fill(Infinity, e * 6, e * 6 + 3), box.fill(-Infinity, e * 6 + 3, e * 6 + 6);
  const parts: RigPart[] = [];
  nodes.forEach((ni, slot) => {
    const node = m.nodes[ni], mesh = m.meshes[node.mesh ?? -1];
    const skin = node.skin === undefined ? undefined : m.skins[node.skin], base = skins.find((k) => k.skin === node.skin)?.base ?? 0;
    for (const p of mesh.primitives) {
      const n = p.positions.length / 3, mat = m.materials[p.material] ?? m.materials[m.materials.length - 1];
      const vertices = new Float32Array(n * MESH_VERTEX_FLOATS), skinned = new Float32Array(n * RIG_SKIN_FLOATS);
      for (let v = 0; v < n; v++) {
        const o = v * MESH_VERTEX_FLOATS, k = v * RIG_SKIN_FLOATS;
        for (let c = 0; c < 3; c++) (vertices[o + c] = p.positions[v * 3 + c]), (vertices[o + 3 + c] = p.normals[v * 3 + c]), (vertices[o + 6 + c] = mat.color[c] * (p.colors ? p.colors[v * 4 + c] : 1));
        vertices[o + 9] = p.uvs ? p.uvs[v * 2] : 0;
        vertices[o + 10] = p.uvs ? p.uvs[v * 2 + 1] : 0;
        vertices[o + 11] = surface?.rough ?? mat.rough;
        vertices[o + 12] = surface?.metal ?? mat.metal;
        // 뼈 가중치가 있으면 그 뼈 행렬들, 없으면 (가중치 합이 0 이어도) 이 노드의 행렬 하나
        let total = 0;
        if (skin && p.joints && p.weights) for (let c = 0; c < 4; c++) if (p.joints[v * 4 + c] < skin.joints.length) total += p.weights[v * 4 + c];
        if (skin && p.joints && p.weights && total > 0) {
          for (let c = 0; c < 4; c++) {
            const w = p.joints[v * 4 + c] < skin.joints.length ? p.weights[v * 4 + c] / total : 0;
            (skinned[k + c] = w ? base + p.joints[v * 4 + c] : 0), (skinned[k + 4 + c] = w);
          }
        } else (skinned[k] = slot), (skinned[k + 4] = 1);
        for (let c = 0; c < 4; c++) {
          if (!skinned[k + 4 + c]) continue;
          const b = skinned[k + c] * 6;
          for (let a = 0; a < 3; a++) (box[b + a] = Math.min(box[b + a], vertices[o + a])), (box[b + 3 + a] = Math.max(box[b + 3 + a], vertices[o + a]));
        }
      }
      // 뼈에 묶인 조각은 늘 감는 순서를 바꾸고, 아닌 조각은 쉬는 자세의 노드가 거울처럼 뒤집지 않을 때만 바꾼다
      parts.push({ vertices, skin: skinned, indices: wound(p.indices, skin && p.joints && p.weights ? true : !mirrored(global, ni)), material: p.material });
    }
  });
  const reach = new Float32Array(count * 4);
  for (let e = 0; e < count; e++) {
    const b = e * 6, dx = box[b + 3] - box[b], dy = box[b + 4] - box[b + 1], dz = box[b + 5] - box[b + 2];
    if (!(dx >= 0)) reach[e * 4 + 3] = -1;
    else reach.set([(box[b] + box[b + 3]) / 2, (box[b + 1] + box[b + 4]) / 2, (box[b + 2] + box[b + 5]) / 2, Math.sqrt(dx * dx + dy * dy + dz * dz) / 2], e * 4);
  }
  return { parts, count, nodes, skins, reach };
}

/**
 * rig 의 자세 행렬 count 개 (16칸씩, 열 우선) 를 out 의 at 칸부터 쓴다: clip 의 seconds 초 자세 (from 이 있으면 그 자세에서 섞는다).
 * 행렬은 glTF 좌표의 꼭짓점을 엔진 좌표 (Z, -X, Y) × scale 로 옮긴다. 돌려주는 값은 그 자세의 모델을 감싸는 공 (꼭짓점이 없으면 undefined)
 */
export function rigPose(m: GltfModel, rig: Rig, scale: number, clip: GltfClip | undefined, seconds: number, from: PoseFrom | undefined, out: Float32Array, at: number): Sphere | undefined {
  const { global } = nodeMatrices(m, clip, seconds, from);
  const one = new Float32Array(16);
  const put = (src: Float32Array, so: number, e: number) => {
    const o = at + e * 16;
    for (let c = 0; c < 4; c++) (out[o + c * 4] = src[so + c * 4 + 2] * scale), (out[o + c * 4 + 1] = -src[so + c * 4] * scale), (out[o + c * 4 + 2] = src[so + c * 4 + 1] * scale), (out[o + c * 4 + 3] = c === 3 ? 1 : 0);
  };
  rig.nodes.forEach((ni, e) => put(global, ni * 16, e));
  for (const { skin, base } of rig.skins) {
    const sk = m.skins[skin];
    sk.joints.forEach((j, k) => (mul(global, j * 16, sk.inverseBind, k * 16, one, 0), put(one, 0, base + k)));
  }
  const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (let e = 0; e < rig.count; e++) {
    const r = rig.reach[e * 4 + 3], o = at + e * 16;
    if (r < 0) continue;
    const x = rig.reach[e * 4], y = rig.reach[e * 4 + 1], z = rig.reach[e * 4 + 2];
    // 공의 반지름은 행렬이 늘릴 수 있는 가장 큰 배율만큼 늘린다 (아홉 칸의 제곱합의 제곱근: 축마다 배율이 다르고 비틀려도 모자라지 않다)
    const grow = Math.hypot(out[o], out[o + 1], out[o + 2], out[o + 4], out[o + 5], out[o + 6], out[o + 8], out[o + 9], out[o + 10]);
    for (let a = 0; a < 3; a++) {
      const c = out[o + a] * x + out[o + 4 + a] * y + out[o + 8 + a] * z + out[o + 12 + a];
      (b[a] = Math.min(b[a], c - r * grow)), (b[a + 3] = Math.max(b[a + 3], c + r * grow));
    }
  }
  if (!(b[0] <= b[3])) return undefined;
  const dx = b[3] - b[0], dy = b[4] - b[1], dz = b[5] - b[2];
  return { x: (b[0] + b[3]) / 2, y: (b[1] + b[4]) / 2, z: (b[2] + b[5]) / 2, r: Math.sqrt(dx * dx + dy * dy + dz * dz) / 2 };
}

/** 쉬는 자세의 감싼 상자 (엔진 좌표, scale 1): [min x, y, z, max x, y, z] */
export function modelBounds(m: GltfModel): number[] {
  const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (const part of poseModel(m, 1))
    for (let i = 0; i < part.vertices.length; i += MESH_VERTEX_FLOATS)
      for (let k = 0; k < 3; k++) (b[k] = Math.min(b[k], part.vertices[i + k])), (b[k + 3] = Math.max(b[k + 3], part.vertices[i + k]));
  return b.map((v) => (Number.isFinite(v) ? v : 0));
}
