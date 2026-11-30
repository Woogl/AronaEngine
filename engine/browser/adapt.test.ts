// 적응 해상도(adapt.ts) 검증: GPU 시간이 벅차면 줄이고, 여유가 생기면 올리고, 프레임 간격(시뮬레이션·주사율)에는 흔들리지 않는다.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createAdapt, MIN_RENDER_SCALE } from "./adapt.ts";

interface Run {
  /** 끝 배율 */
  end: number;
  /** 머문 배율 가운데 가장 낮은 것 (1초 안에 돌아오는 것은 뺀다: 픽셀 탓인지 보려고 잠깐 줄여 보는 것) */
  low: number;
  /** 잠깐 줄여 본 것까지 쳐서 가장 낮았던 배율 */
  floor: number;
  /** MIN_RENDER_SCALE 아래에 이어서 머문 가장 긴 시간 (ms) */
  under: number;
  /** 배율이 바뀐 횟수 */
  changes: number;
  /** GPU 시간이 60fps 한 프레임(16.7ms) 안이었던 시간의 몫 (0~1) */
  fast: number;
  /** 배율이 1 아래였던 시간의 몫 (0~1) */
  below: number;
}
/** 프레임 하나: 간격 ms 와 GPU 시간 */
type Load = (scale: number, t: number) => { ms: number; gpu: number };

/** seconds 초 동안 프레임을 넣는다 */
function run(adapt: ReturnType<typeof createAdapt>, seconds: number, load: Load): Run {
  let scale = adapt.frame(0, 0), low = scale, floor = scale, under = 0, changes = 0, fast = 0, below = 0, t = 0, held = 0;
  while (t < seconds * 1000) {
    const { ms, gpu } = load(scale, t);
    if (gpu <= 16.7) fast += ms;
    if (scale < 1) below += ms;
    t += ms;
    const next = adapt.frame(ms, gpu);
    if (next !== scale) changes++, (held = 0);
    scale = next;
    if ((held += ms) >= 1000) low = Math.min(low, scale);
    floor = Math.min(floor, scale);
    if (scale < MIN_RENDER_SCALE) under = Math.max(under, held);
  }
  low = Math.min(low, scale);
  return { end: scale, low, floor, under, changes, fast: fast / t, below: below / t };
}
/** GPU 시간이 픽셀 수(배율²)에 비례하는 장면: 배율 1 에서 full ms + 픽셀과 상관없는 fixed ms. 프레임 간격은 60Hz 수직 동기에 묶인다 */
const pixels = (full: number, fixed = 0) => (scale: number) => {
  const gpu = fixed + full * scale * scale;
  return { ms: Math.ceil(Math.max(gpu, 1) / (1000 / 60)) * (1000 / 60), gpu };
};
/** 시드 고정 난수 (0~1) */
function random(seed: number): () => number {
  let s = seed;
  return () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
}

test("GPU 가 여유 있으면 배율은 1 그대로다", () => {
  for (const gpu of [1, 5, 10, 13]) assert.equal(run(createAdapt(), 600, () => ({ ms: 16.7, gpu })).changes, 0, `${gpu}ms`);
});

test("프레임 간격이 길어도 GPU 가 여유 있으면 바꾸지 않는다 (시뮬레이션이 느린 게임, 30fps 로 묶인 화면, 50Hz 화면, 들쭉날쭉한 프레임)", () => {
  const rnd = random(1);
  const intervals: [string, (t: number) => number][] = [
    ["33ms", () => 33.3],
    ["20ms", () => 20],
    ["100ms", () => 100],
    ["프레임 30% 빠짐", () => (rnd() < 0.3 ? 33.3 : 16.7)],
    ["3초 느리고 2초 괜찮음", (t) => (t % 5000 < 3000 ? 33.3 : 16.7)],
    ["15~40ms 사이", () => 15 + rnd() * 25],
  ];
  for (const [name, ms] of intervals) assert.equal(run(createAdapt(), 3600, (_, t) => ({ ms: ms(t), gpu: 4 })).changes, 0, name);
});

