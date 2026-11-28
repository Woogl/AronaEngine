// 글자 그리기: HUD·결과 문구를 2D 캔버스에 그린다. WebGPU 렌더러가 이 캔버스를 텍스처로 올려 그린다 (폴백 렌더러가 아니다).
import type { DrawCmd, MeasureText } from "../sim/draw.ts";

/** 게임 글자의 글꼴. 빌드·개발 서버가 Noto Sans KR 을 함께 실어(tools/font.ts) 기계마다 같게 그려진다. 실리지 않은 글자는 시스템 글꼴로 */
export const FONT_FAMILY = `"Noto Sans KR", system-ui, sans-serif`;
const font = (size: number) => `bold ${size}px ${FONT_FAMILY}`;

const FONT_WAIT_MS = 3000;
/** 묶음 글꼴이 준비될 때까지 기다린다 (첫 화면부터 그 글꼴로 그리게). 글꼴이 실리지 않았거나 못 읽거나 너무 오래 걸리면 시스템 글꼴로 시작한다 (늦게 온 글꼴은 그때부터 쓰인다) */
export const fontReady = (): Promise<unknown> =>
  Promise.race([document.fonts.load(font(16)).catch(() => undefined), new Promise((done) => setTimeout(done, FONT_WAIT_MS))]);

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
  g.globalAlpha = c.alpha ?? 1;
  if (c.shadow) {
    g.fillStyle = "rgba(0,0,0,0.55)"; // 그림자: 어떤 배경에서도 읽히게
    const o = Math.max(1, c.size / 10);
    g.fillText(c.text, c.x + o, c.y + o);
  }
  g.fillStyle = c.color;
  g.fillText(c.text, c.x, c.y);
  g.globalAlpha = 1;
}
