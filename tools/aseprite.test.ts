// Aseprite 가져오기: 프레임 → 스프라이트, 태그 → 애니메이션 (방향·프레임별 길이·반복), 지원하지 않는 내보내기는 오류.
import assert from "node:assert/strict";
import { test } from "node:test";
import { asepriteToParts } from "./aseprite.ts";

/** Aseprite 가 내보내는 꼴 (Hash): 16×16 프레임 n 개가 가로로 놓인 시트 */
const sheet = (durations: number[], frameTags: unknown[] = [], patch: (frames: Record<string, Record<string, unknown>>) => void = () => {}) => {
  const frames: Record<string, Record<string, unknown>> = {};
  durations.forEach((duration, i) => {
    frames[`hero ${i}.aseprite`] = { frame: { x: i * 16, y: 0, w: 16, h: 16 }, rotated: false, trimmed: false, spriteSourceSize: { x: 0, y: 0, w: 16, h: 16 }, sourceSize: { w: 16, h: 16 }, duration };
  });
  patch(frames);
  return { frames, meta: { app: "https://www.aseprite.org/", image: "hero.png", format: "RGBA8888", size: { w: durations.length * 16, h: 16 }, scale: "1", frameTags } };
};

test("프레임은 <이름>_<번호> 스프라이트, 태그는 <이름>_<태그> 애니메이션 (frameMs 는 프레임마다의 duration)", () => {
  const r = asepriteToParts("hero", sheet([100, 80, 80, 300], [{ name: "idle", from: 0, to: 0, direction: "forward" }, { name: "run", from: 1, to: 3, direction: "forward" }]));
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.sprites, {
    hero_0: { image: "hero", frame: [0, 0, 16, 16] },
    hero_1: { image: "hero", frame: [16, 0, 16, 16] },
    hero_2: { image: "hero", frame: [32, 0, 16, 16] },
    hero_3: { image: "hero", frame: [48, 0, 16, 16] },
  });
  assert.deepEqual(r.animations, {
    hero_idle: { frames: ["hero_0"], frameMs: [100] },
    hero_run: { frames: ["hero_1", "hero_2", "hero_3"], frameMs: [80, 80, 300] },
  });
});

test("frames 가 배열(Array)로 내보내져도 같고, 태그가 없으면 스프라이트만 만든다", () => {
  const hash = sheet([100, 200]);
  const r = asepriteToParts("hero", { ...hash, frames: Object.entries(hash.frames).map(([filename, f]) => ({ filename, ...f })) });
  assert.deepEqual(r.errors, []);
  assert.deepEqual(Object.keys(r.sprites), ["hero_0", "hero_1"]);
  assert.deepEqual(r.animations, {});
});

test("태그 방향: reverse 는 거꾸로, pingpong 은 양 끝을 한 번씩만, repeat 1 은 loop:false", () => {
  const tags = [
    { name: "back", from: 0, to: 2, direction: "reverse" },
    { name: "sway", from: 0, to: 3, direction: "pingpong" },
    { name: "yaws", from: 0, to: 2, direction: "pingpong_reverse" },
    { name: "once", from: 2, to: 3, direction: "forward", repeat: "1" },
    { name: "plain", from: 1, to: 1 },
  ];
  const r = asepriteToParts("fx", sheet([10, 20, 30, 40], tags));
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.animations.fx_back, { frames: ["fx_2", "fx_1", "fx_0"], frameMs: [30, 20, 10] });
  assert.deepEqual(r.animations.fx_sway, { frames: ["fx_0", "fx_1", "fx_2", "fx_3", "fx_2", "fx_1"], frameMs: [10, 20, 30, 40, 30, 20] });
  assert.deepEqual(r.animations.fx_yaws, { frames: ["fx_2", "fx_1", "fx_0", "fx_1"], frameMs: [30, 20, 10, 20] }, "끝 프레임에서 시작해 되돌아온다");
  assert.deepEqual(r.animations.fx_once, { frames: ["fx_2", "fx_3"], frameMs: [30, 40], loop: false });
  assert.deepEqual(r.animations.fx_plain, { frames: ["fx_1"], frameMs: [20] });
});

test("지원하지 않는 내보내기는 이유와 함께 오류 (아무것도 만들지 않는다)", () => {
  const bad = sheet(
    [100, 0, 100],
    [
      { name: "Run Fast", from: 0, to: 1, direction: "forward" },
      { name: "far", from: 1, to: 9, direction: "forward" },
      { name: "spin", from: 0, to: 1, direction: "sideways" },
      { name: "thrice", from: 0, to: 1, direction: "forward", repeat: "3" },
      { name: "twin", from: 0, to: 0 },
      { name: "twin", from: 1, to: 1 },
      { name: "bounce", from: 0, to: 2, direction: "pingpong", repeat: "1" },
    ],
    (frames) => {
      Object.assign(frames["hero 0.aseprite"], { trimmed: true, frame: { x: 0, y: 0, w: 12, h: 14 } });
      frames["hero 2.aseprite"].rotated = true;
    },
  );
  const r = asepriteToParts("hero", bad);
  assert.deepEqual([r.sprites, r.animations], [{}, {}]);
  const errs = r.errors.join("\n");
  assert.match(errs, /frames\[0\]: 잘린\(Trim\) 프레임은 안 된다/);
  assert.match(errs, /frames\[1\]\.duration: 양수 ms 필요/);
  assert.match(errs, /frames\[2\]: 회전된 프레임은 안 된다/);
  assert.match(errs, /"Run Fast": 태그 이름은 소문자·숫자·_ 만/);
  assert.match(errs, /"far": from·to 가 프레임 범위\(0\.\.2\) 밖/);
  assert.match(errs, /"spin": 모르는 direction "sideways"/);
  assert.match(errs, /"thrice": repeat 3 는 안 된다/);
  assert.match(errs, /\[5\] "twin": 같은 이름의 태그가 둘/);
  assert.match(errs, /"bounce": pingpong 태그의 repeat 는 안 된다/);
  assert.match(asepriteToParts("hero", {}).errors.join("\n"), /frames: 프레임이 없다/);
  assert.match(asepriteToParts("hero", { frames: [{ frame: { x: 0, y: 0, w: 0, h: 16 }, duration: 100 }] }).errors.join("\n"), /frames\[0\]\.frame: \{ x, y, w, h \} 정수 필요/);
});
