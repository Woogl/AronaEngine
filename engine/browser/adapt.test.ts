// 적응 해상도(adapt.ts) 검증: 픽셀 탓에 느리면 줄이고, 픽셀 탓이 아니면(들쭉날쭉해도) 1 에 머물고, 여유가 생기면 다시 올린다.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createAdapt, MIN_RENDER_SCALE } from "./adapt.ts";

interface Run {
  /** 끝 배율 */
  end: number;
  /** 가장 낮았던 배율 */
  low: number;
  /** 배율이 바뀐 횟수 */
  changes: number;
  /** 60fps 프레임으로 보낸 시간의 몫 (0~1) */
  fast: number;
  /** 배율이 1 아래였던 시간의 몫 (0~1) */
  below: number;
}

/** seconds 초 동안 간격 ms(배율, 지난 시간 ms)인 프레임을 넣는다 */
function run(adapt: ReturnType<typeof createAdapt>, seconds: number, ms: (scale: number, t: number) => number): Run {
  let scale = adapt.frame(0), low = scale, changes = 0, fast = 0, below = 0, t = 0;
  while (t < seconds * 1000) {
    const dt = ms(scale, t);
    if (dt <= 17.6) fast += dt;
    if (scale < 1) below += dt;
    t += dt;
    const next = adapt.frame(dt);
    if (next !== scale) changes++;
    low = Math.min(low, (scale = next));
  }
  return { end: scale, low, changes, fast: fast / t, below: below / t };
}
/** 수직 동기: 프레임 간격은 화면 주사율의 배수로 묶인다 */
const vsync = (ms: number, hz = 60) => Math.ceil(ms / (1000 / hz) - 1e-9) * (1000 / hz);
/** 시드 고정 난수 (0~1) */
function random(seed: number): () => number {
  let s = seed;
  return () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
}

test("60fps 가 나오면 배율은 1 그대로다", () => {
  assert.equal(run(createAdapt(), 60, () => 16.7).changes, 0);
});

test("잠깐(한 구간 안) 느린 것으로는 줄이지 않는다", () => {
  assert.equal(run(createAdapt(), 30, (_, t) => (t < 900 ? 33 : 16.7)).changes, 0);
});

test("픽셀 수에 비례해 느리면 줄여서 대부분의 시간을 60fps 로 보낸다", () => {
  // 프레임 시간이 픽셀 수(배율²)에 비례하는 기기. 수직 동기가 있든 없든, 60Hz 든 90Hz 든
  const loads: [string, (s: number) => number][] = [
    ["18ms", (s) => vsync(18 * s * s)],
    ["30ms", (s) => vsync(30 * s * s)],
    ["60ms", (s) => vsync(60 * s * s)],
    ["19ms 수직 동기 없음", (s) => Math.max(16.7, 19 * s * s)],
    ["90Hz 20ms", (s) => vsync(20 * s * s, 90)],
  ];
  for (const [name, ms] of loads) {
    const r = run(createAdapt(), 600, ms);
    assert.ok(r.end < 1, `${name}: scale ${r.end}`);
    assert.ok(r.fast > 0.9, `${name}: 60fps 로 보낸 시간 ${Math.round(r.fast * 100)}%`);
  }
});

test("필요한 만큼만 줄인 자리 가까이에 머문다", () => {
  // 배율 1 에서 18ms 가 드는 장면은 0.96 이면 된다: 처음엔 크게 줄지만 올려 보며 돌아와 0.9 아래로 다시 내려가지 않는다
  const adapt = createAdapt();
  run(adapt, 60, (s) => vsync(18 * s * s));
  assert.ok(run(adapt, 540, (s) => vsync(18 * s * s)).low >= 0.9);
});

test("아주 느려도 아래 끝에서 멈춘다 (초당 3프레임 기기도 줄인다)", () => {
  for (const full of [200, 300]) {
    const r = run(createAdapt(), 120, (s) => full * s * s);
    assert.equal(r.low, MIN_RENDER_SCALE, `${full}ms`);
    assert.ok(r.end <= 0.54, `${full}ms: scale ${r.end}`);
  }
});

test("픽셀 탓이 아니면 되돌리고, 다시 줄여 보는 일은 갈수록 드물다", () => {
  // 30fps 로 묶인 화면, 50Hz 화면, 시뮬레이션이 느린 게임: 20분 동안 여섯 번 줄여 봤다 되돌린다 (2초, 그 뒤로 간격이 두 배씩 늘다 10분마다)
  for (const ms of [33.3, 20, 25]) {
    const r = run(createAdapt(), 1200, () => ms);
    assert.equal(r.end, 1, `${ms}ms`);
    assert.equal(r.changes, 12, `${ms}ms`);
    assert.ok(r.below < 0.03, `${ms}ms: 1 아래로 보낸 시간 ${Math.round(r.below * 100)}%`);
  }
});

