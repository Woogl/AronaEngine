// 녹화용 이미지 코덱: Playwright 스크린샷 PNG 를 픽셀로 풀고, 프레임들을 움직이는 GIF 로 묶는다 (외부 의존성 없음).
import { inflateSync } from "node:zlib";

export interface Rgba {
  width: number;
  height: number;
  data: Uint8Array; // RGBA, 행 우선
}

/** 8비트 RGB/RGBA, 비인터레이스 PNG 만 (Playwright 스크린샷 형식) */
export function decodePng(buf: Uint8Array): Rgba {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let width = 0;
  let height = 0;
  let bpp = 0;
  const idat: Uint8Array[] = [];
  for (let p = 8; p < buf.length; ) {
    const len = dv.getUint32(p);
    const type = String.fromCharCode(...buf.subarray(p + 4, p + 8));
    const body = buf.subarray(p + 8, p + 8 + len);
    if (type === "IHDR") {
      width = dv.getUint32(p + 8);
      height = dv.getUint32(p + 12);
      const [depth, color, , , interlace] = body.subarray(8, 13);
      if (depth !== 8 || (color !== 2 && color !== 6) || interlace !== 0) throw new Error(`지원하지 않는 PNG (깊이 ${depth}, 색 ${color}, 인터레이스 ${interlace})`);
      bpp = color === 6 ? 4 : 3;
    } else if (type === "IDAT") idat.push(body);
    else if (type === "IEND") break;
    p += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * bpp;
  const px = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const src = y * (stride + 1) + 1;
    const row = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? px[row + x - bpp] : 0;
      const b = y > 0 ? px[row - stride + x] : 0;
      const c = x >= bpp && y > 0 ? px[row - stride + x - bpp] : 0;
      const v = raw[src + x];
      let pred = 0;
      if (filter === 1) pred = a;
      else if (filter === 2) pred = b;
      else if (filter === 3) pred = (a + b) >> 1;
      else if (filter === 4) {
        const pa = Math.abs(b - c);
        const pb = Math.abs(a - c);
        const pc = Math.abs(a + b - 2 * c);
        pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      px[row + x] = (v + pred) & 255;
    }
  }
  if (bpp === 4) return { width, height, data: px };
  const data = new Uint8Array(width * height * 4);
  for (let i = 0, j = 0; i < px.length; i += 3, j += 4) (data[j] = px[i]), (data[j + 1] = px[i + 1]), (data[j + 2] = px[i + 2]), (data[j + 3] = 255);
  return { width, height, data };
}

const key15 = (d: Uint8Array, i: number) => ((d[i] >> 3) << 10) | ((d[i + 1] >> 3) << 5) | (d[i + 2] >> 3);

/** 모든 프레임에서 가장 많이 쓰인 색 256개 (5비트 칸 평균) → 전역 팔레트와 15비트 색 → 팔레트 번호 표 */
function buildPalette(frames: Rgba[]): { palette: Uint8Array; lut: Uint8Array } {
  const count = new Float64Array(32768);
  const sum = new Float64Array(32768 * 3);
  for (const f of frames)
    for (let i = 0; i < f.data.length; i += 4) {
      const k = key15(f.data, i);
      count[k]++;
      sum[k * 3] += f.data[i];
      sum[k * 3 + 1] += f.data[i + 1];
      sum[k * 3 + 2] += f.data[i + 2];
    }
  const used = [...count.keys()].filter((k) => count[k] > 0).sort((a, b) => count[b] - count[a]).slice(0, 256);
  const palette = new Uint8Array(768);
  used.forEach((k, i) => {
    for (let c = 0; c < 3; c++) palette[i * 3 + c] = Math.round(sum[k * 3 + c] / count[k]);
  });
  const lut = new Uint8Array(32768);
  for (let k = 0; k < 32768; k++) {
    if (!count[k]) continue;
    const r = ((k >> 10) << 3) + 4;
    const g = (((k >> 5) & 31) << 3) + 4;
    const b = ((k & 31) << 3) + 4;
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < used.length; i++) {
      const d = (palette[i * 3] - r) ** 2 + (palette[i * 3 + 1] - g) ** 2 + (palette[i * 3 + 2] - b) ** 2;
      if (d < bestD) (bestD = d), (best = i);
    }
    lut[k] = best;
  }
  used.forEach((k, i) => (lut[k] = i)); // 팔레트에 든 칸은 자기 색 (칸 중심 기준 최근접이 옆 칸으로 밀리지 않게)
  return { palette, lut };
}

