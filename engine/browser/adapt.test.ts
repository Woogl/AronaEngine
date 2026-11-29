// 적응 해상도(adapt.ts) 검증: 느리면 줄이고, 줄여도 소용없으면 되돌리고, 여유가 생기면 다시 올린다.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createAdapt, MIN_RENDER_SCALE } from "./adapt.ts";

/** seconds 초 동안 간격 ms(배율을 받아 정한다)인 프레임을 넣고 끝 배율을 돌려준다 */
function run(adapt: ReturnType<typeof createAdapt>, seconds: number, ms: (scale: number) => number): number {
  let scale = adapt.frame(0);
  for (let t = 0; t < seconds * 1000; ) {
    const dt = ms(scale);
    scale = adapt.frame(dt);
    t += dt;
  }
  return scale;
}

test("60fps 가 나오면 배율은 1 그대로다", () => {
  assert.equal(run(createAdapt(), 60, () => 16.7), 1);
});

test("잠깐(한 구간 안) 느린 것으로는 줄이지 않는다", () => {
  const adapt = createAdapt();
  assert.equal(run(adapt, 0.9, () => 33), 1);
  assert.equal(run(adapt, 10, () => 16.7), 1);
});

test("픽셀 수에 비례해 느리면 줄여서 대부분의 시간을 60fps 로 보낸다", () => {
  // 프레임 시간이 픽셀 수(배율²)에 비례하고, 화면 주사율(16.7ms)보다 빨라지지 않는 기기. 가끔 올려 보는 동안만 잠깐 느리다
  const adapt = createAdapt();
  run(adapt, 10, (s) => Math.max(16.7, 30 * s * s));
  let fast = 0, all = 0;
  const end = run(adapt, 300, (s) => {
    const dt = Math.max(16.7, 30 * s * s);
    all += dt;
    if (dt <= 17.6) fast += dt;
    return dt;
  });
  assert.ok(end < 1 && end > MIN_RENDER_SCALE, `scale ${end}`);
  assert.ok(fast / all > 0.9, `60fps 로 보낸 시간 ${Math.round((fast / all) * 100)}%`);
});

test("아주 느려도 아래 끝에서 멈춘다", () => {
  const scale = run(createAdapt(), 120, (s) => 200 * s * s);
  assert.equal(scale, MIN_RENDER_SCALE);
});

/** seconds 초 동안 돌리며 배율이 바뀐 횟수와 끝 배율 */
function changes(seconds: number, ms: (scale: number, t: number) => number): { count: number; end: number } {
  const adapt = createAdapt();
  let prev = 1, count = 0, t = 0;
  const end = run(adapt, seconds, (s) => {
    if (s !== prev) count++, (prev = s);
    const dt = ms(s, t);
    t += dt;
    return dt;
  });
  return { count: count + (end !== prev ? 1 : 0), end };
}
/** 수직 동기: 프레임 간격은 화면 주사율(60Hz)의 배수로 묶인다 */
const vsync = (ms: number) => Math.ceil(ms / (1000 / 60) - 1e-9) * (1000 / 60);

test("줄여도 빨라지지 않으면 (픽셀 탓이 아니면) 되돌리고, 두 번 해 보고 그만둔다", () => {
  // 30fps 로 묶인 화면, 50Hz 화면, 시뮬레이션이 느린 게임: 10분 동안 줄였다 되돌리기 두 번이 전부다
  for (const ms of [33.3, 20, 25]) assert.deepEqual(changes(600, () => ms), { count: 4, end: 1 }, `${ms}ms`);
});

test("그만둔 뒤에도 괜찮은 구간이 나오면 다시 줄여 본다", () => {
  // 처음 30초는 픽셀과 상관없이 느리고, 잠깐 괜찮다가, 그 뒤로는 픽셀 수에 비례해 느리다
  const { end } = changes(120, (s, t) => (t < 30000 ? 33.3 : t < 35000 ? 16.7 : Math.max(16.7, 30 * s * s)));
  assert.ok(end < 1, `scale ${end}`);
});

test("수직 동기로 간격이 묶여도 필요한 배율 가까이에 자리 잡는다", () => {
  // 배율 1 에서 18ms 가 드는 장면 (0.96 이면 된다): 60Hz 화면에서는 33ms 로 보인다. 처음엔 크게 줄지만 올려 보며 돌아온다
  const adapt = createAdapt();
  run(adapt, 60, (s) => vsync(18 * s * s));
  let low = 1, fast = 0, all = 0;
  run(adapt, 540, (s) => {
    low = Math.min(low, s);
    const dt = vsync(18 * s * s);
    all += dt;
    if (dt <= 17.6) fast += dt;
    return dt;
  });
  assert.ok(low >= 0.9, `가장 낮은 배율 ${low}`);
  assert.ok(fast / all > 0.9, `60fps 로 보낸 시간 ${Math.round((fast / all) * 100)}%`);
});

test("무거운 장면이 지나가면 1분 안에 1 로 돌아온다", () => {
  const adapt = createAdapt();
  const low = run(adapt, 10, (s) => vsync(40 * s * s));
  assert.ok(low < 1);
  assert.equal(run(adapt, 60, () => 16.7), 1);
});

test("올려 봤다가 다시 느려지면 다음에 올려 보기까지 더 오래 기다린다", () => {
  const adapt = createAdapt();
  const raises: number[] = [];
  let prev = 1, t = 0;
  run(adapt, 400, (s) => {
    if (s > prev) raises.push(t);
    prev = s;
    const dt = Math.max(16.7, 30 * s * s);
    t += dt;
    return dt;
  });
  assert.ok(raises.length >= 3, `올려 본 횟수 ${raises.length}`);
  const gaps = raises.slice(1).map((at, i) => at - raises[i]);
  assert.ok(gaps[gaps.length - 1] > gaps[0], `간격 ${gaps.map((g) => Math.round(g / 1000)).join(", ")}초`);
});

test("아주 느린 기기(초당 3프레임)도 줄인다", () => {
  assert.equal(run(createAdapt(), 30, () => 300), 1, "픽셀 탓이 아니면 그대로");
  assert.equal(run(createAdapt(), 30, (s) => 300 * s * s), MIN_RENDER_SCALE);
});

test("탭을 숨겼다 돌아온 긴 프레임은 세지 않는다", () => {
  const adapt = createAdapt();
  let i = 0;
  assert.equal(run(adapt, 30, () => (++i % 20 ? 16.7 : 5000)), 1);
});
