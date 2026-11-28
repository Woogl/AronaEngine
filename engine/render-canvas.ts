// Canvas2D 렌더러: 그리기 목록(draw.ts)을 2D 캔버스에 그린다. WebGPU 가 없는 기기·CI 의 폴백이며, 글자(HUD)는 WebGPU 일 때도 이것이 그린다.
import type { DrawCmd, Frame, MeasureText } from "./draw.ts";
import type { SpriteDef } from "./types.ts";

const spriteCache = new WeakMap<SpriteDef, HTMLCanvasElement>();

/** 문자열 픽셀아트 → 오프스크린 캔버스 (1문자 = 1픽셀, 그릴 때 엔티티 크기로 확대) */
export function spriteCanvas(sp: SpriteDef): HTMLCanvasElement {
  let c = spriteCache.get(sp);
  if (c) return c;
  c = document.createElement("canvas");
  c.width = sp.pixels[0].length;
  c.height = sp.pixels.length;
  const g = c.getContext("2d")!;
  sp.pixels.forEach((row, y) =>
    [...row].forEach((ch, x) => {
      if (ch === ".") return;
      g.fillStyle = sp.palette[ch];
      g.fillRect(x, y, 1, 1);
    }),
  );
  spriteCache.set(sp, c);
  return c;
}

const font = (size: number) => `bold ${size}px system-ui, sans-serif`;

/** HUD 글자 너비 (draw.ts 가 오른쪽·가운데 정렬에 쓴다) */
export function canvasMeasure(g: CanvasRenderingContext2D): MeasureText {
  return (text, size) => {
    g.font = font(size);
    return g.measureText(text).width;
  };
}

/** 명령 하나를 그린다 (WebGPU 렌더러도 글자는 이것으로 그린다) */
export function drawCmd(g: CanvasRenderingContext2D, c: DrawCmd) {
  if (c.k === "rect") {
    g.globalAlpha = c.alpha ?? 1;
    g.fillStyle = c.color;
    g.fillRect(c.x, c.y, c.w, c.h);
    g.globalAlpha = 1;
  } else if (c.k === "circle") {
    g.fillStyle = c.color;
    g.beginPath();
    g.arc(c.x, c.y, c.r, 0, Math.PI * 2);
    g.fill();
  } else if (c.k === "sprite") {
    if (c.flip) {
      g.save();
      g.translate(c.x + c.w, c.y);
      g.scale(-1, 1);
      g.drawImage(spriteCanvas(c.sprite), 0, 0, c.w, c.h);
      g.restore();
    } else g.drawImage(spriteCanvas(c.sprite), c.x, c.y, c.w, c.h);
  } else if (c.k === "vgradient") {
    const grad = g.createLinearGradient(0, c.y, 0, c.y + c.h);
    c.colors.forEach((col, i) => grad.addColorStop(i / (c.colors.length - 1), col));
    g.fillStyle = grad;
    g.fillRect(c.x, c.y, c.w, c.h);
  } else {
    g.font = font(c.size);
    g.textAlign = c.align;
    if (c.shadow) {
      g.fillStyle = "rgba(0,0,0,0.55)"; // 그림자: 어떤 배경에서도 읽히게
      const o = Math.max(1, c.size / 10);
      g.fillText(c.text, c.x + o, c.y + o);
    }
    g.fillStyle = c.color;
    g.fillText(c.text, c.x, c.y);
  }
}

export function createCanvasRenderer(canvas: HTMLCanvasElement) {
  const g = canvas.getContext("2d")!;
  return {
    kind: "canvas2d" as const,
    measure: canvasMeasure(g),
    draw(frame: Frame) {
      g.imageSmoothingEnabled = false;
      for (const c of frame.cmds) drawCmd(g, c);
    },
  };
}
