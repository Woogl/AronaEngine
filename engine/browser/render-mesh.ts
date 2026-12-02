// 3D 그리기 (WebGPU): 그리기 목록의 mesh 명령을 깊이 버퍼로 그린다. 같은 입체는 인스턴스로 한 번에, 비치는(alpha) 것은 먼 것부터 나중에.
// 가져온 모델(glTF)이 움직이면 꼭짓점은 한 번만 올리고 자세(클립·시간)마다 뼈 행렬만 올려 GPU 가 옮긴다: 자세가 달라도 같은 모델은 인스턴스로 한 번에 그린다 (군중). 쉬는 자세와 모프 타깃이 있는 모델은 CPU 에서 옮겨 올린다 (gltf-pose.ts). 텍스처는 재질의 바탕 텍스처 하나.
// 빛은 한 방향 빛 + 고른 빛(하늘 쪽 면이 조금 더 밝다) + 점광원(glow, 가까운 MAX_POINT_LIGHTS 개) + 안개, unlit 은 빛 없이 제 색. 눈의 축은 sim 의 viewAxes 와 같은 값을 쓴다 (판정과 화면이 어긋나지 않게).
import type { GltfModel } from "./gltf.ts";
import { clipTime, poseModel, RIG_SKIN_FLOATS, rigModel, rigPose, type PoseMore, type Rig } from "./gltf-pose.ts";
import { buildMesh, MESH_VERTEX_FLOATS } from "./mesh-build.ts";
import { boundOf, frustum, type Sphere } from "./mesh-cull.ts";
import { parseColor } from "./render-atlas.ts";
import { MAX_POINT_LIGHTS, viewAxes, type View3d } from "../sim/camera.ts";
import { MESH_STRIDE, type DrawCmd } from "../sim/draw.ts";
import type { ModelSpriteDef, SolidSpriteDef, TerrainDef } from "../sim/types.ts";
import { clamp } from "../sim/math.ts";

/** 풀어 놓은 모델 (이름 → glTF 와 그 안 그림들). renderer.ts 가 정의의 models 를 풀어 넘긴다 */
export type DecodedModels = Record<string, { gltf: GltfModel; images: (ImageBitmap | undefined)[] }>;
/** 모델 자세를 나누는 시간 단위 (초): 이보다 가까운 시간은 같은 자세로 보고 꼭짓점을 함께 쓴다 */
const POSE_STEP = 1 / 60;

export type MeshCmd = Extract<DrawCmd, { k: "mesh" }>;
/** 깊이 버퍼 형식 (2D 파이프라인도 3D 를 쓰는 게임에서는 같은 패스에 그리므로 이 형식을 안다) */
export const DEPTH_FORMAT: GPUTextureFormat = "depth24plus";
/** 그림자 지도 형식 (비교 표본을 읽는다) */
const SHADOW_FORMAT: GPUTextureFormat = "depth32float";

const BUF = { COPY_DST: 8, INDEX: 16, VERTEX: 32, UNIFORM: 64, STORAGE: 128 };
const TEX = { COPY_DST: 2, TEXTURE_BINDING: 4, RENDER_ATTACHMENT: 16 };
const INSTANCE_FLOATS = 18; // 자리 x·y·z + 배율, 자세 쿼터니언 x·y·z·w, 곱하는 색 r·g·b·a (투명도를 곱한 값), 빛 받기 (1 = 받는다, 0 = unlit), 바꾸는 색 r·g·b + 정도 (look.tint·mix), 뼈 행렬의 첫 번호 (뼈대로 옮기는 모델만)
/** 뼈 행렬 버퍼의 처음 크기 (행렬 수). 모자라면 두 배씩 늘린다 */
const BONES_START = 256;
const NO_PAINT = [0, 0, 0, 0];
/** mesh 명령의 바꾸는 색 (rgb + 정도) */
const paintOf = (c: MeshCmd) => [...parseColor(c.tint ?? "#fff").slice(0, 3), clamp(c.mix ?? 0, 0, 1)];
const SUN_AT = 36; // uniform 안 빛의 색 (vec4 r·g·b·0)
const POINT_AT = 40; // uniform 안 점광원 자리 (vec4 x·y·z·r 와 vec4 r·g·b·세기를 MAX_POINT_LIGHTS 개)
const SHADOW_AT = POINT_AT + MAX_POINT_LIGHTS * 8; // uniform 안 그림자 행렬 (빛 쪽에서 본 직교 투영 16) 과 그림자 값 (진하기, 켬, 한 칸 크기, 0)
const UNIFORM_FLOATS = SHADOW_AT + 20; // viewProj 16 + eye 4 + light 4 + fogColor 4 + fog 4 + 점광원 수 4 + 빛의 색 4 + 점광원들 + 그림자
/** 그림자 지도 한 변 (텍셀). 바라보는 점 둘레 light.shadow.range 네모를 이 크기로 나눈다 */
const SHADOW_SIZE = 2048;
/** 그림자 지도의 깊이: 빛 쪽으로 range 의 이 배수만큼 물러난 자리에서 그 두 배 깊이까지 (높은 벽·나무도 그림자를 드리운다) */
const SHADOW_DEPTH = 2;
/** 가까운·먼 면: 눈에서 바라보는 점까지 거리의 배수. 가까운 면은 NEAR_MIN px 보다 가깝게 두지 않고 (1인칭처럼 거리가 아주 짧은 카메라) 먼 면은 그만큼 함께 민다 */
const NEAR_RATIO = 0.02, NEAR_MIN = 1, FAR_RATIO = 100;
const depthRange = (dist: number): [number, number] => {
  const near = Math.max(dist * NEAR_RATIO, NEAR_MIN);
  return [near, (near * FAR_RATIO) / NEAR_RATIO];
};

