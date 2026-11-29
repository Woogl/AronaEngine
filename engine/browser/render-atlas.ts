// 스프라이트 아틀라스: 픽셀아트와 PNG 조각을 텍스처 한 장에 모은다 (smooth 조각은 가장자리 색 채우기). CSS 색 해석도 여기.
import type { ImageSpriteDef, PixelSpriteDef } from "../sim/types.ts";

/** CSS 색 → [r, g, b, a] (0..1). 16진수와 rgba(r, g, b, a) 는 직접, 그 밖은 2D 캔버스로 정규화  */
const colorCache = new Map<string, [number, number, number, number]>();
let probe: CanvasRenderingContext2D | null = null;
export function parseColor(css: string): [number, number, number, number] {
  const hit = colorCache.get(css);
  if (hit) return hit;
  let out: [number, number, number, number] = [0, 0, 0, 1];
  const s = css.trim();
  const hex = /^#([0-9a-f]{3,8})$/i.exec(s)?.[1];
  // 브라우저 정규형 "rgba(r, g, b, a)" 만 직접 읽고, 나머지(이름·hsl·CSS4 문법)는 2D 캔버스로 정규화
  const fn = /^rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)$/.exec(s);
  if (hex && [3, 4, 6, 8].includes(hex.length)) {
    const full = hex.length <= 4 ? [...hex].map((c) => c + c).join("") : hex;
    const n = (i: number) => parseInt(full.slice(i * 2, i * 2 + 2), 16) / 255;
    out = [n(0), n(1), n(2), full.length === 8 ? n(3) : 1];
  } else if (fn) {
    out = [Number(fn[1]) / 255, Number(fn[2]) / 255, Number(fn[3]) / 255, fn[4] === undefined ? 1 : Number(fn[4])];
  } else {
    probe ??= document.createElement("canvas").getContext("2d");
    if (probe) {
      probe.fillStyle = "#000";
      probe.fillStyle = s; // 브라우저가 이름 있는 색 등을 #rrggbb / rgba() 로 정규화
      const norm = String(probe.fillStyle);
      if (norm !== s) out = parseColor(norm);
    }
  }
  colorCache.set(css, out);
  return out;
}

/** 아틀라스에 올리는 그림: 문자 픽셀아트, 또는 가져온 PNG 의 한 조각 */
export type AtlasSprite = PixelSpriteDef | ImageSpriteDef;
/** 풀어 놓은 PNG (이름 → RGBA 픽셀). renderer.ts 가 정의의 images 를 풀어 넘긴다 */
export type DecodedImages = Record<string, { width: number; height: number; data: Uint8ClampedArray }>;

/** 스프라이트 아틀라스: 픽셀아트와 PNG 조각을 모두 한 텍스처에 (사이 1px 투명 여백). PNG 는 조각마다 따로 복사해 옆 조각 색이 번지지 않는다.
 *  키가 큰 그림부터 선반에 놓고, 너비 1024 로 높이가 maxSize(GPU 텍스처 한 변 한도)를 넘으면 너비를 두 배씩 넓힌다 (애니메이션 시트가 많은 게임).
 *  smooth 조각은 투명 픽셀의 색을 이웃 불투명 색으로 채운다 (투명도는 0 그대로): 선형 보간이 투명 칸의 검정을 섞어 가장자리가 어둡게 번지지 않게 */
export function buildAtlas(sprites: AtlasSprite[], images: DecodedImages, maxSize = 8192) {
  const size = (sp: AtlasSprite) => ("image" in sp ? [sp.frame[2], sp.frame[3]] : [sp.pixels[0].length, sp.pixels.length]);
  const order = [...sprites].sort((a, b) => size(b)[1] - size(a)[1]);
  const pack = (aw: number) => {
    const rects = new Map<AtlasSprite, [number, number, number, number]>();
    let x = 1, y = 1, rowH = 0;
    for (const sp of order) {
      const [w, h] = size(sp);
      if (x + w + 1 > aw) (x = 1), (y += rowH + 1), (rowH = 0);
      rects.set(sp, [x, y, w, h]);
      x += w + 1;
      rowH = Math.max(rowH, h);
    }
    let ah = 1;
    while (ah < y + rowH + 1) ah *= 2;
    return { rects, ah };
  };
  let aw = Math.max(1024, ...sprites.map((sp) => size(sp)[0] + 2)); // 넓은 그림도 한 줄에 들어가게
  let { rects, ah } = pack(aw);
  while (ah > maxSize && aw * 2 <= maxSize) ({ rects, ah } = pack((aw *= 2)));
  if (aw > maxSize || ah > maxSize) throw new Error(`스프라이트 아틀라스 ${aw}x${ah} 가 GPU 텍스처 한도 ${maxSize} 를 넘는다: 그림을 줄이거나 칸을 잘라 낸다`);
  const data = new Uint8Array(aw * ah * 4);
  for (const [sp, [ax, ay, w, h]] of rects) {
    if ("image" in sp) {
      const im = images[sp.image];
      if (!im) continue; // 풀지 못한 이미지는 투명하게 남긴다 (renderer.ts 가 오류를 알린다)
      const [fx, fy] = sp.frame;
      for (let py = 0; py < h; py++) data.set(im.data.subarray(((fy + py) * im.width + fx) * 4, ((fy + py) * im.width + fx + w) * 4), ((ay + py) * aw + ax) * 4);
      if (sp.smooth) bleed(data, aw, ax, ay, w, h);
      continue;
    }
    sp.pixels.forEach((row, py) =>
      [...row].forEach((ch, px) => {
        if (ch === ".") return;
        const [r, g, b, a] = parseColor(sp.palette[ch]);
        const i = ((ay + py) * aw + ax + px) * 4;
        data.set([Math.round(r * 255), Math.round(g * 255), Math.round(b * 255), Math.round(a * 255)], i);
      }),
    );
  }
  return { W: aw, H: ah, data, rects };
}

/** 칸 (ax, ay, w, h) 안의 투명 픽셀 색을 불투명 이웃의 평균으로 채운다 (몇 번 퍼뜨린다, 투명도는 그대로) */
const BLEED_PASSES = 4;
function bleed(data: Uint8Array, aw: number, ax: number, ay: number, w: number, h: number) {
  const done = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) done[y * w + x] = data[((ay + y) * aw + ax + x) * 4 + 3] > 0 ? 1 : 0;
  for (let pass = 0; pass < BLEED_PASSES; pass++) {
    const next = done.slice();
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        if (done[y * w + x]) continue;
        let r = 0, g = 0, b = 0, n = 0;
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx, ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= w || ny >= h || !done[ny * w + nx]) continue;
            const j = ((ay + ny) * aw + ax + nx) * 4;
            r += data[j], g += data[j + 1], b += data[j + 2], n++;
          }
        if (!n) continue;
        const i = ((ay + y) * aw + ax + x) * 4;
        data[i] = Math.round(r / n), data[i + 1] = Math.round(g / n), data[i + 2] = Math.round(b / n);
        next[y * w + x] = 1;
      }
    done.set(next);
  }
}