/** GIF LZW (최소 코드 크기 8). 디코더와 같은 시점에 코드 크기를 늘리고, 표가 차면 clear 를 보낸다 */
export function lzwEncode(indices: Uint8Array): Uint8Array {
  const clear = 256;
  const eoi = 257;
  const out: number[] = [];
  let acc = 0;
  let bits = 0;
  let size = 9;
  const emit = (code: number) => {
    acc |= code << bits;
    bits += size;
    while (bits >= 8) out.push(acc & 255), (acc >>>= 8), (bits -= 8);
  };
  const dict = new Map<number, number>();
  let next = eoi + 1;
  emit(clear);
  let prefix = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const key = prefix * 256 + indices[i];
    const hit = dict.get(key);
    if (hit !== undefined) {
      prefix = hit;
      continue;
    }
    emit(prefix);
    if (next === 4096) {
      emit(clear);
      dict.clear();
      next = eoi + 1;
      size = 9;
    } else {
      if (next >= 1 << size) size++;
      dict.set(key, next++);
    }
    prefix = indices[i];
  }
  emit(prefix);
  emit(eoi);
  if (bits > 0) out.push(acc & 255);
  return Uint8Array.from(out);
}

/** 움직이는 GIF (무한 반복). delays 는 프레임마다 1/100초. 앞 프레임과 달라진 사각형만 담고, 같은 프레임은 앞 프레임 시간에 합친다 */
export function encodeGif(frames: Rgba[], delays: number[]): Uint8Array {
  const { width: w, height: h } = frames[0];
  if (frames.some((f) => f.width !== w || f.height !== h)) throw new Error("프레임 크기가 서로 다르다");
  const { palette, lut } = buildPalette(frames);
  const indexed = frames.map((f) => {
    const ix = new Uint8Array(w * h);
    for (let i = 0; i < ix.length; i++) ix[i] = lut[key15(f.data, i * 4)];
    return ix;
  });
  const parts: { x: number; y: number; w: number; h: number; ix: Uint8Array; delay: number }[] = [];
  indexed.forEach((ix, n) => {
    let x0 = 0;
    let y0 = 0;
    let x1 = w - 1;
    let y1 = h - 1;
    if (n > 0) {
      const prev = indexed[n - 1];
      (x0 = w), (y0 = h), (x1 = -1), (y1 = -1);
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++)
          if (ix[y * w + x] !== prev[y * w + x]) (x0 = Math.min(x0, x)), (x1 = Math.max(x1, x)), (y0 = Math.min(y0, y)), (y1 = Math.max(y1, y));
      if (x1 < 0) {
        parts[parts.length - 1].delay += delays[n];
        return;
      }
    }
    const cw = x1 - x0 + 1;
    const crop = new Uint8Array(cw * (y1 - y0 + 1));
    for (let y = y0; y <= y1; y++) crop.set(ix.subarray(y * w + x0, y * w + x1 + 1), (y - y0) * cw);
    parts.push({ x: x0, y: y0, w: cw, h: y1 - y0 + 1, ix: crop, delay: delays[n] });
  });
  const bytes: number[] = [];
  const u16 = (v: number) => bytes.push(v & 255, (v >> 8) & 255);
  bytes.push(...Buffer.from("GIF89a"));
  u16(w);
  u16(h);
  bytes.push(0xf7, 0, 0, ...palette); // 전역 팔레트 256색
  bytes.push(0x21, 0xff, 11, ...Buffer.from("NETSCAPE2.0"), 3, 1, 0, 0, 0); // 무한 반복
  const chunks: Uint8Array[] = [Uint8Array.from(bytes)];
  for (const p of parts) {
    const head: number[] = [0x21, 0xf9, 4, 0x04, p.delay & 255, (p.delay >> 8) & 255, 0, 0, 0x2c]; // 처리: 그대로 둠 (다음 프레임이 위에 덧그림)
    for (const v of [p.x, p.y, p.w, p.h]) head.push(v & 255, (v >> 8) & 255);
    head.push(0, 8);
    const data = lzwEncode(p.ix);
    const body: number[] = [];
    for (let i = 0; i < data.length; i += 255) {
      const n = Math.min(255, data.length - i);
      body.push(n);
      for (let j = 0; j < n; j++) body.push(data[i + j]);
    }
    body.push(0);
    chunks.push(Uint8Array.from(head), Uint8Array.from(body));
  }
  chunks.push(Uint8Array.of(0x3b));
  return Buffer.concat(chunks);
}