/** 뼈대로 옮기기 (rig 파이프라인의 꼭짓점 셰이더): 뼈 행렬을 가중치로 섞어 자리와 법선을 옮긴다. group: 뼈 행렬 버퍼를 묶는 자리 */
const skinWgsl = (group: number) => /* wgsl */ `
@group(${group}) @binding(0) var<storage, read> bones: array<mat4x4f>;
fn boneOf(bone: f32, joints: vec4f, weights: vec4f) -> mat4x4f {
  let b = u32(bone);
  return bones[b + u32(joints.x)] * weights.x + bones[b + u32(joints.y)] * weights.y + bones[b + u32(joints.z)] * weights.z + bones[b + u32(joints.w)] * weights.w;
}
`;

/** 본 패스 셰이더. rig: 뼈대로 옮기는 모델용 (꼭짓점에 뼈 번호·가중치, 인스턴스에 뼈 행렬의 첫 번호가 더 있다) */
const shader = (rig: boolean) => /* wgsl */ `
struct Point { at: vec4f, color: vec4f };
struct U { viewProj: mat4x4f, eye: vec4f, light: vec4f, fogColor: vec4f, fog: vec4f, count: vec4f, sun: vec4f, points: array<Point, ${MAX_POINT_LIGHTS}>, shadowProj: mat4x4f, shadow: vec4f };
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var shadowMap: texture_depth_2d;
@group(0) @binding(2) var shadowSamp: sampler_comparison;
@group(1) @binding(0) var tex: texture_2d<f32>;
@group(1) @binding(1) var samp: sampler;
struct VIn {
  @location(0) pos: vec3f,
  @location(1) normal: vec3f,
  @location(2) color: vec3f,
  @location(3) place: vec4f, // 발 자리 x, y, z + 배율
  @location(4) turn: vec4f,  // 자세 쿼터니언 x, y, z, w (발 자리 둘레)
  @location(5) tint: vec4f,
  @location(6) uv: vec2f,
  @location(7) lit: f32,
  @location(8) paint: vec4f, // 바꾸는 색 rgb + 정도 (0 = 그대로)
  @location(9) surface: vec2f, // 재질: 거칠기, 금속성${rig ? "\n  @location(10) joints: vec4f,\n  @location(11) weights: vec4f,\n  @location(12) bone: f32," : ""}
};
${rig ? skinWgsl(2) : ""}
struct VOut { @builtin(position) clip: vec4f, @location(0) normal: vec3f, @location(1) color: vec4f, @location(2) world: vec3f, @location(3) uv: vec2f, @location(4) lit: f32, @location(5) paint: vec4f, @location(6) surface: vec2f };

fn spin(q: vec4f, p: vec3f) -> vec3f {
  return p + 2.0 * cross(q.xyz, cross(q.xyz, p) + q.w * p);
}

@vertex fn vs(v: VIn) -> VOut {
  ${rig ? "let m = boneOf(v.bone, v.joints, v.weights);\n  let pos = (m * vec4f(v.pos, 1.0)).xyz;\n  let turned = (m * vec4f(v.normal, 0.0)).xyz;\n  let normal = turned / max(length(turned), 0.000001);" : "let pos = v.pos;\n  let normal = v.normal;"}
  let world = spin(v.turn, pos * v.place.w) + v.place.xyz;
  var o: VOut;
  o.clip = u.viewProj * vec4f(world, 1.0);
  o.normal = spin(v.turn, normal);
  o.color = vec4f(v.color * v.tint.rgb, v.tint.a);
  o.world = world;
  o.uv = v.uv;
  o.lit = v.lit;
  o.paint = v.paint;
  o.surface = v.surface;
  return o;
}

// 그림자: 빛 쪽에서 본 깊이 지도와 견주어 3×3 칸을 고르게 섞는다 (1 = 빛을 받는다, 0 = 그림자 속). 네모 밖은 받는다
fn sunlit(world: vec3f, n: vec3f) -> f32 {
  let p = u.shadowProj * vec4f(world, 1.0);
  let uv = vec2f(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
  let bias = u.shadow.z * (2.0 + 4.0 * (1.0 - max(dot(n, u.light.xyz), 0.0)));
  var sum = 0.0;
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) {
      sum += textureSampleCompareLevel(shadowMap, shadowSamp, uv + vec2f(f32(x), f32(y)) / ${SHADOW_SIZE}.0, p.z - bias);
    }
  }
  let inside = u.shadow.y > 0.5 && all(uv >= vec2f(0.0)) && all(uv <= vec2f(1.0)) && p.z <= 1.0;
  let edge = smoothstep(0.85, 1.0, max(abs(p.x), abs(p.y))); // 네모 가장자리에서는 그림자가 흐려져 경계선이 보이지 않게
  return select(1.0, mix(sum / 9.0, 1.0, edge), inside);
}

// 반사광 (블린-퐁): power 가 클수록 좁다. gain 은 fs 가 한 번 계산한 세기 (거칠기 1 이면 0)
fn shine(n: vec3f, toEye: vec3f, toLight: vec3f, power: f32, gain: f32) -> f32 {
  let h0 = toEye + toLight;
  let h = h0 / max(length(h0), 0.000001);
  return gain * pow(max(dot(n, h), 0.0), power) * max(dot(n, toLight), 0.0);
}

@fragment fn fs(o: VOut) -> @location(0) vec4f {
  let n = normalize(o.normal);
  let vis = 1.0 - u.shadow.x * (1.0 - sunlit(o.world, n));
  let direct = max(dot(n, u.light.xyz), 0.0) * vis;
  let sky = 0.75 + 0.25 * (0.5 + 0.5 * n.z); // 고른 빛: 하늘을 보는 면이 조금 더 밝다
  let base = mix(o.color.rgb * textureSample(tex, samp, o.uv).rgb, o.paint.rgb, o.paint.a); // 2D 의 tint·mix 와 같이 빛 받기 전 색을 바꾼다
  // 재질: gloss = 1 − 거칠기. 금속은 반사가 제 색을 띠고, 매끈한 금속일수록 퍼지는 빛(바탕색)이 줄고 둘레를 비춘다
  let gloss = 1.0 - clamp(o.surface.x, 0.0, 1.0);
  let metal = clamp(o.surface.y, 0.0, 1.0);
  let toEye = normalize(u.eye.xyz - o.world);
  let f0 = mix(vec3f(0.04), base, metal);
  let power = exp2(1.0 + 7.0 * gloss);
  let gain = gloss * gloss * (power + 8.0) / 25.0; // 거칠기가 낮을수록 좁고 밝다. 거칠기 1 이면 0 이라 반사 없는 면은 예전 그대로다
  var light = u.sun.rgb * (u.light.w * sky + (1.0 - u.light.w) * direct); // 빛의 색은 방향 빛·고른 빛에만 (점광원은 제 색)
  var gleam = u.sun.rgb * ((1.0 - u.light.w) * vis * shine(n, toEye, u.light.xyz, power, gain));
  // 점광원: 반지름까지 제곱으로 흐려지고, 빛을 등진 면도 조금 받는다 (바닥이 고르게 물든다)
  for (var i = 0u; i < u32(u.count.x); i++) {
    let p = u.points[i];
    let d = p.at.xyz - o.world;
    let dist = length(d);
    let fall = clamp(1.0 - dist / max(p.at.w, 0.000001), 0.0, 1.0);
    let toLight = d / max(dist, 0.000001);
    let face = 0.35 + 0.65 * max(dot(n, toLight), 0.0);
    light += p.color.rgb * (p.color.w * fall * fall * face);
    gleam += p.color.rgb * (p.color.w * fall * fall * shine(n, toEye, toLight, power, gain));
  }
  // 둘레 비침: 비스듬히 볼수록(프레넬) 반사된 쪽의 하늘빛을 띤다 (위를 비추면 밝고 땅을 비추면 어둡다)
  let bounce = reflect(-toEye, n);
  let rim = pow(clamp(1.0 - dot(n, toEye), 0.0, 1.0), 5.0);
  let around = u.sun.rgb * (0.2 + 0.6 * clamp(0.5 + 0.5 * bounce.z, 0.0, 1.0));
  let mirror = (f0 * 0.6 + (vec3f(1.0) - f0) * rim) * gloss * gloss * around;
  let lit3 = base * light * (1.0 - 0.5 * metal * gloss) + mix(vec3f(1.0), base, metal) * gleam + mirror;
  var rgb = mix(base, lit3, o.lit); // unlit(lit 0) 은 제 색 그대로
  if (u.fogColor.a > 0.5) {
    let d = distance(o.world, u.eye.xyz);
    rgb = mix(rgb, u.fogColor.rgb, clamp((d - u.fog.x) / max(u.fog.y - u.fog.x, 0.000001), 0.0, 1.0));
  }
  return vec4f(rgb * o.color.a, o.color.a); // 미리 곱한 알파 (2D 파이프라인과 같은 섞기 식)
}
`;

