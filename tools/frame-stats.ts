// 스크린샷 PNG 가 빈 화면(거의 한 색)인지 본다 (browser-smoke.mjs·thumbnails.ts). 사람 눈 확인 전에 기계가 먼저 거른다.
//   색은 채널마다 16단계로 묶어 세고, 가장 많은 색이 화면 거의 전부면 빈 화면이다 (검은 화면, 지운 색만 나온 화면, 그리기가 멈춘 화면).
import type { Page } from "playwright";

export interface FrameStats {
  /** 가장 많은 색이 차지하는 비율 (0~1) */
  dominant: number;
  /** 서로 다른 색 수 (16단계로 묶은 뒤) */
  colors: number;
}

/** 가장 많은 색이 이 비율 이상이면 빈 화면 (나머지 색이 화면의 0.5% 도 안 된다) */
export const BLANK_DOMINANT = 0.995;

/** PNG 를 그 페이지에서 풀어 색 통계를 낸다 (Chromium·Firefox 공통 API 만 쓴다) */
export function frameStats(page: Page, png: Buffer): Promise<FrameStats> {
  return page.evaluate(async (b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const img = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
    const canvas = new OffscreenCanvas(img.width, img.height);
    const g = canvas.getContext("2d")!;
    g.drawImage(img, 0, 0);
    const px = g.getImageData(0, 0, img.width, img.height).data;
    const counts = new Map<number, number>();
    for (let i = 0; i < px.length; i += 4) {
      const key = ((px[i] >> 4) << 8) | ((px[i + 1] >> 4) << 4) | (px[i + 2] >> 4);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    let top = 0;
    for (const n of counts.values()) top = Math.max(top, n);
    return { dominant: top / (px.length / 4), colors: counts.size };
  }, png.toString("base64"));
}

/** 빈 화면이면 이유 문자열, 아니면 undefined */
export function blankReason(s: FrameStats): string | undefined {
  if (s.dominant >= BLANK_DOMINANT) return `빈 화면: 한 색이 화면의 ${(s.dominant * 100).toFixed(2)}% (색 ${s.colors}개). 그리기가 안 됐거나 화면에 아무것도 없다`;
}
