// 가져오기 검증기: 조립이 읽은 모델·그림을 화면에 올리기 전에 본다. 파서(engine/browser/gltf.ts)가 읽어 내도 브라우저에서 깨지거나 너무 무거운 것을 조립 오류로 잡는다.
//   모델: 숫자가 아닌 자리·법선·UV·애니메이션 값, 꼭짓점 수를 넘는 삼각형 번호, 거꾸로 가는 애니메이션 시간, 삼각형 수·파일 크기 상한, 들어 있는 텍스처의 형식·변 길이
//   그림 (images/*.png): 변 길이·파일 크기 상한
//   (없는 파일·쓰지 않는 파일·확장자와 다른 내용·glTF 구조는 assemble.ts 와 파서가 이미 본다)
import type { GltfModel } from "../engine/browser/gltf.ts";

/** 상한: 텍스처 한 변은 WebGPU 가 모든 기기에서 보장하는 최대 (maxTextureDimension2D 기본값), 나머지는 한 HTML 에 담는 샘플 게임 기준 */
export const IMPORT_LIMITS = {
  /** 텍스처·그림 한 변 (px) */
  textureSide: 8192,
  /** 모델 하나의 삼각형 수 (모든 메시·재질 합) */
  modelTriangles: 50_000,
  /** 모델 파일 (.glb, .gltf 는 묶은 뒤) 바이트 */
  modelBytes: 8 * 1024 * 1024,
  /** 그림 파일 바이트 */
  imageBytes: 8 * 1024 * 1024,
};

const mb = (n: number) => `${(n / 1024 / 1024).toFixed(1)}MB`;

/** PNG·JPEG 바이트의 [너비, 높이] (읽지 못하면 undefined) */
export function imageSize(bytes: Uint8Array): [number, number] | undefined {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length >= 24 && v.getUint32(0) === 0x89504e47 && v.getUint32(12) === 0x49484452) return [v.getUint32(16), v.getUint32(20)];
  if (bytes.length < 4 || v.getUint16(0) !== 0xffd8) return undefined;
  // JPEG: 표시(0xFFxx)와 길이로 조각을 건너뛰며 SOF0~SOF15 (DHT·JPG·DAC 빼고) 에서 높이·너비를 읽는다
  for (let i = 2; i + 9 <= bytes.length; ) {
    if (bytes[i] !== 0xff) return undefined;
    const marker = bytes[i + 1];
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return [v.getUint16(i + 7), v.getUint16(i + 5)];
    i += 2 + v.getUint16(i + 2);
  }
  return undefined;
}

/** 그림 한 변·크기 오류 (limit: 한 변 상한 px) */
function sideErrors(what: string, size: [number, number] | undefined, limit: number): string[] {
  if (!size) return [`${what}: 크기를 읽지 못했다 (PNG·JPEG 만 받는다)`];
  const [w, h] = size;
  if (!w || !h) return [`${what}: 크기가 0 (${w}×${h})`];
  return Math.max(w, h) > limit ? [`${what}: ${w}×${h} 는 한 변 상한 ${limit}px 를 넘는다 (줄이거나 나눈다)`] : [];
}

/** 그림은 스프라이트 아틀라스에 둘레 1px 씩 띄워 들어간다 (engine/browser/render-atlas.ts) */
const ATLAS_GAP = 2;

/** images/*.png 하나의 오류 (PNG 서명·IHDR 은 조립이 먼저 본다) */
export function pictureErrors(bytes: Uint8Array): string[] {
  const errs = sideErrors("그림", imageSize(bytes), IMPORT_LIMITS.textureSide - ATLAS_GAP);
  if (bytes.length > IMPORT_LIMITS.imageBytes) errs.push(`파일 ${mb(bytes.length)} 는 상한 ${mb(IMPORT_LIMITS.imageBytes)} 를 넘는다`);
  return errs;
}

const finite = (a: ArrayLike<number> | undefined) => {
  if (a) for (let i = 0; i < a.length; i++) if (!Number.isFinite(a[i])) return false;
  return true;
};

/** 읽어 낸 모델 하나의 오류 (bytes: .glb 바이트 수) */
export function modelErrors(model: GltfModel, bytes: number): string[] {
  const errs: string[] = [];
  let triangles = 0;
  model.meshes.forEach((mesh, m) =>
    mesh.primitives.forEach((p, k) => {
      const what = `meshes[${m}].primitives[${k}]`, count = p.positions.length / 3;
      triangles += p.indices.length / 3;
      for (const [name, a] of [["POSITION", p.positions], ["NORMAL", p.normals], ["TEXCOORD_0", p.uvs], ["COLOR_0", p.colors], ["WEIGHTS_0", p.weights]] as const)
        if (!finite(a)) errs.push(`${what}.${name}: 숫자가 아닌 값 (NaN·Infinity) 이 있다`);
      p.targets.forEach((t, i) => finite(t) || errs.push(`${what}.targets[${i}]: 숫자가 아닌 값이 있다`));
      if (p.indices.length % 3) errs.push(`${what}: 삼각형 번호 수 ${p.indices.length} 가 3 의 배수가 아니다`);
      let top = 0;
      for (const i of p.indices) top = Math.max(top, i);
      if (p.indices.length && top >= count) errs.push(`${what}: 삼각형 번호 ${top} 가 꼭짓점 수 ${count} 를 넘는다`);
    }),
  );
  if (triangles > IMPORT_LIMITS.modelTriangles) errs.push(`삼각형 ${triangles}개는 모델 하나 상한 ${IMPORT_LIMITS.modelTriangles} 을 넘는다 (Blender Decimate 등으로 줄인다)`);
  if (bytes > IMPORT_LIMITS.modelBytes) errs.push(`파일 ${mb(bytes)} 는 상한 ${mb(IMPORT_LIMITS.modelBytes)} 를 넘는다`);
  for (const [name, clip] of Object.entries(model.clips))
    clip.tracks.forEach((t, i) => {
      const what = `애니메이션 "${name}" 트랙 ${i}`;
      if (!finite(t.times) || !finite(t.values)) errs.push(`${what}: 숫자가 아닌 값이 있다`);
      else if (t.times.some((s, j) => j > 0 && s < t.times[j - 1])) errs.push(`${what}: 키 시간이 거꾸로 간다`);
    });
  model.images.forEach((im, i) => errs.push(...sideErrors(`images[${i}] (${im.mime})`, imageSize(im.bytes), IMPORT_LIMITS.textureSide)));
  return errs;
}
