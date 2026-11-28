// 렌더러 인터페이스와 만들기. 지금 백엔드는 WebGPU 하나다 (2026-11-28 결정: 그리기를 한 번만 구현한다).
// WebGPU 가 없는 브라우저는 renderer: null → browser.ts 가 미지원 안내를 띄운다. 3D 는 나중에 같은 인터페이스·WebGPU 위에 올린다.
import { createWebGpuRenderer } from "./render-webgpu.ts";
import type { Frame, MeasureText } from "../sim/draw.ts";
import type { GameDef } from "../sim/types.ts";

export interface Renderer {
  readonly kind: "webgpu";
  /** HUD 글자 너비 (정렬용) */
  measure: MeasureText;
  draw(frame: Frame): void;
}

/** WebGPU 렌더러를 만든다. 이 브라우저에서 쓸 수 없으면 이유와 함께 renderer: null */
export async function createRenderer(canvas: HTMLCanvasElement, def: GameDef, onLost?: (reason: string) => void): Promise<{ renderer: Renderer } | { renderer: null; reason: string }> {
  try {
    // ?present=readback: 캔버스 출력이 안 되는 소프트웨어 GPU(CI 헤드리스)용. 그리기는 똑같이 WebGPU
    const present = new URLSearchParams(location.search).get("present") === "readback" ? "readback" : "canvas";
    const pixelSprites = Object.values(def.sprites ?? {}).flatMap((sp) => ("pixels" in sp ? [sp] : []));
    const r = await createWebGpuRenderer(canvas, pixelSprites, onLost, present, def.post);
    return r ? { renderer: r } : { renderer: null, reason: navigator.gpu ? "WebGPU 어댑터를 얻지 못했다" : "이 브라우저에 WebGPU 가 없다" };
  } catch (e) {
    return { renderer: null, reason: `WebGPU 초기화 실패: ${String(e)}` };
  }
}
