// glTF 2.0 바이너리(.glb) 읽기: 메시(자리·법선·UV·꼭짓점 색·뼈 가중치·모프 타깃)·재질(바탕색·바탕 텍스처)·노드·스킨·애니메이션을 풀어 낸다. DOM·GPU 를 모른다 (Node 의 조립·테스트도 쓴다).
// 지원 범위 (M8): 삼각형 primitive, 버퍼는 GLB 의 BIN 하나 (.gltf 는 tools/gltf-pack.ts 가 GLB 로 묶는다), 애니메이션 보간은 LINEAR·STEP (CUBICSPLINE 은 키 값만 써서 직선으로 잇는다). 좌표는 glTF 그대로 (오른손, +Y 위, +Z 앞): 엔진 좌표로는 gltf-pose.ts 가 바꾼다.

/** 노드: 부모에 대한 자리(t)·돌리기(r, 사원수 xyzw)·배율(s). parent 는 늘 자기보다 앞 번호 (부모 먼저 계산할 수 있게 순서를 바꿔 둔다) */
export interface GltfNode {
  name: string;
  parent: number;
  t: number[];
  r: number[];
  s: number[];
  mesh?: number;
  skin?: number;
}

/** 메시 조각 (재질 하나). 배열은 꼭짓점마다: positions·normals 3개씩, uvs 2개씩, colors 4개씩, joints·weights 4개씩. targets 는 모프 타깃마다 자리 차이 3개씩 */
export interface GltfPrimitive {
  positions: Float32Array;
  normals: Float32Array;
  uvs?: Float32Array;
  colors?: Float32Array;
  joints?: Uint16Array;
  weights?: Float32Array;
  indices: Uint32Array;
  material: number;
  targets: Float32Array[];
}

export interface GltfMesh {
  primitives: GltfPrimitive[];
  /** 모프 타깃의 기본 가중치 */
  weights: number[];
}

export interface GltfSkin {
  joints: number[];
  /** 뼈마다 4x4 행렬 (열 우선) */
  inverseBind: Float32Array;
}

/** 재질: 바탕색 [r, g, b, a] (0..1), 거칠기·금속성 (0..1, glTF 기본은 둘 다 1), 바탕 텍스처 (images 번호) */
export interface GltfMaterial {
  color: number[];
  rough: number;
  metal: number;
  image?: number;
}

/** 애니메이션 트랙: 노드의 t·r·s 나 모프 가중치(w)를 시간(초)에 따라 바꾼다. values 는 키마다 size 개 */
export interface GltfTrack {
  node: number;
  path: "t" | "r" | "s" | "w";
  times: Float32Array;
  values: Float32Array;
  size: number;
  step: boolean;
}

export interface GltfClip {
  seconds: number;
  tracks: GltfTrack[];
}

export interface GltfModel {
  nodes: GltfNode[];
  meshes: GltfMesh[];
  skins: GltfSkin[];
  materials: GltfMaterial[];
  /** 들어 있는 그림 파일 (PNG·JPEG 바이트) */
  images: { mime: string; bytes: Uint8Array }[];
  clips: Record<string, GltfClip>;
}

const GLB_MAGIC = 0x46546c67, CHUNK_JSON = 0x4e4f534a, CHUNK_BIN = 0x004e4942;
const SIZES: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
/** componentType → [바이트 수, 읽는 법, 정규화할 때 나누는 값] */
const COMPONENTS: Record<number, [number, (v: DataView, o: number) => number, number]> = {
  5120: [1, (v, o) => v.getInt8(o), 127],
  5121: [1, (v, o) => v.getUint8(o), 255],
  5122: [2, (v, o) => v.getInt16(o, true), 32767],
  5123: [2, (v, o) => v.getUint16(o, true), 65535],
  5125: [4, (v, o) => v.getUint32(o, true), 1],
  5126: [4, (v, o) => v.getFloat32(o, true), 1],
};
const TRIANGLES = 4;