test("GPU 시간을 아직 모르거나(0) 탭을 숨겼다 돌아온 긴 프레임은 세지 않는다", () => {
  assert.equal(run(createAdapt(), 60, () => ({ ms: 16.7, gpu: 0 })).changes, 0);
  let i = 0;
  assert.equal(run(createAdapt(), 60, () => (++i % 20 ? { ms: 16.7, gpu: 5 } : { ms: 5000, gpu: 400 })).changes, 0);
});

test("잠깐(한 구간 안) 벅찬 것으로는 줄이지 않는다", () => {
  assert.equal(run(createAdapt(), 30, (_, t) => ({ ms: 16.7, gpu: t < 900 ? 40 : 5 })).changes, 0);
});

test("픽셀 수에 비례해 벅차면 몇 초 안에 줄이고 거기 머문다", () => {
  for (const full of [16, 20, 30, 40])
    for (const fixed of [0, 3]) {
      const adapt = createAdapt();
      const first = run(adapt, 8, pixels(full, fixed));
      assert.ok(first.end < 1, `${full}+${fixed}ms: 8초 뒤 scale ${first.end}`);
      const rest = run(adapt, 600, pixels(full, fixed));
      // 가끔 잠깐 한 단계 줄여 본다 (픽셀 탓인지 다시 확인). 그 간격은 갈수록 길어진다
      assert.ok(rest.fast > 0.97, `${full}+${fixed}ms: 60fps 로 보낸 시간 ${Math.round(rest.fast * 100)}%`);
      assert.ok(rest.changes <= 14, `${full}+${fixed}ms: 자리 잡은 뒤 10분 동안 바뀐 횟수 ${rest.changes}`);
      assert.ok(fixed + full * rest.low ** 2 > 8, `${full}+${fixed}ms: 지나치게 줄였다 (scale ${rest.low})`);
    }
});

test("아주 벅차도 아래 끝에서 멈춘다", () => {
  const r = run(createAdapt(), 120, pixels(200));
  assert.equal(r.end, MIN_RENDER_SCALE);
  assert.equal(r.low, MIN_RENDER_SCALE);
  // 픽셀 탓인지 보려고 잠깐 줄여 볼 때만 아래 끝보다 한 단계(픽셀 수 1/1.5) 더 내려가고, 1초 안에 돌아온다
  assert.ok(r.floor >= Math.round((MIN_RENDER_SCALE / Math.sqrt(1.5)) * 100) / 100, `가장 낮았던 배율 ${r.floor}`);
  assert.ok(r.under < 1000, `아래 끝보다 낮게 머문 가장 긴 시간 ${Math.round(r.under)}ms`);
});

test("무거운 장면이 지나가면 30초 안에 1 로 돌아온다", () => {
  for (const full of [20, 40, 200]) {
    const adapt = createAdapt();
    assert.ok(run(adapt, 10, pixels(full)).end < 1, `${full}ms`);
    assert.equal(run(adapt, 30, pixels(4)).end, 1, `${full}ms`);
  }
});

test("괜찮다가 무거운 장면에 들어가면 (언제 시작하든) 8초 안에 60fps 로 돌아온다", () => {
  for (const full of [20, 30, 50, 66])
    for (let phase = 0; phase < 10; phase++) {
      const adapt = createAdapt();
      run(adapt, 10 + phase / 10, pixels(4));
      run(adapt, 8, pixels(full));
      assert.equal(run(adapt, 3, pixels(full)).fast, 1, `${full}ms, ${phase / 10}초 어긋남`);
    }
});

