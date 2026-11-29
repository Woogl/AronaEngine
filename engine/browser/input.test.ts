// 입력: 패드·터치 스틱 기울기 → 정수 토큰 "~x,y" (데드존, 다시 펴기, 길이 묶기).
import assert from "node:assert/strict";
import { test } from "node:test";
import { stickToken, wheelSteps } from "./input.ts";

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
