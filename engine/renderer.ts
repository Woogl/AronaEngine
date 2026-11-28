// 렌더러 선택: WebGPU 를 먼저 쓰고, 없거나 실패하면 Canvas2D 로 폴백한다. 둘 다 같은 그리기 목록(draw.ts)을 그린다.
//   ?renderer=canvas 또는 ?renderer=webgpu 로 강제할 수 있다 (webgpu 강제인데 안 되면 그래도 canvas 로 돈다).
import { createCanvasRenderer } from "./render-canvas.ts";
import { createWebGpuRenderer } from "./render-webgpu.ts";
import type { Frame, MeasureText } from "./draw.ts";
import type { GameDef } from "./types.ts";

export interface Renderer {
  readonly kind: "webgpu" | "canvas2d";
  /** HUD 글자 너비 (정렬용) */
  measure: MeasureText;
  draw(frame: Frame): void;
}

export async function createRenderer(canvas: HTMLCanvasElement, def: GameDef, prefer = new URLSearchParams(location.search).get("renderer")): Promise<Renderer> {
  if (prefer !== "canvas") {
    try {
      const sprites = Object.values(def.sprites ?? {});
      const gpu = await createWebGpuRenderer(canvas, sprites);
      if (gpu) return gpu;
    } catch (e) {
      console.warn("WebGPU 초기화 실패, Canvas2D 로 폴백:", e);
    }
  }
  return createCanvasRenderer(canvas);
}