test("무게가 흔들리는 장면도 대부분의 시간을 60fps 로 보낸다", () => {
  // 초마다 0.8~1.2배로 흔들리는 장면, 무거운 구간과 가벼운 구간이 번갈아 오는 장면 (주기의 어디서 시작하든)
  for (const full of [20, 30, 40])
    for (let seed = 1; seed <= 5; seed++) {
      const rnd = random(seed);
      let second = -1, k = 1;
      const r = run(createAdapt(), 3600, (s, t) => {
        if (Math.floor(t / 1000) !== second) (second = Math.floor(t / 1000)), (k = 0.8 + 0.4 * rnd());
        return pixels(full * k)(s);
      });
      assert.ok(r.fast > 0.9, `${full}ms 흔들림, 시드 ${seed}: 60fps 로 보낸 시간 ${Math.round(r.fast * 100)}%`);
    }
  const bursts: [heavy: number, light: number, full: number][] = [[3, 2, 30], [5, 5, 30], [10, 10, 30], [20, 10, 40], [60, 20, 30]];
  for (const [heavy, light, full] of bursts) {
    const cycle = (heavy + light) * 1000;
    for (let phase = 0; phase < cycle; phase += cycle / 10) {
      const r = run(createAdapt(), 3600, (s, t) => pixels((t + phase) % cycle < heavy * 1000 ? full : 4)(s));
      assert.ok(r.fast > 0.7, `무거운 ${heavy}초 ${full}ms / 가벼운 ${light}초, ${phase}ms 어긋남: 60fps 로 보낸 시간 ${Math.round(r.fast * 100)}%`);
    }
  }
});

test("줄여도 GPU 시간이 줄지 않으면 (픽셀 탓이 아니면) 되돌리고, 다시 줄여 보는 일은 갈수록 드물다", () => {
  // 꼭짓점이 많은 장면처럼 픽셀 수와 상관없이 GPU 가 벅찬 경우: 한 시간 동안 여섯 번 줄여 봤다 되돌린다 (2초, 그 뒤 1분·2분·4분·8분·16분 쉬고)
  for (const gpu of [16, 20, 30, 60]) {
    const r = run(createAdapt(), 3600, () => ({ ms: 33.3, gpu }));
    assert.equal(r.end, 1, `${gpu}ms`);
    assert.equal(r.changes, 12, `${gpu}ms`);
    assert.ok(r.below < 0.01, `${gpu}ms: 1 아래로 보낸 시간 ${(r.below * 100).toFixed(1)}%`);
  }
});

test("픽셀과 상관없이 흔들리는 GPU 시간에는 내려앉지 않는다", () => {
  // 무겁다 가볍다 하는 장면 (주기의 어디서 시작하든), 초마다 ±20% 흔들리는 장면: 한 시간 동안 1 아래로 보낸 시간이 10% 를 넘지 않고 1 에서 끝난다
  const cycles: [high: number, low: number, busy: number, calm: number][] = [[25, 5, 3, 2], [30, 10, 1, 1], [22, 12, 2, 3], [24, 10, 7, 5], [20, 15, 5, 1], [40, 5, 10, 10]];
  for (const [high, low, busy, calm] of cycles) {
    const cycle = (busy + calm) * 1000;
    for (let phase = 0; phase < cycle; phase += cycle / 10) {
      const r = run(createAdapt(), 3600, (_, t) => ({ ms: 16.7, gpu: (t + phase) % cycle < busy * 1000 ? high : low }));
      const name = `${high}ms ${busy}초 / ${low}ms ${calm}초, ${phase}ms 어긋남`;
      assert.ok(r.below < 0.1, `${name}: 1 아래로 보낸 시간 ${Math.round(r.below * 100)}%`);
      assert.equal(r.end, 1, name);
    }
  }
  for (const gpu of [16, 20, 30])
    for (let seed = 1; seed <= 10; seed++) {
      const rnd = random(seed);
      let second = -1, k = 1;
      const r = run(createAdapt(), 3600, (_, t) => {
        if (Math.floor(t / 1000) !== second) (second = Math.floor(t / 1000)), (k = 0.8 + 0.4 * rnd());
        return { ms: 16.7, gpu: gpu * k };
      });
      assert.ok(r.below < 0.1, `${gpu}ms ±20%, 시드 ${seed}: 1 아래로 보낸 시간 ${Math.round(r.below * 100)}%`);
    }
});