// 그림자 지도 그리기: 빛 쪽 직교 투영으로 깊이만 적는다 (꼭짓점 배치는 본 셰이더와 같다)
const shadowShader = (rig: boolean) => /* wgsl */ `
struct Point { at: vec4f, color: vec4f };
struct U { viewProj: mat4x4f, eye: vec4f, light: vec4f, fogColor: vec4f, fog: vec4f, count: vec4f, sun: vec4f, points: array<Point, ${MAX_POINT_LIGHTS}>, shadowProj: mat4x4f, shadow: vec4f };
@group(0) @binding(0) var<uniform> u: U;
fn spin(q: vec4f, p: vec3f) -> vec3f {
  return p + 2.0 * cross(q.xyz, cross(q.xyz, p) + q.w * p);
}
${rig ? skinWgsl(1) : ""}
@vertex fn vs(@location(0) at: vec3f, @location(3) place: vec4f, @location(4) turn: vec4f${rig ? ", @location(10) joints: vec4f, @location(11) weights: vec4f, @location(12) bone: f32" : ""}) -> @builtin(position) vec4f {
  let pos = ${rig ? "(boneOf(bone, joints, weights) * vec4f(at, 1.0)).xyz" : "at"};
  return u.shadowProj * vec4f(spin(turn, pos * place.w) + place.xyz, 1.0);
}
`;

/** 빛 쪽에서 본 직교 투영 (열 우선 16칸): 바라보는 점 둘레 range 네모를 클립 좌표 -1..1 로, 깊이는 빛에서 멀수록 0..1. 텍셀 크기로 맞춰 카메라가 움직여도 그림자 가장자리가 떨리지 않게 */
export function shadowProjection(view: View3d, range: number): Float32Array {
  const f = view.light.from, len = Math.hypot(f[0], f[1], f[2]) || 1;
  const l = [f[0] / len, f[1] / len, f[2] / len];
  // 빛 방향에 수직인 두 축 (빛이 거의 바로 위에서 오면 x 축을 기준으로)
  const ref = Math.abs(l[2]) > 0.99 ? [1, 0, 0] : [0, 0, 1];
  let rx = ref[1] * l[2] - ref[2] * l[1], ry = ref[2] * l[0] - ref[0] * l[2], rz = ref[0] * l[1] - ref[1] * l[0];
  const rl = Math.hypot(rx, ry, rz) || 1;
  (rx /= rl), (ry /= rl), (rz /= rl);
  const ux = l[1] * rz - l[2] * ry, uy = l[2] * rx - l[0] * rz, uz = l[0] * ry - l[1] * rx;
  const half = range / 2, texel = range / SHADOW_SIZE, t = view.target;
  const snap = (v: number) => Math.round(v / texel) * texel;
  const cr = snap(rx * t[0] + ry * t[1] + rz * t[2]), cu = snap(ux * t[0] + uy * t[1] + uz * t[2]);
  const back = range * SHADOW_DEPTH, depth = back * 2, cl = l[0] * t[0] + l[1] * t[1] + l[2] * t[2];
  const rows = [
    [rx / half, ry / half, rz / half, -cr / half],
    [ux / half, uy / half, uz / half, -cu / half],
    [-l[0] / depth, -l[1] / depth, -l[2] / depth, (cl + back) / depth],
    [0, 0, 0, 1],
  ];
  const m = new Float32Array(16);
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) m[c * 4 + r] = rows[r][c];
  return m;
}

