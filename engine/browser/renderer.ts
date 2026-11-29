// 렌더러 인터페이스와 만들기. 지금 백엔드는 WebGPU 하나다 (2026-11-28 결정: 그리기를 한 번만 구현한다).
// WebGPU 가 없는 브라우저는 renderer: null → browser.ts 가 미지원 안내를 띄운다. 3D 도 같은 인터페이스·WebGPU 위에 올린다.
import { parseGlb } from "./gltf.ts";
import type { DecodedImages } from "./render-atlas.ts";
import type { DecodedModels } from "./render-mesh.ts";
import { createWebGpuRenderer } from "./render-webgpu.ts";
import type { Frame, MeasureText } from "../sim/draw.ts";
import { is3d } from "../sim/solid.ts";
import type { GameDef, TransitionDef } from "../sim/types.ts";

export interface Renderer {
  readonly kind: "webgpu";
  /** HUD 글자 너비 (정렬용) */
  measure: MeasureText;
  draw(frame: Frame): void;
  /** 화면에 오른 프레임 수 (readback 출력은 비동기라 그린 뒤 늦게 오르고, 그동안 draw 는 건너뛴다) */
  presented(): number;
  /** 마지막 draw 가 보낸 프레임을 GPU 가 끝내면 풀리는 Promise (그 draw 가 그리지 않고 건너뛰었으면 undefined). browser.ts 가 GPU 시간을 재는 데 쓴다 */
  done(): Promise<void> | undefined;
}

/** 정의의 images (PNG data URI) 를 RGBA 픽셀로 푼다. 브라우저의 PNG 디코더를 쓴다 */
async function decodeImages(def: GameDef): Promise<DecodedImages> {
  const out: DecodedImages = {};
  await Promise.all(
    Object.entries(def.images ?? {}).map(async ([name, im]) => {
      const bitmap = await createImageBitmap(await (await fetch(im.src)).blob(), { premultiplyAlpha: "none", colorSpaceConversion: "none" });
      const g = new OffscreenCanvas(im.width, im.height).getContext("2d", { willReadFrequently: true });
      if (!g) throw new Error(`이미지 "${name}" 를 풀 2D 캔버스를 얻지 못했다`);
      g.drawImage(bitmap, 0, 0);
      bitmap.close();
      out[name] = { width: im.width, height: im.height, data: g.getImageData(0, 0, im.width, im.height).data };
    }),
  );
  return out;
}

/** 정의의 models (.glb data URI) 를 풀고, 그 안의 그림(PNG·JPEG)을 브라우저의 디코더로 푼다 */
async function decodeModels(def: GameDef): Promise<DecodedModels> {
  const out: DecodedModels = {};
  await Promise.all(
    Object.entries(def.models ?? {}).map(async ([name, m]) => {
      const gltf = parseGlb(new Uint8Array(await (await fetch(m.src)).arrayBuffer()));
      const images = await Promise.all(gltf.images.map((im) => createImageBitmap(new Blob([im.bytes.slice()], { type: im.mime }), { premultiplyAlpha: "none", colorSpaceConversion: "none" })));
      out[name] = { gltf, images };
    }),
  );
  return out;
}

/** 후처리 패스가 필요한 게임: 게임·씬에 post 가 있거나, 셰이더로 그리는 화면 전환(pixelate·dissolve)을 쓴다 */
export function needsPost(def: GameDef): boolean {
  const shader = (t?: TransitionDef) => t?.kind === "pixelate" || t?.kind === "dissolve";
  return [def, ...Object.values(def.scenes ?? {})].some(
    (d) => !!d.post || shader(d.transition) || Object.values(d.transitionOn ?? {}).some(shader),
  );
}

/** WebGPU 렌더러를 만든다. 이 브라우저에서 쓸 수 없으면 이유와 함께 renderer: null (cause "images" = 게임 그림을 풀지 못함, "webgpu" = WebGPU 를 못 씀) */
export async function createRenderer(canvas: HTMLCanvasElement, def: GameDef, onLost?: (reason: string) => void): Promise<{ renderer: Renderer } | { renderer: null; reason: string; cause: "webgpu" | "images" }> {
  let images: DecodedImages, models: DecodedModels;
  try {
    [images, models] = await Promise.all([decodeImages(def), decodeModels(def)]);
  } catch (e) {
    return { renderer: null, reason: `이미지·모델을 풀지 못했다 (images/ 의 PNG, models/ 의 glTF 가 깨졌는지 확인): ${String(e)}`, cause: "images" };
  }
  try {
    // ?present=readback: 캔버스 출력이 안 되는 소프트웨어 GPU(CI 헤드리스)용. 그리기는 똑같이 WebGPU
    const present = new URLSearchParams(location.search).get("present") === "readback" ? "readback" : "canvas";
    const sprites = Object.values(def.sprites ?? {}).flatMap((sp) => ("shapes" in sp || "bones" in sp || "solids" in sp || "model" in sp ? [] : [sp]));
    const use3d = Object.values(def.sprites ?? {}).some(is3d) || !!def.terrain || Object.values(def.scenes ?? {}).some((sc) => sc.terrain); // 3D 그림·지형이 있는 게임만 깊이 버퍼·멀티샘플을 붙인다
    const r = await createWebGpuRenderer(canvas, sprites, images, onLost, present, needsPost(def), use3d, models);
    return r ? { renderer: r } : { renderer: null, reason: navigator.gpu ? "WebGPU 어댑터를 얻지 못했다" : "이 브라우저에 WebGPU 가 없다", cause: "webgpu" };
  } catch (e) {
    return { renderer: null, reason: `WebGPU 초기화 실패: ${String(e)}`, cause: "webgpu" };
  }
}