/** 읽을 수 있는 필수 확장 (정수로 줄인 꼭짓점은 accessor 읽기가 그대로 푼다) */
const EXTENSIONS = ["KHR_mesh_quantization"];
type Json = Record<string, unknown>;
const list = (v: unknown): Json[] => (Array.isArray(v) ? (v as Json[]) : []);
const nums = (v: unknown, n: number, fallback: number[]): number[] => (Array.isArray(v) && v.length === n && v.every((x) => typeof x === "number") ? (v as number[]) : fallback);

/** .glb 바이트 → 모델. 형식이 틀리거나 지원하지 않는 것이 있으면 이유를 적어 던진다 */
export function parseGlb(bytes: Uint8Array): GltfModel {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 20 || view.getUint32(0, true) !== GLB_MAGIC) throw new Error("glb 파일이 아니다 (첫 4바이트가 glTF 가 아님)");
  if (view.getUint32(4, true) !== 2) throw new Error(`glTF 버전 ${view.getUint32(4, true)} 는 지원하지 않는다 (2 만)`);
  let json: Json | undefined, bin: Uint8Array | undefined;
  for (let at = 12; at + 8 <= bytes.byteLength; ) {
    const len = view.getUint32(at, true), kind = view.getUint32(at + 4, true);
    const body = bytes.subarray(at + 8, at + 8 + len);
    if (kind === CHUNK_JSON) json = JSON.parse(new TextDecoder().decode(body)) as Json;
    else if (kind === CHUNK_BIN) bin = body;
    at += 8 + len;
  }
  if (!json) throw new Error("glb 에 JSON 이 없다");
  // 꼭 필요하다고 적힌 확장 가운데 모르는 것(압축 등)이 있으면 빈 모델을 그리는 대신 알린다
  const unknown = (Array.isArray(json.extensionsRequired) ? (json.extensionsRequired as unknown[]) : []).filter((e) => !EXTENSIONS.includes(String(e)));
  if (unknown.length) throw new Error(`지원하지 않는 확장 ${unknown.join(", ")} (압축·텍스처 변환 없이 내보낸다)`);
  const data = bin ?? new Uint8Array(0);
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const views = list(json.bufferViews), accessors = list(json.accessors);

  /** accessor 를 숫자 배열로 (정규화된 정수는 0..1·-1..1 로) */
  const read = (index: unknown, what: string): { data: number[]; size: number } => {
    const a = typeof index === "number" ? accessors[index] : undefined;
    if (!a) throw new Error(`${what}: accessor ${String(index)} 가 없다`);
    if (a.sparse) throw new Error(`${what}: sparse accessor 는 지원하지 않는다`);
    const size = SIZES[String(a.type)], comp = COMPONENTS[Number(a.componentType)];
    if (!size || !comp) throw new Error(`${what}: accessor 형식 ${String(a.type)}/${String(a.componentType)} 을 모른다`);
    const count = Number(a.count), out = new Array<number>(count * size).fill(0);
    const bv = typeof a.bufferView === "number" ? views[a.bufferView] : undefined;
    if (!bv) return { data: out, size }; // bufferView 가 없으면 0 으로 채운 배열
    if (bv.buffer !== undefined && bv.buffer !== 0) throw new Error(`${what}: 버퍼는 GLB 의 BIN 하나만 지원한다`);
    const [bytesEach, get, norm] = comp;
    const start = Number(bv.byteOffset ?? 0) + Number(a.byteOffset ?? 0), stride = Number(bv.byteStride ?? 0) || size * bytesEach;
    if (start + (count - 1) * stride + size * bytesEach > data.byteLength) throw new Error(`${what}: 버퍼보다 긴 accessor`);
    for (let i = 0; i < count; i++) for (let k = 0; k < size; k++) {
      const v = get(dv, start + i * stride + k * bytesEach);
      out[i * size + k] = a.normalized ? Math.max(-1, v / norm) : v;
    }
    return { data: out, size };
  };

  const toSrgb = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
  const factor = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 1);
  /** glTF 의 baseColorFactor·COLOR_0 은 선형 값이고 렌더러는 그림(텍스처) 바이트처럼 sRGB 값으로 칠하므로 rgb 를 sRGB 로 바꾼다 (알파는 그대로) */
  const srgb = (c: number[]) => c.map((v, k) => (k === 3 ? v : toSrgb(v)));
  const materials: GltfMaterial[] = list(json.materials).map((m, i) => {
    const pbr = (m.pbrMetallicRoughness ?? {}) as Json;
    const base = pbr.baseColorTexture as Json | undefined;
    if (base && Number(base.texCoord ?? 0) !== 0) throw new Error(`materials[${i}]: 바탕 텍스처는 첫 UV(TEXCOORD_0)만 지원한다`);
    const tex = base?.index;
    const image = typeof tex === "number" ? list(json.textures)[tex]?.source : undefined;
    return { color: srgb(nums(pbr.baseColorFactor, 4, [1, 1, 1, 1])), rough: factor(pbr.roughnessFactor), metal: factor(pbr.metallicFactor), ...(typeof image === "number" ? { image } : {}) };
  });
  materials.push({ color: [1, 1, 1, 1], rough: 1, metal: 0 }); // 재질이 없는 조각의 기본 재질 (마지막 번호)

  const images = list(json.images).map((im, i) => {
    const bv = typeof im.bufferView === "number" ? views[im.bufferView] : undefined;
    if (!bv) throw new Error(`images[${i}]: GLB 안에 든 그림만 지원한다 (uri 는 tools/gltf-pack.ts 가 묶어 넣는다)`);
    const start = Number(bv.byteOffset ?? 0);
    return { mime: String(im.mimeType ?? "image/png"), bytes: data.subarray(start, start + Number(bv.byteLength)) };
  });

  const meshes: GltfMesh[] = list(json.meshes).map((mesh, mi) => {
    const primitives = list(mesh.primitives).map((p, pi): GltfPrimitive => {
      const what = `meshes[${mi}].primitives[${pi}]`;
      if (p.mode !== undefined && p.mode !== TRIANGLES) throw new Error(`${what}: 삼각형(mode 4)만 지원한다 (mode ${String(p.mode)})`);
      const at = (p.attributes ?? {}) as Json;
      const positions = Float32Array.from(read(at.POSITION, `${what}.POSITION`).data);
      const count = positions.length / 3;
      const indices = p.indices === undefined ? Uint32Array.from({ length: count }, (_, i) => i) : Uint32Array.from(read(p.indices, `${what}.indices`).data);
      const color = at.COLOR_0 === undefined ? undefined : read(at.COLOR_0, `${what}.COLOR_0`);
      const prim: GltfPrimitive = {
        positions,
        normals: at.NORMAL === undefined ? flatNormals(positions, indices) : Float32Array.from(read(at.NORMAL, `${what}.NORMAL`).data),
        indices,
        material: typeof p.material === "number" ? p.material : materials.length - 1,
        targets: list(p.targets).map((t, ti) => Float32Array.from(read(t.POSITION, `${what}.targets[${ti}].POSITION`).data)),
      };
      if (at.TEXCOORD_0 !== undefined) prim.uvs = Float32Array.from(read(at.TEXCOORD_0, `${what}.TEXCOORD_0`).data);
      // 꼭짓점 색은 RGB 나 RGBA: 늘 4개씩으로 맞춘다
      if (color) prim.colors = Float32Array.from({ length: count * 4 }, (_, i) => {
          const k = i % 4, v = k < color.size ? color.data[Math.floor(i / 4) * color.size + k] : 1;
          return k < 3 ? toSrgb(v) : v;
        });
      if (at.JOINTS_0 !== undefined && at.WEIGHTS_0 !== undefined) {
        prim.joints = Uint16Array.from(read(at.JOINTS_0, `${what}.JOINTS_0`).data);
        prim.weights = Float32Array.from(read(at.WEIGHTS_0, `${what}.WEIGHTS_0`).data);
      }
      return prim;
    });
    return { primitives, weights: Array.isArray(mesh.weights) ? (mesh.weights as number[]) : [] };
  });

  // 노드: 부모가 늘 앞에 오게 순서를 바꾼다 (order[새 번호] = 옛 번호)
  const raw = list(json.nodes);
  const parentOf = new Array<number>(raw.length).fill(-1);
  raw.forEach((n, i) => {
    for (const c of Array.isArray(n.children) ? (n.children as number[]) : []) parentOf[c] = i;
  });
  const order: number[] = [], seen = new Set<number>();
  const visit = (i: number) => {
    if (seen.has(i)) return;
    seen.add(i);
    if (parentOf[i] >= 0) visit(parentOf[i]);
    order.push(i);
  };
  raw.forEach((_, i) => visit(i));
  const renumber = new Array<number>(raw.length).fill(-1);
  order.forEach((old, now) => (renumber[old] = now));
  const nodeAt = (old: unknown, what: string): number => {
    const now = typeof old === "number" ? renumber[old] : undefined;
    if (now === undefined || now < 0) throw new Error(`${what}: 없는 노드 ${String(old)}`);
    return now;
  };
  // 씬이 있으면 그 씬에 든 노드의 메시만 그린다 (씬 밖에 남은 노드·다른 씬은 그리지 않는다)
  const scene = list(json.scenes)[Number(json.scene ?? 0)];
  const shown = new Set<number>();
  const show = (i: number) => {
    if (shown.has(i) || !raw[i]) return;
    shown.add(i);
    for (const c of Array.isArray(raw[i].children) ? (raw[i].children as number[]) : []) show(c);
  };
  if (scene) for (const i of Array.isArray(scene.nodes) ? (scene.nodes as number[]) : []) show(i);
  else raw.forEach((_, i) => shown.add(i));
  const nodes: GltfNode[] = order.map((old) => {
    const n = raw[old];
    const m = nums(n.matrix, 16, []);
    const trs = m.length ? decompose(m) : { t: nums(n.translation, 3, [0, 0, 0]), r: nums(n.rotation, 4, [0, 0, 0, 1]), s: nums(n.scale, 3, [1, 1, 1]) };
    return { name: String(n.name ?? `node${old}`), parent: parentOf[old] < 0 ? -1 : renumber[parentOf[old]], ...trs, ...(typeof n.mesh === "number" && shown.has(old) ? { mesh: n.mesh } : {}), ...(typeof n.skin === "number" ? { skin: n.skin } : {}) };
  });

  const skins: GltfSkin[] = list(json.skins).map((s, i) => {
    const joints = (Array.isArray(s.joints) ? (s.joints as number[]) : []).map((j) => nodeAt(j, `skins[${i}].joints`));
    const inverseBind = s.inverseBindMatrices === undefined ? identities(joints.length) : Float32Array.from(read(s.inverseBindMatrices, `skins[${i}].inverseBindMatrices`).data);
    if (inverseBind.length !== joints.length * 16) throw new Error(`skins[${i}]: inverseBindMatrices 수가 joints 와 다르다`);
    return { joints, inverseBind };
  });

  const clips: Record<string, GltfClip> = {};
  list(json.animations).forEach((an, ai) => {
    const samplers = list(an.samplers);
    const tracks: GltfTrack[] = [];
    let seconds = 0;
    for (const ch of list(an.channels)) {
      const target = (ch.target ?? {}) as Json, sm = samplers[Number(ch.sampler)];
      const path = ({ translation: "t", rotation: "r", scale: "s", weights: "w" } as const)[String(target.path)];
      if (!sm || !path || typeof target.node !== "number") continue; // 모르는 대상(확장)은 건너뛴다
      const what = `animations[${ai}]`;
      const times = Float32Array.from(read(sm.input, `${what}.input`).data);
      let values = read(sm.output, `${what}.output`).data;
      // CUBICSPLINE 은 키마다 [들어오는 기울기, 값, 나가는 기울기]: 값만 쓴다
      if (sm.interpolation === "CUBICSPLINE") {
        const each = values.length / times.length / 3;
        values = Array.from({ length: times.length * each }, (_, i) => values[Math.floor(i / each) * each * 3 + each + (i % each)]);
      }
      if (!times.length) continue;
      seconds = Math.max(seconds, times[times.length - 1]);
      tracks.push({ node: nodeAt(target.node, what), path, times, values: Float32Array.from(values), size: values.length / times.length, step: sm.interpolation === "STEP" });
    }
    clips[String(an.name ?? `clip${ai}`)] = { seconds, tracks };
  });
  return { nodes, meshes, skins, materials, images, clips };
}