/** 눈 → 클립 좌표 행렬 (열 우선 16칸). aspect: 화면 가로/세로, shift: 화면 흔들림을 클립 좌표 비율로 */
export function viewProjection(view: View3d, width: number, height: number): Float32Array {
  const { right, up, forward, t } = viewAxes(view);
  const e = view.eye;
  const dist = Math.hypot(view.target[0] - e[0], view.target[1] - e[1], view.target[2] - e[2]) || 1;
  const [near, far] = depthRange(dist);
  const a = far / (far - near), b = (-near * far) / (far - near);
  const kx = (t * height) / width, shiftX = ((view.shift?.x ?? 0) * 2) / width, shiftY = (-(view.shift?.y ?? 0) * 2) / height;
  const row = (v: readonly number[], w: number) => [v[0], v[1], v[2], -(v[0] * e[0] + v[1] * e[1] + v[2] * e[2]) + w];
  const add = (p: readonly number[], q: readonly number[], k: number) => [p[0] + q[0] * k, p[1] + q[1] * k, p[2] + q[2] * k];
  const rows = [
    row(add([right[0] * kx, right[1] * kx, right[2] * kx], forward, shiftX), 0),
    row(add([up[0] * t, up[1] * t, up[2] * t], forward, shiftY), 0),
    row([forward[0] * a, forward[1] * a, forward[2] * a], b),
    row(forward, 0),
  ];
  const m = new Float32Array(16);
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) m[c * 4 + r] = rows[r][c];
  return m;
}

