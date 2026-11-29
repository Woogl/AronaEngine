// 스크린샷 회귀 비교: 다른 픽셀 비율·바뀐 영역, 보고서 줄
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { deflateSync } from "node:zlib";
import type { Rgba } from "./gif.ts";
import { diffShots, shotFiles, shotsReport } from "./shots-diff.ts";

const image = (w: number, h: number, paint: (x: number, y: number) => number): Rgba => {
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set([paint(x, y), 0, 0, 255], (y * w + x) * 4);
  return { width: w, height: h, data };
};

/** 테스트용 PNG (RGBA 8비트, 필터 없음) */
function png(img: Rgba): Uint8Array {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const chunk = (type: string, body: Uint8Array) => {
    const out = Buffer.alloc(12 + body.length);
    out.writeUInt32BE(body.length, 0);
    out.write(type, 4, "latin1");
    out.set(body, 8);
    let c = 0xffffffff;
    for (const b of out.subarray(4, 8 + body.length)) c = crcTable[(c ^ b) & 255] ^ (c >>> 8);
    out.writeUInt32BE((c ^ 0xffffffff) >>> 0, 8 + body.length);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(img.width, 0);
  head.writeUInt32BE(img.height, 4);
  head.set([8, 6, 0, 0, 0], 8);
  const raw = Buffer.alloc((img.width * 4 + 1) * img.height);
  for (let y = 0; y < img.height; y++) raw.set(img.data.subarray(y * img.width * 4, (y + 1) * img.width * 4), y * (img.width * 4 + 1) + 1);
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", head), chunk("IDAT", deflateSync(raw)), chunk("IEND", new Uint8Array())]);
}

test("diffShots: 같은 그림·작은 오차는 same, 다른 픽셀은 비율과 감싸는 사각형, 크기가 다르면 resized", () => {
  const a = image(100, 50, () => 100);
  assert.deepEqual(diffShots(a, image(100, 50, () => 100)), { kind: "same" });
  assert.deepEqual(diffShots(a, image(100, 50, () => 108)), { kind: "same" }); // 채널 오차 8 까지
  assert.deepEqual(diffShots(a, image(100, 50, (x, y) => (x < 7 && y < 7 ? 255 : 100))), { kind: "same" }); // 49픽셀: 50개 미만
  assert.deepEqual(diffShots(a, image(100, 50, (x, y) => (x >= 10 && x < 30 && y >= 5 && y < 15 ? 200 : 100))), { kind: "changed", ratio: 0.04, box: { x: 10, y: 5, w: 20, h: 10 } });
  assert.deepEqual(diffShots(a, image(50, 50, () => 100)), { kind: "resized", from: "100×50", to: "50×50" });
});

test("shotsReport: 스모크·썸네일만 견주고 바뀜·새로 생김·없어짐을 적는다", () => {
  const root = mkdtempSync(join(tmpdir(), "shots-"));
  const put = (dir: string, file: string, img: Rgba) => (mkdirSync(join(root, dir, "thumbs"), { recursive: true }), writeFileSync(join(root, dir, file), png(img)));
  const flat = image(40, 20, () => 50), half = image(40, 20, (x) => (x < 20 ? 250 : 50));
  put("base", "a-smoke.png", flat), put("base", "thumbs/a.png", flat), put("base", "gone-smoke.png", flat), put("base", "a-touch.png", flat);
  put("next", "a-smoke.png", half), put("next", "thumbs/a.png", flat), put("next", "thumbs/b.png", flat), put("next", "a-touch.png", half);
  assert.deepEqual(shotFiles(join(root, "next")), ["a-smoke.png", "thumbs/a.png", "thumbs/b.png"]);
  const report = shotsReport(join(root, "base"), join(root, "next"));
  assert.match(report[0], /달라진 스크린샷 3개 \(전체 3개\)/);
  assert.deepEqual(report.slice(1), ["- `a-smoke.png` 바뀜: 픽셀 50.0%, 바뀐 영역 x 0 y 0 크기 20×20", "- `thumbs/b.png` 새로 생김", "- `gone-smoke.png` 없어짐"]);
  assert.deepEqual(shotsReport(join(root, "next"), join(root, "next")), ["스크린샷 3개 모두 main 과 같다."]);
  assert.deepEqual(shotsReport(join(root, "none"), join(root, "next")), ["견줄 main 스크린샷이 없다."]);
  // 풀지 못하는 파일은 그 파일만 알리고 나머지는 견준다
  writeFileSync(join(root, "base", "thumbs/a.png"), "PNG 아님");
  const broken = shotsReport(join(root, "base"), join(root, "next"));
  assert.match(broken.join("\n"), /`thumbs\/a\.png` 비교하지 못함/);
  assert.match(broken.join("\n"), /`a-smoke\.png` 바뀜/);
});