function identities(n: number): Float32Array {
  const out = new Float32Array(n * 16);
  for (let i = 0; i < n; i++) for (const k of [0, 5, 10, 15]) out[i * 16 + k] = 1;
  return out;
}

/** 법선이 없는 메시: 삼각형마다 면 법선 (각진 면) 을 세 꼭짓점에 더해 고르게 한다 */
function flatNormals(p: Float32Array, indices: Uint32Array): Float32Array {
  const n = new Float32Array(p.length);
  for (let i = 0; i + 2 < indices.length; i += 3) {
    const [a, b, c] = [indices[i] * 3, indices[i + 1] * 3, indices[i + 2] * 3];
    const e1 = [p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]], e2 = [p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]];
    const f = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    for (const v of [a, b, c]) for (let k = 0; k < 3; k++) n[v + k] += f[k];
  }
  for (let i = 0; i < n.length; i += 3) {
    const len = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1;
    for (let k = 0; k < 3; k++) n[i + k] /= len;
  }
  return n;
}

/** 4x4 행렬(열 우선, 기울임 없음)을 자리·돌리기(사원수)·배율로 나눈다 */
function decompose(m: number[]): { t: number[]; r: number[]; s: number[] } {
  const s = [Math.hypot(m[0], m[1], m[2]), Math.hypot(m[4], m[5], m[6]), Math.hypot(m[8], m[9], m[10])];
  const det = m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9]) + m[8] * (m[1] * m[6] - m[2] * m[5]);
  if (det < 0) s[0] = -s[0];
  const r = [0, 1, 2].map((c) => [0, 1, 2].map((row) => m[c * 4 + row] / (s[c] || 1))); // r[열][행]
  const [m00, m11, m22] = [r[0][0], r[1][1], r[2][2]];
  const tr = m00 + m11 + m22;
  let q: number[];
  if (tr > 0) {
    const k = Math.sqrt(tr + 1) * 2;
    q = [(r[1][2] - r[2][1]) / k, (r[2][0] - r[0][2]) / k, (r[0][1] - r[1][0]) / k, k / 4];
  } else if (m00 > m11 && m00 > m22) {
    const k = Math.sqrt(1 + m00 - m11 - m22) * 2;
    q = [k / 4, (r[0][1] + r[1][0]) / k, (r[2][0] + r[0][2]) / k, (r[1][2] - r[2][1]) / k];
  } else if (m11 > m22) {
    const k = Math.sqrt(1 + m11 - m00 - m22) * 2;
    q = [(r[0][1] + r[1][0]) / k, k / 4, (r[1][2] + r[2][1]) / k, (r[2][0] - r[0][2]) / k];
  } else {
    const k = Math.sqrt(1 + m22 - m00 - m11) * 2;
    q = [(r[2][0] + r[0][2]) / k, (r[1][2] + r[2][1]) / k, k / 4, (r[0][1] - r[1][0]) / k];
  }
  return { t: [m[12], m[13], m[14]], r: q, s };
}
