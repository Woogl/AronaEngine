// 3D 그리기 (WebGPU): 그리기 목록의 mesh 명령을 깊이 버퍼로 그린다. 같은 입체는 인스턴스로 한 번에, 비치는(alpha) 것은 먼 것부터 나중에.
// 가져온 모델(glTF)은 자세(클립·시간)마다 CPU 에서 꼭짓점을 옮겨(gltf-pose.ts) 올리고, 같은 자세인 것끼리 인스턴스로 그린다. 텍스처는 재질의 바탕 텍스처 하나.
// 빛은 한 방향 빛 + 고른 빛(하늘 쪽 면이 조금 더 밝다) + 점광원(glow, 가까운 MAX_POINT_LIGHTS 개) + 안개, unlit 은 빛 없이 제 색. 눈의 축은 sim 의 viewAxes 와 같은 값을 쓴다 (판정과 화면이 어긋나지 않게).
import type { GltfModel } from "./gltf.ts";
import { clipTime, poseModel } from "./gltf-pose.ts";
import { buildMesh, MESH_VERTEX_FLOATS } from "./mesh-build.ts";
import { boundOf, frustum, type Sphere } from "./mesh-cull.ts";
import { parseColor } from "./render-atlas.ts";
import { MAX_POINT_LIGHTS, viewAxes, type View3d } from "../sim/camera.ts";
import { MESH_STRIDE, type DrawCmd } from "../sim/draw.ts";
import type { ModelSpriteDef, SolidSpriteDef, TerrainDef } from "../sim/types.ts";

/** 풀어 놓은 모델 (이름 → glTF 와 그 안 그림들). renderer.ts 가 정의의 models 를 풀어 넘긴다 */
export type DecodedModels = Record<string, { gltf: GltfModel; images: (ImageBitmap | undefined)[] }>;
/** 모델 자세를 나누는 시간 단위 (초): 이보다 가까운 시간은 같은 자세로 보고 꼭짓점을 함께 쓴다 */
const POSE_STEP = 1 / 60;

export type MeshCmd = Extract<DrawCmd, { k: "mesh" }>;
/** 깊이 버퍼 형식 (2D 파이프라인도 3D 를 쓰는 게임에서는 같은 패스에 그리므로 이 형식을 안다) */
export const DEPTH_FORMAT: GPUTextureFormat = "depth24plus";

const BUF = { COPY_DST: 8, INDEX: 16, VERTEX: 32, UNIFORM: 64 };
const TEX = { COPY_DST: 2, TEXTURE_BINDING: 4, RENDER_ATTACHMENT: 16 };
const INSTANCE_FLOATS = 17; // 자리 x·y·z + 배율, 자세 쿼터니언 x·y·z·w, 곱하는 색 r·g·b·a (투명도를 곱한 값), 빛 받기 (1 = 받는다, 0 = unlit), 바꾸는 색 r·g·b + 정도 (look.tint·mix)
const NO_PAINT = [0, 0, 0, 0];
/** mesh 명령의 바꾸는 색 (rgb + 정도) */
const paintOf = (c: MeshCmd) => [...parseColor(c.tint ?? "#fff").slice(0, 3), Math.min(1, Math.max(0, c.mix ?? 0))];
const POINT_AT = 36; // uniform 안 점광원 자리 (vec4 x·y·z·r 와 vec4 r·g·b·세기를 MAX_POINT_LIGHTS 개)
const UNIFORM_FLOATS = POINT_AT + MAX_POINT_LIGHTS * 8; // viewProj 16 + eye 4 + light 4 + fogColor 4 + fog 4 + 점광원 수 4 + 점광원들
/** 가까운·먼 면: 눈에서 바라보는 점까지 거리의 배수. 가까운 면은 NEAR_MIN px 보다 가깝게 두지 않고 (1인칭처럼 거리가 아주 짧은 카메라) 먼 면은 그만큼 함께 민다 */
const NEAR_RATIO = 0.02, NEAR_MIN = 1, FAR_RATIO = 100;
const depthRange = (dist: number): [number, number] => {
  const near = Math.max(dist * NEAR_RATIO, NEAR_MIN);
  return [near, (near * FAR_RATIO) / NEAR_RATIO];
};

