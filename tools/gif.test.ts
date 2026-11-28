// tools/gif.ts: PNG 풀기와 GIF 묶기를 테스트용 인코더·디코더로 왕복해 픽셀이 그대로인지 본다.
import assert from "node:assert/strict";
import { test } from "node:test";
import { deflateSync } from "node:zlib";
import { decodePng, encodeGif, type Rgba } from "./gif.ts";

/** 테스트용 PNG: 행마다 필터 0~4 를 돌려 쓴다 (crc 는 decodePng 가 보지 않아 0) */
function pngOf(img: Rgba, bpp: 3 | 4): Uint8Array {
  const stride = img.width * bpp;
  const px = new Uint8Array(stride * img.height);
  for (let i = 0, j = 0; i < img.data.length; i += 4) for (let c = 0; c < bpp; c++) px[j++] = img.data[i + c];
  const raw = new Uint8Array((stride + 1) * img.height);
  for (let y = 0; y < img.height; y++) {
    const filter = y % 5;
    raw[y * (stride + 1)] = filter;
    for (let x = 0; x < stride; x++) {
      const at = (dx: number, dy: number) => (x - dx >= 0 && y - dy >= 0 ? px[(y - dy) * stride + x - dx] : 0);
      const [a, b, c] = [at(bpp, 0), at(0, 1), at(bpp, 1)];
      const p = a + b - c;
      const paeth = Math.abs(p - a) <= Math.abs(p - b) && Math.abs(p - a) <= Math.abs(p - c) ? a : Math.abs(p - b) <= Math.abs(p - c) ? b : c;
      const pred = [0, a, b, (a + b) >> 1, paeth][filter];
      raw[y * (stride + 1) + 1 + x] = (px[y * stride + x] - pred) & 255;
    }
  }
  const chunk = (type: string, body: Uint8Array) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(body.length);
    head.write(type, 4, "latin1");
    return Buffer.concat([head, body, Buffer.alloc(4)]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(img.width);
  ihdr.writeUInt32BE(img.height, 4);
  ihdr.set([8, bpp === 4 ? 6 : 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

/** 테스트용 GIF 디코더: 전역 팔레트·처리 1(그대로 둠) 만. 프레임마다 합성한 RGB 와 시간 */
function decodeGif(buf: Uint8Array): { frames: Uint8Array[]; delays: number[] } {
  assert.equal(Buffer.from(buf.subarray(0, 6)).toString("latin1"), "GIF89a");
  const w = buf[6] | (buf[7] << 8);
  const h = buf[8] | (buf[9] << 8);
  const palette = buf.subarray(13, 13 + 768);
  const screen = new Uint8Array(w * h * 3);
  const frames: Uint8Array[] = [];
  const delays: number[] = [];
  let p = 13 + 768;
  let delay = 0;
  for (;;) {
    const tag = buf[p++];
    if (tag === 0x3b) break;
    if (tag === 0x21) {
      const label = buf[p++];
      if (label === 0xf9) delay = buf[p + 2] | (buf[p + 3] << 8);
      while (buf[p] !== 0) p += buf[p] + 1;
      p++;
      continue;
    }
    assert.equal(tag, 0x2c);
    const [x0, y0, fw] = [0, 2, 4].map((o) => buf[p + o] | (buf[p + o + 1] << 8));
    p += 9;
    assert.equal(buf[p++], 8);
    const data: number[] = [];
    while (buf[p] !== 0) data.push(...buf.subarray(p + 1, p + 1 + buf[p])), (p += buf[p] + 1);
    p++;
    const out: number[] = [];
    let dict: number[][] = [];
    let size = 9;
    let prev: number[] | undefined;
    for (let bit = 0; ; ) {
      let code = 0;
      for (let i = 0; i < size; i++, bit++) code |= ((data[bit >> 3] >> (bit & 7)) & 1) << i;
      if (code === 256) {
        dict = Array.from({ length: 258 }, (_, i) => [i]);
        size = 9;
        prev = undefined;
        continue;
      }
      if (code === 257) break;
      const entry = code < dict.length ? dict[code] : [...prev!, prev![0]];
      if (prev && dict.length < 4096) dict.push([...prev, entry[0]]);
      out.push(...entry);
      prev = entry;
      if (dict.length === 1 << size && size < 12) size++;
    }
    out.forEach((ix, i) => {
      const s = ((y0 + Math.floor(i / fw)) * w + x0 + (i % fw)) * 3;
      screen.set(palette.subarray(ix * 3, ix * 3 + 3), s);
    });
    frames.push(screen.slice());
    delays.push(delay);
  }
  return { frames, delays };
}

const rgbOf = (img: Rgba) => img.data.filter((_, i) => i % 4 !== 3);

test("decodePng: RGB·RGBA 와 필터 0~4 를 원래 픽셀로 푼다", () => {
  const img: Rgba = { width: 7, height: 10, data: new Uint8Array(7 * 10 * 4).map((_, i) => (i % 4 === 3 ? 255 : (i * 37 + (i >> 3) * 11) & 255)) };
  assert.deepEqual(decodePng(pngOf(img, 4)), img);
  assert.deepEqual(decodePng(pngOf(img, 3)), img);
});

test("encodeGif: 256색 이하 프레임은 픽셀 그대로 왕복하고, 같은 프레임은 앞 프레임 시간에 합친다", () => {
  const w = 120;
  const h = 90;
  // 8의 배수 색 256개 (5비트 칸마다 색 하나라 팔레트가 정확하다). 노이즈라 LZW 표가 여러 번 차서 clear 까지 거친다
  const color = (n: number) => [(n & 7) * 32, ((n >> 3) & 7) * 32, (n >> 6) * 64];
  const frame = (shift: number): Rgba => {
    const data = new Uint8Array(w * h * 4);
    for (let i = 0; i < w * h; i++) data.set([...color((i * 2654435761 + shift) >>> 24), 255], i * 4);
    return { width: w, height: h, data };
  };
  const moved = frame(1);
  for (let y = 30; y < 40; y++) for (let x = 50; x < 70; x++) moved.data.set([224, 224, 192, 255], (y * w + x) * 4); // 일부만 바뀐 프레임
  const frames = [frame(1), moved, moved, frame(1 << 24)];
  const gif = decodeGif(encodeGif(frames, [5, 5, 5, 200]));
  assert.deepEqual(gif.delays, [5, 10, 200]);
  assert.deepEqual(gif.frames, [frames[0], frames[1], frames[3]].map(rgbOf));
});
