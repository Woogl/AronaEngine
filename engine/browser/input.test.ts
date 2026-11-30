// 입력: 패드·터치 스틱 기울기 → 정수 토큰 "~x,y" (데드존, 다시 펴기, 길이 묶기), 터치 시점 끌기 환산.
import assert from "node:assert/strict";
import { test } from "node:test";
import { stickToken, touchLook, wheelSteps } from "./input.ts";

test("stickToken: 데드존 안은 없음, 밖은 0~100 으로 다시 펴고, 정수, 길이 100 을 넘지 않는다", () => {
  assert.equal(stickToken(0.15, 0.15), undefined);
  assert.equal(stickToken(1, 0), "~100,0");
  assert.equal(stickToken(0, -1), "~0,-100");
  assert.equal(stickToken(0.625, 0), "~50,0", "데드존 0.25 ~ 1 을 0 ~ 1 로");
  assert.equal(stickToken(3, 4), "~60,80", "끝을 넘으면 길이 1");
  assert.equal(stickToken(0.25, 0), undefined, "데드존 끝은 안 기울인 것");
  assert.equal(stickToken(0.5, 0, 0.5), undefined, "데드존은 부르는 쪽이 줄 수 있다 (터치 조이스틱)");
});

test("wheelSteps: 휠 한 칸(80px)마다 한 번 누르고, 칸 사이에 빈 틱을 두며, 밀린 칸은 4개까지", () => {
  const w = wheelSteps();
  w.scroll(["down"], 100);
  assert.deepEqual([w.next(), w.next()], [["down"], []]);
  for (let i = 0; i < 20; i++) w.scroll(["down"], 8); // 트랙패드: 매 틱 조금씩 → 160px = 두 칸
  const ticks = Array.from({ length: 6 }, () => w.next());
  assert.deepEqual(ticks, [["down"], [], ["down"], [], [], []]);
  w.scroll(["down"], 40);
  w.scroll(["up"], -60); // 방향이 바뀌면 남은 거리를 버린다
  assert.deepEqual(w.next(), []);
  for (let i = 0; i < 10; i++) w.scroll(["up"], -100);
  assert.equal(Array.from({ length: 20 }, () => w.next()).filter((a) => a.length).length, 4);
});

/** 다 내보낼 때까지 틱마다 next 를 모은 합과 틱별 값 */
const drain = (t: ReturnType<typeof touchLook>) => {
  const xs: number[] = [];
  for (let i = 0; i < 60; i++) xs.push(t.next().x);
  return { sum: xs.reduce((a, b) => a + b, 0), xs };
};

test("touchLook: 짧은 변을 천천히 끝까지 끌면 화면 크기와 상관없이 같은 거리, 빨리 휙 끌면 더 많이", () => {
  const slow = (short: number) => {
    const t = touchLook();
    for (let i = 0; i < 200; i++) t.move(short / 200, 0, 16, short); // 3.2초에 짧은 변 한 번
    return drain(t).sum;
  };
  assert.ok(Math.abs(slow(390) - 700) < 1, "폰");
  assert.ok(Math.abs(slow(1024) - 700) < 1, "태블릿도 같은 각도");
  const fast = touchLook();
  for (let i = 0; i < 30; i++) fast.move(39, 0, 16, 390); // 0.16초에 짧은 변 한 번 빠르기로 세 번
  const sum = drain(fast).sum;
  assert.ok(sum > 3 * 700 * 1.4 && sum < 3 * 700 * 1.6 + 1, "빠르면 최대 1.6배 (빠르기가 오르는 동안은 덜)");
});

test("touchLook: 이벤트 시각이 들쭉날쭉해도 고르게 끄는 손가락의 배율은 떨지 않는다", () => {
  const t = touchLook();
  const gains: number[] = [];
  for (let i = 0; i < 60; i++) {
    const ms = i % 2 ? 8 : 40; // 손가락은 고르게 (한 번에 20px) 움직이는데 이벤트 시각만 들쭉날쭉하다
    t.move(20, 0, ms, 390);
    gains.push(drain(t).sum / 20 / (700 / 390));
  }
  const tail = gains.slice(30);
  assert.ok(Math.max(...tail) - Math.min(...tail) < 0.1, `배율 ${Math.min(...tail)} ~ ${Math.max(...tail)}`);
});

test("touchLook: 한 틱에 몰려 온 이동을 다음 틱들로 고르게 나누고 남김없이 다 내보낸다", () => {
  const t = touchLook();
  t.move(10, 0, 100, 390);
  const { sum, xs } = drain(t);
  assert.ok(xs[0] < sum * 0.6 && xs[1] > 0, "첫 틱에 다 쏟지 않는다");
  assert.ok(Math.abs(sum - 10 * (700 / 390)) < 1e-9, "합은 그대로");
  t.move(5, 0, 16, 390);
  t.clear();
  assert.equal(t.next().x, 0, "clear 뒤에는 없음");
});

test("touchLook: 손가락 이벤트가 두 틱에 한 번 와도 틱마다 같은 만큼 돈다", () => {
  const t = touchLook();
  const out: number[] = [];
  for (let i = 0; i < 20; i++) {
    if (i % 2 === 0) t.move(10, 0, 100, 390);
    out.push(t.next().x);
  }
  const tail = out.slice(1);
  assert.ok(Math.max(...tail) - Math.min(...tail) < 1e-9, `틱별 ${tail.join(" ")}`);
});

test("touchLook: 새로 댄 손가락은 지난 끌기의 빠르기를 잊는다", () => {
  const t = touchLook();
  for (let i = 0; i < 30; i++) t.move(39, 0, 16, 390); // 휙
  drain(t);
  t.start();
  t.move(2, 0, 16, 390); // 천천히
  assert.ok(Math.abs(drain(t).sum - 2 * (700 / 390)) < 1e-9, "1배");
});
