// 글자 그리기: HUD·결과 문구를 2D 캔버스에 그린다. WebGPU 렌더러가 이 캔버스를 텍스처로 올려 그린다 (폴백 렌더러가 아니다).
import type { DrawCmd, MeasureText } from "../sim/draw.ts";

export const font = (size: number) => `bold ${size}px system-ui, sans-serif`;

/** 글자 너비 (draw.ts 가 오른쪽·가운데 정렬에 쓴다) */
export function measurer(g: CanvasRenderingContext2D): MeasureText {
  return (text, size) => {
    g.font = font(size);
    return g.measureText(text).width;
  };
}

/** 글자 명령 하나를 그린다 (그림자 포함) */
export function drawText(g: CanvasRenderingContext2D, c: Extract<DrawCmd, { k: "text" }>) {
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
