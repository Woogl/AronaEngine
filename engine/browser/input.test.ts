// 입력: 패드·터치 스틱 기울기 → 정수 토큰 "~x,y" (데드존, 다시 펴기, 길이 묶기).
import assert from "node:assert/strict";
import { test } from "node:test";
import { stickToken } from "./input.ts";

test("stickToken: 데드존 안은 없음, 밖은 0~100 으로 다시 펴고, 정수, 길이 100 을 넘지 않는다", () => {
  assert.equal(stickToken(0.15, 0.15), undefined);
  assert.equal(stickToken(1, 0), "~100,0");
  assert.equal(stickToken(0, -1), "~0,-100");
  assert.equal(stickToken(0.625, 0), "~50,0", "데드존 0.25 ~ 1 을 0 ~ 1 로");
  assert.equal(stickToken(3, 4), "~60,80", "끝을 넘으면 길이 1");
  assert.equal(stickToken(0.25, 0), undefined, "데드존 끝은 안 기울인 것");
  assert.equal(stickToken(0.5, 0, 0.5), undefined, "데드존은 부르는 쪽이 줄 수 있다 (터치 조이스틱)");
});