const SHADER = /* wgsl */ `
struct Point { at: vec4f, color: vec4f };
struct U { viewProj: mat4x4f, eye: vec4f, light: vec4f, fogColor: vec4f, fog: vec4f, count: vec4f, points: array<Point, ${MAX_POINT_LIGHTS}> };
@group(0) @binding(0) var<uniform> u: U;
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
};
struct VOut { @builtin(position) clip: vec4f, @location(0) normal: vec3f, @location(1) color: vec4f, @location(2) world: vec3f, @location(3) uv: vec2f, @location(4) lit: f32, @location(5) paint: vec4f };

fn spin(q: vec4f, p: vec3f) -> vec3f {
  return p + 2.0 * cross(q.xyz, cross(q.xyz, p) + q.w * p);
}

@vertex fn vs(v: VIn) -> VOut {
  let world = spin(v.turn, v.pos * v.place.w) + v.place.xyz;
  var o: VOut;
  o.clip = u.viewProj * vec4f(world, 1.0);
  o.normal = spin(v.turn, v.normal);
  o.color = vec4f(v.color * v.tint.rgb, v.tint.a);
  o.world = world;
  o.uv = v.uv;
  o.lit = v.lit;
  o.paint = v.paint;
  return o;
}

@fragment fn fs(o: VOut) -> @location(0) vec4f {
  let n = normalize(o.normal);
  let direct = max(dot(n, u.light.xyz), 0.0);
  let sky = 0.75 + 0.25 * (0.5 + 0.5 * n.z); // 고른 빛: 하늘을 보는 면이 조금 더 밝다
  let base = mix(o.color.rgb * textureSample(tex, samp, o.uv).rgb, o.paint.rgb, o.paint.a); // 2D 의 tint·mix 와 같이 빛 받기 전 색을 바꾼다
  var light = vec3f(u.light.w * sky + (1.0 - u.light.w) * direct);
  // 점광원: 반지름까지 제곱으로 흐려지고, 빛을 등진 면도 조금 받는다 (바닥이 고르게 물든다)
  for (var i = 0u; i < u32(u.count.x); i++) {
    let p = u.points[i];
    let d = p.at.xyz - o.world;
    let dist = length(d);
    let fall = clamp(1.0 - dist / max(p.at.w, 0.000001), 0.0, 1.0);
    let face = 0.35 + 0.65 * max(dot(n, d / max(dist, 0.000001)), 0.0);
    light += p.color.rgb * (p.color.w * fall * fall * face);
  }
  var rgb = base * mix(vec3f(1.0), light, o.lit); // unlit(lit 0) 은 제 색 그대로
  if (u.fogColor.a > 0.5) {
    let d = distance(o.world, u.eye.xyz);
    rgb = mix(rgb, u.fogColor.rgb, clamp((d - u.fog.x) / max(u.fog.y - u.fog.x, 0.000001), 0.0, 1.0));
  }
  return vec4f(rgb * o.color.a, o.color.a); // 미리 곱한 알파 (2D 파이프라인과 같은 섞기 식)
}
`;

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
  const module = device.createShaderModule({ code: SHADER });
  const layout = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: 3, buffer: {} }] });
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
  const vertex: GPUVertexState = {
    module,
    entryPoint: "vs",
    buffers: [
      { arrayStride: MESH_VERTEX_FLOATS * 4, attributes: [...[0, 1, 2].map((l) => ({ shaderLocation: l, offset: l * 12, format: "float32x3" as GPUVertexFormat })), { shaderLocation: 6, offset: 36, format: "float32x2" as GPUVertexFormat }] },
      { arrayStride: INSTANCE_FLOATS * 4, stepMode: "instance", attributes: [...[3, 4, 5].map((l) => ({ shaderLocation: l, offset: (l - 3) * 16, format: "float32x4" as GPUVertexFormat })), { shaderLocation: 7, offset: 48, format: "float32" as GPUVertexFormat }, { shaderLocation: 8, offset: 52, format: "float32x4" as GPUVertexFormat }] },
    ],
  };
  const blend: GPUBlendState = { color: { srcFactor: "one", dstFactor: "one-minus-src-alpha" }, alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha" } };
  const pipeline = (depthWrite: boolean) =>
    device.createRenderPipelineAsync({
      layout: device.createPipelineLayout({ bindGroupLayouts: [layout, texLayout] }),
      vertex,
      fragment: { module, entryPoint: "fs", targets: [{ format, blend }] },
      primitive: { topology: "triangle-list", cullMode: "back", frontFace: "cw" }, // 좌표가 왼손 좌표계라 바깥에서 본 면이 시계 방향이다
      depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: depthWrite, depthCompare: "less" },
      multisample: { count: samples },
    });
  const [solid, sheer] = await Promise.all([pipeline(true), pipeline(false)]);

  /** 그릴 조각 하나: 꼭짓점 버퍼 (+ 삼각형 번호 버퍼) 와 텍스처 */
  type Part = { buffer: GPUBuffer; count: number; index?: GPUBuffer; texture: GPUBindGroup };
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
  const loaded = new Map<string, { textures: GPUBindGroup[]; indices: GPUBuffer[]; rest: Map<number, Part[]>; slots: GPUBuffer[][]; used: number }>();
  const modelParts = (sp: ModelSpriteDef, pose: MeshCmd["pose"]): Part[] => {
    const src = Object.hasOwn(models, sp.model) ? models[sp.model] : undefined;
    if (!src) return [];
    let m = loaded.get(sp.model);
    if (!m) loaded.set(sp.model, (m = { textures: src.images.map((im) => (im ? textureOf(im) : white)), indices: [], rest: new Map(), slots: [], used: 0 }));
    const scale = sp.scale ?? 1, clip = pose && Object.hasOwn(src.gltf.clips, pose.clip) ? src.gltf.clips[pose.clip] : undefined;
    const fixed = clip ? undefined : m.rest.get(scale); // 쉬는 자세는 배율마다 한 번만 만든다
    if (fixed) return fixed;
    const fc = clip && pose?.from && Object.hasOwn(src.gltf.clips, pose.from.clip) ? src.gltf.clips[pose.from.clip] : undefined;
    const from = fc && pose?.from ? { clip: fc, seconds: clipTime(fc, pose.from.seconds, pose.from.loop), mix: pose.from.mix } : undefined;
    const posed = poseModel(src.gltf, scale, clip, clip && pose ? clipTime(clip, pose.seconds, pose.loop) : 0, from);
    const slot = clip ? (m.slots[m.used] ??= []) : [];
    if (clip) m.used++;
    const parts = posed.map((p, i): Part => {
      m.indices[i] ??= upload(p.indices, BUF.INDEX);
      const image = src.gltf.materials[p.material]?.image;
      return { buffer: (slot[i] = upload(p.vertices, BUF.VERTEX, slot[i])), count: p.indices.length, index: m.indices[i], texture: image === undefined ? white : (m.textures[image] ?? white) };
    });
    bounds.set(parts, boundOf(posed.map((p) => p.vertices)));
    if (!clip) m.rest.set(scale, parts);
    return parts;
  };
  let instances = new Float32Array(INSTANCE_FLOATS * 256);
  let ibuf = device.createBuffer({ size: instances.byteLength, usage: BUF.VERTEX | BUF.COPY_DST });
  const views: { buffer: GPUBuffer; bind: GPUBindGroup }[] = []; // 눈마다 유니폼 하나 (한 프레임에 여러 3D 씬이 겹칠 수 있다)
  type Draw = { mesh: Part; first: number; count: number; sheer: boolean };
  let plans: { bind: GPUBindGroup; draws: Draw[] }[] = [];

  return {
    /** 이번 프레임의 3D 묶음들(같은 눈으로 이어진 mesh 명령)을 GPU 버퍼에 올린다. 그 뒤 draw(pass, 묶음 번호) */
    prepare(batches: MeshCmd[][], width: number, height: number) {
      plans = [];
      for (const m of loaded.values()) m.used = 0;
      let n = 0;
      // 명령 c 의 k 번째 입체를 인스턴스 버퍼에 쓴다
      const put = (c: MeshCmd, k: number, tint: readonly number[]) => {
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
        a[o + 13] = paint[0], a[o + 14] = paint[1], a[o + 15] = paint[2], a[o + 16] = paint[3];
      };
      batches.forEach((cmds, i) => {
        const view = cmds[0].view;
        while (views.length <= i) {
          const buffer = device.createBuffer({ size: UNIFORM_FLOATS * 4, usage: BUF.UNIFORM | BUF.COPY_DST });
          views.push({ buffer, bind: device.createBindGroup({ layout, entries: [{ binding: 0, resource: { buffer } }] }) });
        }
        const u = new Float32Array(UNIFORM_FLOATS), l = view.light, len = Math.hypot(l.from[0], l.from[1], l.from[2]) || 1;
        u.set(viewProjection(view, width, height), 0);
        u.set([view.eye[0], view.eye[1], view.eye[2], 1, l.from[0] / len, l.from[1] / len, l.from[2] / len, l.ambient], 16);
        if (l.fog) u.set([...parseColor(l.fog.color).slice(0, 3), 1, l.fog.start, l.fog.end, 0, 0], 24);
        const points = (l.points ?? []).slice(0, MAX_POINT_LIGHTS);
        u[32] = points.length;
        points.forEach((p, k) => u.set([p.x, p.y, p.z, p.r, ...parseColor(p.color).slice(0, 3), p.strength], POINT_AT + k * 8));
        device.queue.writeBuffer(views[i].buffer, 0, u);
        // 안 비치는 것은 입체별로 모아 인스턴스로, 비치는 것은 눈에서 먼 것부터 하나씩
        const draws: Draw[] = [];
        // 묶는 열쇠: 입체·지형은 정의 그 자체, 모델은 그림 + 자세 (같은 시간의 같은 클립이면 꼭짓점을 함께 쓴다)
        const partsOf = (c: MeshCmd) => ("model" in c.mesh ? modelParts(c.mesh, c.pose) : meshOf(c.mesh));
        const keyOf = (c: MeshCmd): object | string => (!("model" in c.mesh) ? c.mesh : `${c.mesh.model}|${c.mesh.scale ?? 1}|${c.pose ? `${c.pose.clip}|${c.pose.loop}|${Math.round(c.pose.seconds / POSE_STEP)}${c.pose.from ? `|${c.pose.from.clip}|${c.pose.from.loop}|${Math.round(c.pose.from.seconds / POSE_STEP)}|${Math.round(c.pose.from.mix * 32)}` : ""}` : ""}`);
        const groups = new Map<object | string, MeshCmd[]>();
        for (const c of cmds) groups.get(keyOf(c))?.push(c) ?? groups.set(keyOf(c), [c]);
        const clear: { c: MeshCmd; k: number; far: number }[] = []; // 비치는 입체 (명령, 그 안 번호, 눈에서의 거리²)
        // 시야 밖 입체는 보내지 않는다 (화면이 바뀌지 않는다: 조금이라도 걸칠 수 있으면 그린다)
        const dist = Math.hypot(view.target[0] - view.eye[0], view.target[1] - view.eye[1], view.target[2] - view.eye[2]) || 1;
        const seen = frustum(view, width, height, depthRange(dist)[1]);
        for (const list of groups.values()) {
          const first = n, parts = partsOf(list[0]), bound = bounds.get(parts);
          for (const c of list) {
            const tint = parseColor(c.color), at = c.at;
            for (let k = 0, s = 0; s < at.length; k++, s += MESH_STRIDE) {
              if (bound && !seen(bound, at[s], at[s + 1], at[s + 2], at[s + 3], at[s + 5], at[s + 6], at[s + 7], at[s + 8])) continue;
              if (at[s + 4] < 1 || tint[3] < 1) clear.push({ c, k, far: (at[s] - view.eye[0]) ** 2 + (at[s + 1] - view.eye[1]) ** 2 + (at[s + 2] - view.eye[2]) ** 2 });
              else put(c, k, tint);
            }
          }
          if (n > first) for (const mesh of parts) draws.push({ mesh, first, count: n - first, sheer: false });
        }
        for (const { c, k } of clear.sort((p, q) => q.far - p.far)) {
          for (const mesh of partsOf(c)) draws.push({ mesh, first: n, count: 1, sheer: true });
          put(c, k, parseColor(c.color));
        }
        plans.push({ bind: views[i].bind, draws });
      });
      if (ibuf.size < n * INSTANCE_FLOATS * 4) {
        ibuf.destroy();
        ibuf = device.createBuffer({ size: instances.byteLength, usage: BUF.VERTEX | BUF.COPY_DST });
      }
      if (n) device.queue.writeBuffer(ibuf, 0, instances, 0, n * INSTANCE_FLOATS);
    },
    draw(pass: GPURenderPassEncoder, batch: number) {
      const plan = plans[batch];
      pass.setBindGroup(0, plan.bind);
      pass.setVertexBuffer(1, ibuf);
      for (const d of plan.draws) {
        if (!d.mesh.count) continue;
        pass.setPipeline(d.sheer ? sheer : solid);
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