test("픽셀과 상관없는 몫이 이미 벅차면 줄여 봐야 소용없으니 1 에 머문다", () => {
  for (const [fixed, full] of [[16, 2], [16, 6], [14.5, 3], [18, 10]]) {
    const r = run(createAdapt(), 3600, pixels(full, fixed));
    assert.equal(r.end, 1, `${fixed}+${full}ms`);
    assert.ok(r.below < 0.03, `${fixed}+${full}ms: 1 아래로 보낸 시간 ${(r.below * 100).toFixed(1)}%`);
  }
});

test("픽셀 탓이 일부뿐이어도 줄인 만큼 줄면 줄인 채로 둔다", () => {
  // 픽셀과 상관없는 몫 6ms + 픽셀 몫 16ms: 배율을 낮춰 60fps 안으로 들어온다
  const r = run(createAdapt(), 600, pixels(16, 6));
  assert.ok(r.end < 1, `scale ${r.end}`);
  assert.ok(r.fast > 0.95, `60fps 로 보낸 시간 ${Math.round(r.fast * 100)}%`);
});

test("픽셀 탓인 기기에서는 자리 잡은 뒤로 한 프레임을 넘기지 않는다 (픽셀 탓인지 다시 볼 때 올려 보지 않고 잠깐 줄여 본다)", () => {
  // 배율 1 에서 full ms 가 드는 기기 (휴대폰): 줄여서 자리 잡은 뒤(30초)로 한 시간 동안 GPU 시간이 16.7ms 를 넘는 프레임이 없고, 배율이 올라가는 일도 없다
  for (const full of [18, 22, 25, 30, 40]) {
    let late = 0, top = 0;
    const r = run(createAdapt(), 3600, (s, t) => {
      const f = pixels(full)(s);
      if (t >= 30_000 && f.gpu > 16.7) late += f.ms;
      if (t >= 30_000) top = Math.max(top, f.gpu);
      return f;
    });
    assert.ok(r.below > 0.99, `${full}ms: 줄인 채로 있다`);
    assert.equal(late, 0, `${full}ms: 한 프레임을 넘긴 시간 ${Math.round(late)}ms`);
    assert.ok(top <= 14, `${full}ms: 자리 잡은 뒤 가장 길었던 GPU 시간 ${top.toFixed(1)}ms`);
  }
});

test("줄인 채로 장면이 조금 가벼워지면 (LOW 와 HIGH 사이) 올려 보지 않고도 셈해서 올린다", () => {
  // 10분 동안 무겁다가 (배율 1 에서 30ms) 배율 1 에서도 한 프레임 안인 장면이 된다: 10분 안에 1 로 돌아오고, 그동안 한 프레임을 넘기지 않는다
  for (const [fixed, full] of [[0, 13], [0, 11], [6, 7]]) {
    const adapt = createAdapt();
    run(adapt, 600, pixels(30));
    let late = 0;
    const r = run(adapt, 600, (s, t) => {
      const f = pixels(full, fixed)(s);
      if (f.gpu > 16.7) late += f.ms;
      return f;
    });
    assert.equal(r.end, 1, `${fixed}+${full}ms`);
    assert.equal(late, 0, `${fixed}+${full}ms: 한 프레임을 넘긴 시간 ${Math.round(late)}ms`);
  }
});

test("픽셀 몫이 작은 고른 장면에서 줄였다 올렸다를 되풀이하지 않는다", () => {
  // 고정 몫이 크고 배율 1 에서 HIGH 를 살짝 넘는 장면: 줄인 것은 받아들여지는데 줄여 보면 픽셀 탓이 아니라고 나오는 경계. 한 시간 동안 배율이 바뀌는 일이 60번을 넘지 않는다
  for (const [fixed, full] of [[9, 5.5], [9.5, 10], [9.5, 16], [10, 5], [9.5, 18.5]]) {
    const r = run(createAdapt(), 3600, pixels(full, fixed));
    assert.ok(r.changes <= 60, `${fixed}+${full}ms: 바뀐 횟수 ${r.changes}`);
  }
});