test("픽셀과 상관없이 들쭉날쭉 느린 게임은 1 에 머문다", () => {
  const rnd = random(1);
  const loads: [string, (s: number, t: number) => number][] = [
    ["프레임 10% 빠짐", () => (rnd() < 0.1 ? 33.3 : 16.7)],
    ["프레임 5% 빠짐", () => (rnd() < 0.05 ? 33.3 : 16.7)],
    ["15.6~19.6ms 사이", () => 15.6 + rnd() * 4],
    ["12초 느리고 3초 괜찮음", (_, t) => (t % 15000 < 12000 ? 25 : 16.7)],
    ["15초 느리고 4초 괜찮음", (_, t) => (t % 19000 < 15000 ? 33.3 : 16.7)],
    ["8초 느리고 2초 괜찮음", (_, t) => (t % 10000 < 8000 ? 25 : 16.7)],
    ["5초 느리고 2초 괜찮음", (_, t) => (t % 7000 < 5000 ? 20 : 16.7)],
    ["20초 느리고 5초 괜찮음", (_, t) => (t % 25000 < 20000 ? 25 : 16.7)],
  ];
  for (const [name, ms] of loads) {
    const r = run(createAdapt(), 1200, ms);
    assert.ok(r.below < 0.1, `${name}: 1 아래로 보낸 시간 ${Math.round(r.below * 100)}%`);
    assert.ok(r.changes <= 24, `${name}: 바뀐 횟수 ${r.changes}`);
  }
});

test("느렸다 풀렸다 하는 게임은 언제 시작하든 1 에 머문다", () => {
  // 바쁜 구간·한가한 구간이 번갈아 오는 게임(웨이브): 주기의 어디서 시작하든 한 시간 동안 1 아래로 보낸 시간이 15% 를 넘지 않는다
  const cycles: [busy: number, calm: number, ms: number][] = [[3, 2, 33.3], [3, 2, 25], [4, 1, 25], [5, 5, 33.3], [12, 3, 25]];
  for (const [busy, calm, slow] of cycles) {
    const cycle = (busy + calm) * 1000;
    for (let phase = 0; phase < cycle; phase += 500) {
      const r = run(createAdapt(), 3600, (_, t) => ((t + phase) % cycle < busy * 1000 ? slow : 16.7));
      assert.ok(r.below < 0.15, `${busy}초 ${slow}ms / ${calm}초, ${phase}ms 어긋남: 1 아래로 보낸 시간 ${Math.round(r.below * 100)}%`);
    }
  }
});

test("가끔 1초씩 멈칫하는 게임은 1 에 머문다", () => {
  for (let seed = 1; seed <= 10; seed++) {
    const rnd = random(seed);
    let second = -1, now = 16.7;
    const r = run(createAdapt(), 3600, (_, t) => {
      if (Math.floor(t / 1000) !== second) (second = Math.floor(t / 1000)), (now = rnd() < 0.1 ? 33.3 : 16.7);
      return now;
    });
    assert.ok(r.below < 0.1, `시드 ${seed}: 1 아래로 보낸 시간 ${Math.round(r.below * 100)}%`);
  }
});

test("픽셀 탓이 아니게 느리다가 픽셀 탓으로 느려지면 다시 줄인다", () => {
  const r = run(createAdapt(), 600, (s, t) => (t < 30000 ? 33.3 : Math.max(16.7, 30 * s * s)));
  assert.ok(r.end < 1, `scale ${r.end}`);
  assert.ok(r.fast > 0.8, `60fps 로 보낸 시간 ${Math.round(r.fast * 100)}%`);
});

test("괜찮다가 무거운 장면에 들어가면 10초 안에 60fps 로 돌아온다", () => {
  // 메뉴(가벼움)에서 무거운 장면으로: 장면이 시작되는 때(구간의 어디서 시작하느냐)와 무게를 바꿔 가며
  for (const full of [25, 40, 50, 66])
    for (let phase = 0; phase < 10; phase++) {
      const adapt = createAdapt();
      run(adapt, 10 + phase / 10, () => 16.7);
      let seconds = 0;
      while (seconds < 60 && run(adapt, 1, (s) => vsync(full * s * s)).fast < 0.9) seconds++;
      assert.ok(seconds <= 10, `${full}ms, ${phase / 10}초 어긋남: 60fps 가 나오기까지 ${seconds}초`);
    }
});

test("무거운 장면이 지나가면 1분 안에 1 로 돌아온다", () => {
  const adapt = createAdapt();
  assert.ok(run(adapt, 10, (s) => vsync(40 * s * s)).end < 1);
  assert.equal(run(adapt, 60, () => 16.7).end, 1);
});

test("올려 봤다가 느려지면 다음에 올려 보기까지 더 오래 기다린다", () => {
  const adapt = createAdapt();
  const first = run(adapt, 120, (s) => vsync(30 * s * s)).changes;
  const later = run(adapt, 120, (s) => vsync(30 * s * s)).changes;
  assert.ok(first > later && later <= 4, `처음 2분 ${first}번, 다음 2분 ${later}번`);
});

test("탭을 숨겼다 돌아온 긴 프레임은 세지 않는다", () => {
  let i = 0;
  assert.equal(run(createAdapt(), 30, () => (++i % 20 ? 16.7 : 5000)).changes, 0);
});