/** 3D 그리기 준비. samples: 멀티샘플 수 (2D 파이프라인과 같은 패스라 같아야 한다) */
export async function createMeshRenderer(device: GPUDevice, format: GPUTextureFormat, samples: number, models: DecodedModels = {}) {
  const layout = device.createBindGroupLayout({
    entries: [
      { binding: 0, visibility: 3, buffer: {} },
      { binding: 1, visibility: 2, texture: { sampleType: "depth" } },
      { binding: 2, visibility: 2, sampler: { type: "comparison" } },
    ],
  });
  const shadowLayout = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: 1, buffer: {} }] });
  const shadowSampler = device.createSampler({ compare: "less", magFilter: "linear", minFilter: "linear" });
  const depthMap = (size: number) => device.createTexture({ size: [size, size], format: SHADOW_FORMAT, usage: TEX.TEXTURE_BINDING | TEX.RENDER_ATTACHMENT });
  const noShadow = depthMap(1); // 그림자를 끈 눈이 묶는 빈 지도 (u.shadow.y 가 0 이라 읽지 않는다)
  const texLayout = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: 2, texture: {} }, { binding: 1, visibility: 2, sampler: {} }] });
  const sampler = device.createSampler({ magFilter: "linear", minFilter: "linear", addressModeU: "repeat", addressModeV: "repeat" });
  const textureOf = (source?: ImageBitmap): GPUBindGroup => {
    const [width, height] = source ? [source.width, source.height] : [1, 1];
    const texture = device.createTexture({ size: [width, height], format: "rgba8unorm", usage: TEX.TEXTURE_BINDING | TEX.COPY_DST | TEX.RENDER_ATTACHMENT });
    if (source) device.queue.copyExternalImageToTexture({ source }, { texture }, [width, height]);
    else device.queue.writeTexture({ texture }, new Uint8Array([255, 255, 255, 255]), {}, [1, 1]);
    return device.createBindGroup({ layout: texLayout, entries: [{ binding: 0, resource: texture.createView() }, { binding: 1, resource: sampler }] });
  };
  const white = textureOf(); // 텍스처 없는 것(입체·지형·색만 있는 재질)은 흰 점 하나
  // 뼈 행렬 버퍼 (뼈대로 옮기는 모델만 묶는다): 프레임마다 그 프레임의 자세들을 이어 쓴다
  const boneLayout = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: 1, buffer: { type: "read-only-storage" } }] });
  const f32 = (shaderLocation: number, offset: number, n: 1 | 2 | 3 | 4): GPUVertexAttribute => ({ shaderLocation, offset, format: n === 1 ? "float32" : `float32x${n}` });
  /** 꼭짓점 배치: 꼭짓점·인스턴스, rig 면 인스턴스의 뼈 첫 번호와 셋째 버퍼 (뼈 번호 4 + 가중치 4) 까지 */
  const buffersOf = (rig: boolean): GPUVertexBufferLayout[] => [
    { arrayStride: MESH_VERTEX_FLOATS * 4, attributes: [f32(0, 0, 3), f32(1, 12, 3), f32(2, 24, 3), f32(6, 36, 2), f32(9, 44, 2)] },
    { arrayStride: INSTANCE_FLOATS * 4, stepMode: "instance", attributes: [f32(3, 0, 4), f32(4, 16, 4), f32(5, 32, 4), f32(7, 48, 1), f32(8, 52, 4), ...(rig ? [f32(12, 68, 1)] : [])] },
    ...(rig ? [{ arrayStride: RIG_SKIN_FLOATS * 4, attributes: [f32(10, 0, 4), f32(11, 16, 4)] }] : []),
  ];
  const blend: GPUBlendState = { color: { srcFactor: "one", dstFactor: "one-minus-src-alpha" }, alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha" } };
  const modules = [false, true].map((rig) => device.createShaderModule({ code: shader(rig) }));
  const pipeline = (depthWrite: boolean, rig: boolean) =>
    device.createRenderPipelineAsync({
      layout: device.createPipelineLayout({ bindGroupLayouts: rig ? [layout, texLayout, boneLayout] : [layout, texLayout] }),
      vertex: { module: modules[Number(rig)], entryPoint: "vs", buffers: buffersOf(rig) },
      fragment: { module: modules[Number(rig)], entryPoint: "fs", targets: [{ format, blend }] },
      primitive: { topology: "triangle-list", cullMode: "back", frontFace: "cw" }, // 좌표가 왼손 좌표계라 바깥에서 본 면이 시계 방향이다
      depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: depthWrite, depthCompare: "less" },
      multisample: { count: samples },
    });
  const shadowPipeline = (rig: boolean) =>
    device.createRenderPipelineAsync({
      layout: device.createPipelineLayout({ bindGroupLayouts: rig ? [shadowLayout, boneLayout] : [shadowLayout] }),
      vertex: { module: device.createShaderModule({ code: shadowShader(rig) }), entryPoint: "vs", buffers: buffersOf(rig) },
      primitive: { topology: "triangle-list", cullMode: "none" }, // 두 면 모두: 얇은 판·뒤집힌 모델도 그림자를 드리운다
      depthStencil: { format: SHADOW_FORMAT, depthWriteEnabled: true, depthCompare: "less" },
    });
  // 파이프라인은 [뼈대 없음, 뼈대로 옮김] 짝으로: 안 비치는 것, 비치는 것, 그림자
  const [solid, sheer, shadowPipe] = await Promise.all([true, false].map((write) => Promise.all([pipeline(write, false), pipeline(write, true)])).concat(Promise.all([shadowPipeline(false), shadowPipeline(true)])));

  /** 그릴 조각 하나: 꼭짓점 버퍼 (+ 삼각형 번호 버퍼) 와 텍스처 */
  type Part = { buffer: GPUBuffer; count: number; index?: GPUBuffer; texture: GPUBindGroup; skin?: GPUBuffer }; // skin: 뼈 번호·가중치 (뼈대로 옮기는 모델)
  const upload = (data: Float32Array | Uint32Array, usage: number, into?: GPUBuffer) => {
    const buffer = into && into.size >= data.byteLength ? into : device.createBuffer({ size: Math.max(data.byteLength, 4), usage: usage | BUF.COPY_DST });
    if (into && buffer !== into) into.destroy();
    device.queue.writeBuffer(buffer, 0, data);
    return buffer;
  };
  const meshes = new WeakMap<SolidSpriteDef | TerrainDef, Part[]>();
  /** 조각 묶음을 감싸는 공 (시야 밖 입체를 걸러 낼 때) */
  const bounds = new WeakMap<Part[], Sphere | undefined>();
  const meshOf = (sp: SolidSpriteDef | TerrainDef) => {
    let m = meshes.get(sp);
    if (!m) {
      const data = buildMesh(sp);
      meshes.set(sp, (m = [{ buffer: upload(data, BUF.VERTEX), count: data.length / MESH_VERTEX_FLOATS, texture: white }]));
      bounds.set(m, boundOf([data]));
    }
    return m;
  };
  // 모델: 삼각형 번호와 텍스처는 모델마다 한 번, 꼭짓점은 자세마다. 자세 버퍼는 프레임마다 다시 쓴다 (slots: 이번 프레임에 쓴 수)
  // 뼈대로 옮기는 모델 (rigs: 재질마다 꼭짓점 한 벌, 모프 타깃이 있으면 undefined) 은 자세마다 뼈 행렬만 bones 에 이어 쓴다 (poses: 이번 프레임에 쓴 자세의 첫 번호와 감싸는 공)
  type Loaded = { textures: GPUBindGroup[]; indices: GPUBuffer[]; rest: Map<string, Part[]>; slots: GPUBuffer[][]; used: number; rigs: Map<string, { rig: Rig; parts: Part[] } | undefined>; poses: Map<string, { bone: number; bound?: Sphere }> };
  const loaded = new Map<string, Loaded>();
  const sourceOf = (name: string) => (Object.hasOwn(models, name) ? models[name] : undefined);
  const loadedOf = (name: string, src: DecodedModels[string]): Loaded => {
    let m = loaded.get(name);
    if (!m) loaded.set(name, (m = { textures: src.images.map((im) => (im ? textureOf(im) : white)), indices: [], rest: new Map(), slots: [], used: 0, rigs: new Map(), poses: new Map() }));
    return m;
  };
  const textureAt = (m: Loaded, src: DecodedModels[string], material: number) => {
    const image = src.gltf.materials[material]?.image;
    return image === undefined ? white : (m.textures[image] ?? white);
  };
  /** 자세를 나누는 열쇠: 클립과 POSE_STEP 으로 나눈 시간 (넘어가는 중이면 앞 클립, 겹친 클립, 발 맞추기 비탈까지) */
  const poseKey = (p: NonNullable<MeshCmd["pose"]>) => {
    const f = p.from, l = p.layer, g = p.ground;
    return `${p.clip}|${p.loop}|${Math.round(p.seconds / POSE_STEP)}${f ? `|${f.clip}|${f.loop}|${Math.round(f.seconds / POSE_STEP)}|${Math.round(f.mix * 32)}` : ""}${l ? `|${l.clip}|${l.loop}|${Math.round(l.seconds / POSE_STEP)}|${l.bone}|${Math.round(l.mix * 32)}` : ""}${g ? `|${g.forward}|${g.side}` : ""}`;
  };
  /** 모델의 뼈 이름 → 번호 (없으면 -1) */
  const boneOf = (g: GltfModel, name: string) => g.nodes.findIndex((n) => n.name === name);
  /** sim 의 자세에서 기본 클립 밖의 것 (앞 클립·겹친 클립·발 맞추기) 을 모델의 클립·뼈 번호로 */
  const moreOf = (sp: ModelSpriteDef, g: GltfModel, pose: MeshCmd["pose"]): PoseMore | undefined => {
    if (!pose) return undefined;
    const clipOf = (name: string) => (Object.hasOwn(g.clips, name) ? g.clips[name] : undefined);
    const f = pose.from, fc = f && clipOf(f.clip), l = pose.layer, lc = l && clipOf(l.clip), bone = l ? boneOf(g, l.bone) : -1;
    const feet = pose.ground && sp.feet ? sp.feet.map((b) => boneOf(g, b)).filter((i) => i >= 0) : [];
    return {
      ...(f && fc ? { from: { clip: fc, seconds: clipTime(fc, f.seconds, f.loop), mix: f.mix } } : {}),
      ...(l && lc && bone >= 0 ? { layer: { clip: lc, seconds: clipTime(lc, l.seconds, l.loop), bone, mix: l.mix } } : {}),
      ...(pose.ground && feet.length ? { feet: { bones: feet, forward: pose.ground.forward, side: pose.ground.side } } : {}),
    };
  };
  let bones = new Float32Array(BONES_START * 16), boneCount = 0;
  let bbuf = device.createBuffer({ size: bones.byteLength, usage: BUF.STORAGE | BUF.COPY_DST });
  const bonesBind = () => device.createBindGroup({ layout: boneLayout, entries: [{ binding: 0, resource: { buffer: bbuf } }] });
  let boneBind = bonesBind();
  /** 뼈대로 옮길 수 있으면 (클립으로 움직이고 모프 타깃이 없다) 그 모델의 꼭짓점 한 벌 */
  const rigOf = (sp: ModelSpriteDef, pose: MeshCmd["pose"]) => {
    const src = sourceOf(sp.model);
    if (!src || !pose || !Object.hasOwn(src.gltf.clips, pose.clip)) return undefined;
    const m = loadedOf(sp.model, src), key = `${sp.rough}|${sp.metal}`;
    if (!m.rigs.has(key)) {
      const rig = rigModel(src.gltf, { rough: sp.rough, metal: sp.metal });
      m.rigs.set(key, rig && { rig, parts: rig.parts.map((p, i): Part => ({ buffer: upload(p.vertices, BUF.VERTEX), skin: upload(p.skin, BUF.VERTEX), count: p.indices.length, index: (m.indices[i] ??= upload(p.indices, BUF.INDEX)), texture: textureAt(m, src, p.material) })) });
    }
    return m.rigs.get(key);
  };
  /** 그릴 것 하나의 모양: 조각들, 감싸는 공, 뼈 행렬의 첫 번호 (뼈대로 옮기는 모델만 쓴다) */
  type Shape = { parts: Part[]; bound?: Sphere; bone: number };
  /** 뼈대로 옮기는 모델의 이 자세: 이번 프레임에 처음 나온 자세면 뼈 행렬을 bones 에 이어 쓴다 */
  const rigShape = (sp: ModelSpriteDef, pose: NonNullable<MeshCmd["pose"]>, src: DecodedModels[string], r: { rig: Rig; parts: Part[] }): Shape => {
    const m = loadedOf(sp.model, src), scale = sp.scale ?? 1, key = `${scale}|${pose.ground ? sp.feet : ""}|${poseKey(pose)}`;
    let at = m.poses.get(key);
    if (!at) {
      if ((boneCount + r.rig.count) * 16 > bones.length) {
        const bigger = new Float32Array(Math.max(bones.length * 2, (boneCount + r.rig.count) * 16));
        bigger.set(bones);
        bones = bigger;
      }
      const clip = src.gltf.clips[pose.clip];
      m.poses.set(key, (at = { bone: boneCount, bound: rigPose(src.gltf, r.rig, scale, clip, clipTime(clip, pose.seconds, pose.loop), moreOf(sp, src.gltf, pose), bones, boneCount * 16) }));
      boneCount += r.rig.count;
    }
    return { parts: r.parts, ...at };
  };
  // 쉬는 자세와 모프 타깃이 있는 모델: CPU 에서 꼭짓점을 옮겨 올린다
  const modelParts = (sp: ModelSpriteDef, pose: MeshCmd["pose"]): Part[] => {
    const src = sourceOf(sp.model);
    if (!src) return [];
    const m = loadedOf(sp.model, src);
    const scale = sp.scale ?? 1, clip = pose && Object.hasOwn(src.gltf.clips, pose.clip) ? src.gltf.clips[pose.clip] : undefined;
    const surface = { rough: sp.rough, metal: sp.metal }, restKey = `${scale}|${sp.rough}|${sp.metal}`;
    const fixed = clip ? undefined : m.rest.get(restKey); // 쉬는 자세는 배율·재질마다 한 번만 만든다
    if (fixed) return fixed;
    const posed = poseModel(src.gltf, scale, clip, clip && pose ? clipTime(clip, pose.seconds, pose.loop) : 0, clip ? moreOf(sp, src.gltf, pose) : undefined, surface);
    const slot = clip ? (m.slots[m.used] ??= []) : [];
    if (clip) m.used++;
    const parts = posed.map((p, i): Part => {
      m.indices[i] ??= upload(p.indices, BUF.INDEX);
      return { buffer: (slot[i] = upload(p.vertices, BUF.VERTEX, slot[i])), count: p.indices.length, index: m.indices[i], texture: textureAt(m, src, p.material) };
    });
    bounds.set(parts, boundOf(posed.map((p) => p.vertices)));
    if (!clip) m.rest.set(restKey, parts);
    return parts;
  };
  let instances = new Float32Array(INSTANCE_FLOATS * 256);
  let ibuf = device.createBuffer({ size: instances.byteLength, usage: BUF.VERTEX | BUF.COPY_DST });
  // 눈마다 유니폼 하나 (한 프레임에 여러 3D 씬이 겹칠 수 있다). 그림자를 켠 눈은 제 그림자 지도를 갖는다
  const views: { buffer: GPUBuffer; bind: GPUBindGroup; shadowBind: GPUBindGroup; map?: GPUTexture }[] = [];
  const viewBind = (buffer: GPUBuffer, map: GPUTexture) => device.createBindGroup({ layout, entries: [{ binding: 0, resource: { buffer } }, { binding: 1, resource: map.createView() }, { binding: 2, resource: shadowSampler }] });
  type Draw = { mesh: Part; first: number; count: number; sheer: boolean; casts?: number }; // casts: 그림자 패스가 그리는 수 (화면 밖 그림자만 드리우는 것까지)
  let plans: { bind: GPUBindGroup; draws: Draw[]; shadow?: { map: GPUTexture; bind: GPUBindGroup } }[] = [];

  return {
    /** 이번 프레임의 3D 묶음들(같은 눈으로 이어진 mesh 명령)을 GPU 버퍼에 올린다. 그 뒤 draw(pass, 묶음 번호) */
    prepare(batches: MeshCmd[][], width: number, height: number) {
      plans = [];
      for (const m of loaded.values()) (m.used = 0), m.poses.clear();
      boneCount = 0;
      let n = 0;
      // 명령 c 의 k 번째 입체를 인스턴스 버퍼에 쓴다 (bone: 뼈 행렬의 첫 번호)
      const put = (c: MeshCmd, k: number, tint: readonly number[], bone: number) => {
        if ((n + 1) * INSTANCE_FLOATS > instances.length) {
          const bigger = new Float32Array(instances.length * 2);
          bigger.set(instances);
          instances = bigger;
        }
        const o = n++ * INSTANCE_FLOATS, a = instances, at = c.at, s = k * MESH_STRIDE;
        a[o] = at[s], a[o + 1] = at[s + 1], a[o + 2] = at[s + 2], a[o + 3] = at[s + 3];
        a[o + 4] = at[s + 5], a[o + 5] = at[s + 6], a[o + 6] = at[s + 7], a[o + 7] = at[s + 8];
        a[o + 8] = tint[0], a[o + 9] = tint[1], a[o + 10] = tint[2], a[o + 11] = tint[3] * at[s + 4], a[o + 12] = c.unlit ? 0 : 1;
        const paint = c.mix ? paintOf(c) : NO_PAINT;
        a[o + 13] = paint[0], a[o + 14] = paint[1], a[o + 15] = paint[2], a[o + 16] = paint[3], a[o + 17] = bone;
      };
      batches.forEach((cmds, i) => {
        const view = cmds[0].view;
        while (views.length <= i) {
          const buffer = device.createBuffer({ size: UNIFORM_FLOATS * 4, usage: BUF.UNIFORM | BUF.COPY_DST });
          views.push({ buffer, bind: viewBind(buffer, noShadow), shadowBind: device.createBindGroup({ layout: shadowLayout, entries: [{ binding: 0, resource: { buffer } }] }) });
        }
        const vw = views[i], shade = view.light.shadow;
        if (shade && !vw.map) (vw.map = depthMap(SHADOW_SIZE)), (vw.bind = viewBind(vw.buffer, vw.map));
        const u = new Float32Array(UNIFORM_FLOATS), l = view.light, len = Math.hypot(l.from[0], l.from[1], l.from[2]) || 1;
        u.set(viewProjection(view, width, height), 0);
        u.set([view.eye[0], view.eye[1], view.eye[2], 1, l.from[0] / len, l.from[1] / len, l.from[2] / len, l.ambient], 16);
        if (l.fog) u.set([...parseColor(l.fog.color).slice(0, 3), 1, l.fog.start, l.fog.end, 0, 0], 24);
        const points = (l.points ?? []).slice(0, MAX_POINT_LIGHTS);
        u[32] = points.length;
        u.set(parseColor(l.color).slice(0, 3), SUN_AT);
        points.forEach((p, k) => u.set([p.x, p.y, p.z, p.r, ...parseColor(p.color).slice(0, 3), p.strength], POINT_AT + k * 8));
        const sm = shade ? shadowProjection(view, shade.range) : undefined;
        if (shade && sm) u.set([...sm, shade.strength, 1, 1 / (SHADOW_SIZE * SHADOW_DEPTH * 2), 0], SHADOW_AT);
        device.queue.writeBuffer(vw.buffer, 0, u);
        // 안 비치는 것은 입체별로 모아 인스턴스로, 비치는 것은 눈에서 먼 것부터 하나씩
        const draws: Draw[] = [];
        // 묶는 열쇠: 입체·지형은 정의 그 자체, 뼈대로 옮기는 모델은 모델 + 재질 (자세가 달라도 한 번에 그린다), 그 밖의 모델은 그림 + 자세 (같은 시간의 같은 클립이면 꼭짓점을 함께 쓴다)
        const shapeOf = (c: MeshCmd): Shape => {
          const src = "model" in c.mesh ? sourceOf(c.mesh.model) : undefined, rig = "model" in c.mesh ? rigOf(c.mesh, c.pose) : undefined;
          if ("model" in c.mesh && c.pose && src && rig) return rigShape(c.mesh, c.pose, src, rig);
          const parts = "model" in c.mesh ? modelParts(c.mesh, c.pose) : meshOf(c.mesh);
          return { parts, bound: bounds.get(parts), bone: 0 };
        };
        const keyOf = (c: MeshCmd): object | string => (!("model" in c.mesh) ? c.mesh : rigOf(c.mesh, c.pose) ? `rig|${c.mesh.model}|${c.mesh.rough}|${c.mesh.metal}` : `pose|${c.mesh.model}|${c.mesh.scale ?? 1}|${c.mesh.rough}|${c.mesh.metal}|${c.pose ? poseKey(c.pose) : ""}`);
        const groups = new Map<object | string, MeshCmd[]>();
        for (const c of cmds) {
          const key = keyOf(c);
          groups.get(key)?.push(c) ?? groups.set(key, [c]);
        }
        const clear: { c: MeshCmd; k: number; far: number; shape: Shape }[] = []; // 비치는 입체 (명령, 그 안 번호, 눈에서의 거리², 모양)
        // 시야 밖 입체는 보내지 않는다 (화면이 바뀌지 않는다: 조금이라도 걸칠 수 있으면 그린다)
        const dist = Math.hypot(view.target[0] - view.eye[0], view.target[1] - view.eye[1], view.target[2] - view.eye[2]) || 1;
        const seen = frustum(view, width, height, depthRange(dist)[1]);
        // 그림자를 켜면 화면 밖이어도 그림자 네모 안의 안 비치는 입체는 그림자만 드리운다 (본 패스는 seen 개만, 그림자 패스는 그 뒤까지)
        // 그림자 상자 안인가: 입체를 감싸는 공(발 자리 둘레 반지름)을 빛 좌표로 옮겨 네모(-1..1)·깊이(0..1)와 겹치는지 본다
        const casts = (bound: Sphere, x: number, y: number, z: number, scale: number) => {
          if (!sm || !shade) return false;
          const r = (Math.hypot(bound.x, bound.y, bound.z) + bound.r) * Math.abs(scale), rx = r / (shade.range / 2), rz = r / (shade.range * SHADOW_DEPTH * 2);
          const lx = sm[0] * x + sm[4] * y + sm[8] * z + sm[12], ly = sm[1] * x + sm[5] * y + sm[9] * z + sm[13], lz = sm[2] * x + sm[6] * y + sm[10] * z + sm[14];
          return Math.abs(lx) <= 1 + rx && Math.abs(ly) <= 1 + rx && lz >= -rz && lz <= 1 + rz;
        };
        for (const [key, list] of groups) {
          const first = n, rigged = typeof key === "string" && key.startsWith("rig|");
          let shape = shapeOf(list[0]);
          const offscreen: { c: MeshCmd; k: number; tint: number[]; bone: number }[] = [];
          for (const c of list) {
            if (rigged && c !== list[0]) shape = shapeOf(c); // 조각은 같고 자세(뼈 번호·감싸는 공)만 다르다
            const tint = parseColor(c.color), at = c.at, { bound, bone } = shape;
            for (let k = 0, s = 0; s < at.length; k++, s += MESH_STRIDE) {
              const sheerOne = at[s + 4] < 1 || tint[3] < 1;
              if (bound && !seen(bound, at[s], at[s + 1], at[s + 2], at[s + 3], at[s + 5], at[s + 6], at[s + 7], at[s + 8])) {
                if (shade && !sheerOne && casts(bound, at[s], at[s + 1], at[s + 2], at[s + 3])) offscreen.push({ c, k, tint, bone });
                continue;
              }
              if (sheerOne) clear.push({ c, k, shape, far: (at[s] - view.eye[0]) ** 2 + (at[s + 1] - view.eye[1]) ** 2 + (at[s + 2] - view.eye[2]) ** 2 });
              else put(c, k, tint, bone);
            }
          }
          const shown = n - first;
          for (const o of offscreen) put(o.c, o.k, o.tint, o.bone);
          if (n > first) for (const mesh of shape.parts) draws.push({ mesh, first, count: shown, sheer: false, casts: n - first });
        }
        for (const { c, k, shape } of clear.sort((p, q) => q.far - p.far)) {
          for (const mesh of shape.parts) draws.push({ mesh, first: n, count: 1, sheer: true });
          put(c, k, parseColor(c.color), shape.bone);
        }
        plans.push({ bind: vw.bind, draws, ...(shade && vw.map ? { shadow: { map: vw.map, bind: vw.shadowBind } } : {}) });
      });
      if (ibuf.size < n * INSTANCE_FLOATS * 4) {
        ibuf.destroy();
        ibuf = device.createBuffer({ size: instances.byteLength, usage: BUF.VERTEX | BUF.COPY_DST });
      }
      if (n) device.queue.writeBuffer(ibuf, 0, instances, 0, n * INSTANCE_FLOATS);
      if (bbuf.size < boneCount * 64) {
        bbuf.destroy();
        bbuf = device.createBuffer({ size: bones.byteLength, usage: BUF.STORAGE | BUF.COPY_DST });
        boneBind = bonesBind();
      }
      if (boneCount) device.queue.writeBuffer(bbuf, 0, bones, 0, boneCount * 16);
    },
    /** prepare 뒤, 본 패스 전에: 그림자를 켠 묶음마다 빛 쪽에서 본 깊이를 그림자 지도에 그린다 (비치는 입체는 드리우지 않는다) */
    shadows(enc: GPUCommandEncoder) {
      for (const plan of plans) {
        if (!plan.shadow) continue;
        const pass = enc.beginRenderPass({ colorAttachments: [], depthStencilAttachment: { view: plan.shadow.map.createView(), depthClearValue: 1, depthLoadOp: "clear", depthStoreOp: "store" } });
        pass.setBindGroup(0, plan.shadow.bind);
        pass.setBindGroup(1, boneBind);
        pass.setVertexBuffer(1, ibuf);
        for (const d of plan.draws) {
          const count = d.casts ?? d.count;
          if (!d.mesh.count || d.sheer || !count) continue;
          pass.setPipeline(shadowPipe[d.mesh.skin ? 1 : 0]);
          if (d.mesh.skin) pass.setVertexBuffer(2, d.mesh.skin);
          pass.setVertexBuffer(0, d.mesh.buffer);
          if (d.mesh.index) {
            pass.setIndexBuffer(d.mesh.index, "uint32");
            pass.drawIndexed(d.mesh.count, count, 0, 0, d.first);
          } else pass.draw(d.mesh.count, count, 0, d.first);
        }
        pass.end();
      }
    },
    draw(pass: GPURenderPassEncoder, batch: number) {
      const plan = plans[batch];
      pass.setBindGroup(0, plan.bind);
      pass.setBindGroup(2, boneBind);
      pass.setVertexBuffer(1, ibuf);
      for (const d of plan.draws) {
        if (!d.mesh.count || !d.count) continue;
        pass.setPipeline((d.sheer ? sheer : solid)[d.mesh.skin ? 1 : 0]);
        if (d.mesh.skin) pass.setVertexBuffer(2, d.mesh.skin);
        pass.setBindGroup(1, d.mesh.texture);
        pass.setVertexBuffer(0, d.mesh.buffer);
        if (d.mesh.index) {
          pass.setIndexBuffer(d.mesh.index, "uint32");
          pass.drawIndexed(d.mesh.count, d.count, 0, 0, d.first);
        } else pass.draw(d.mesh.count, d.count, 0, d.first);
      }
    },
  };
}
