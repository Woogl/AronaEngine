// 결정론 삼각함수 cosSin 의 정확도·좌우 대칭·-0 없음을 확인한다.
import assert from "node:assert/strict";
import { test } from "node:test";
import { angleOf, clamp, cosSin, len, wrapAngle } from "./math.ts";

/** -720°~720° 를 1/128° 간격으로 (약 18만 개, 45° 배수 같은 경계값 포함) */
function angles(): number[] {
  const out: number[] = [];
  for (let i = -720 * 128; i <= 720 * 128; i++) out.push(i / 128);
  return out;
}

test("cosSin: 90° 배수에서 정확히 0·±1", () => {
  assert.deepEqual(cosSin(0), [1, 0]);
  assert.deepEqual(cosSin(90), [0, 1]);
  assert.deepEqual(cosSin(180), [-1, 0]);
  assert.deepEqual(cosSin(270), [0, -1]);
  assert.deepEqual(cosSin(-90), [0, -1]);
  assert.deepEqual(cosSin(360), [1, 0]);
  assert.deepEqual(cosSin(45), [Math.SQRT1_2, Math.SQRT1_2]); // 45° 홀수배는 참값을 정확히 반올림한 값
  assert.deepEqual(cosSin(-135), [-Math.SQRT1_2, -Math.SQRT1_2]);
});

test("cosSin: 좌우 대칭이 비트 단위로 맞는다 (cos(-θ) === cos(θ), sin(-θ) === -sin(θ))", () => {
  for (const d of angles()) {
    const [c1, s1] = cosSin(d);
    const [c2, s2] = cosSin(-d);
    assert.ok(c1 === c2 && s1 === -s2 + 0, `${d}°: [${c1}, ${s1}] vs [${c2}, ${s2}]`);
  }
  assert.equal(cosSin(45)[0], cosSin(-45)[0]);
});

test("cosSin: -0 을 돌려주지 않는다", () => {
  for (const d of [-360, -270, -180, -90, -0, 0, 90, 180, 270, 360, 720]) {
    for (const v of cosSin(d)) assert.ok(!Object.is(v, -0), `${d}°`);
  }
});

test("cosSin: -45°~45° 에서 오차 4e-16 이내 (다항식 정확도)", () => {
  // 기준값은 이 테스트 안에서만 쓰는 비결정 Math 함수 (오차 1ulp 안팎). 큰 각도는 기준값 쪽 d·π/180 의 반올림 오차가 커서
  // 여기서 비교하지 않고, 아래 테스트가 90° 접기가 오차 없이 이루어지는지(주기·사분면 관계가 비트 단위로 맞는지) 본다.
  let worst = 0;
  for (let i = -45 * 1024; i <= 45 * 1024; i++) {
    const d = i / 1024;
    const [c, s] = cosSin(d);
    const r = (d * Math.PI) / 180;
    worst = Math.max(worst, Math.abs(c - Math.cos(r)), Math.abs(s - Math.sin(r)));
  }
  assert.ok(worst < 4e-16, `최대 오차 ${worst}`);
});

test("cosSin: 90° 접기가 정확하다 (cosSin(θ+90) === [-sin θ, cos θ]), c² + s² 가 1 에서 4e-16 이내", () => {
  let worstNorm = 0;
  for (const d of angles()) {
    const [c, s] = cosSin(d);
    const [c90, s90] = cosSin(d + 90);
    assert.ok(c90 === -s + 0 && s90 === c, `${d}°`);
    worstNorm = Math.max(worstNorm, Math.abs(c * c + s * s - 1));
  }
  assert.ok(worstNorm < 4e-16, `c² + s² 최대 편차 ${worstNorm}`);
});

test("angleOf: 정수 도의 방향각 (0 오른쪽, 90 아래, -90 위, 180 왼쪽), cosSin 으로 되돌리면 같은 방향", () => {
  assert.deepEqual([angleOf(1, 0), angleOf(0, 1), angleOf(0, -1), angleOf(-1, 0), angleOf(0, 0)], [0, 90, -90, 180, 0]);
  assert.deepEqual([angleOf(1, -1), angleOf(-1, -1), angleOf(-1, 1), angleOf(1, 1)], [-45, -135, 135, 45]);
  assert.deepEqual([angleOf(5e-324, 5e-324), angleOf(-1e-300, 1e-300), angleOf(1e308, -1e308), angleOf(Infinity, 0), angleOf(Number.NaN, 1)], [45, 135, -45, 0, 0], "아주 작거나 큰 벡터, 무한·NaN");
  for (let d = -179; d <= 180; d++) {
    const [c, s] = cosSin(d);
    assert.equal(angleOf(c * 520, s * 520), d, `${d}°`);
  }
});

test("clamp: 범위 안은 그대로, 밖은 끝값, lo > hi 면 hi", () => {
  assert.equal(clamp(5, 0, 10), 5);
  assert.equal(clamp(-3, 0, 10), 0);
  assert.equal(clamp(12, 0, 10), 10);
  assert.equal(clamp(5, 10, 0), 0);
});

test("len: 벡터 길이", () => {
  assert.equal(len(3, 4), 5);
  assert.equal(len(-3, -4), 5);
  assert.equal(len(0, 0), 0);
});

test("wrapAngle: -180 초과 180 이하로 접는다", () => {
  assert.equal(wrapAngle(0), 0);
  assert.equal(wrapAngle(190), -170);
  assert.equal(wrapAngle(-190), 170);
  assert.equal(wrapAngle(180), 180);
  assert.equal(wrapAngle(-180), 180);
  assert.equal(wrapAngle(720 + 30), 30);
  assert.equal(wrapAngle(-350), 10);
});
