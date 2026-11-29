// 파일 곡의 재생 위치: 음악 시계의 초를 반복 구간(loopStart~loopEnd) 안의 자리로 바꾼다
import assert from "node:assert/strict";
import { test } from "node:test";
import { trackPosition } from "./audio.ts";

test("trackPosition: 끝까지는 그대로, 넘으면 반복 구간을 돈다 (전주는 한 번만), 반복하지 않는 곡은 끝나면 없음", () => {
  const song = { file: "s" };
  assert.equal(trackPosition(song, 10, 4), 4);
  assert.equal(trackPosition(song, 10, 23), 3);
  const intro = { file: "s", loopStart: 2, loopEnd: 8 };
  assert.equal(trackPosition(intro, 10, 7), 7);
  assert.equal(trackPosition(intro, 10, 9), 3); // 8 을 넘으면 2 부터: 2 + (9 - 2) % 6
  assert.equal(trackPosition({ file: "s", loop: false }, 10, 12), undefined);
  assert.equal(trackPosition(song, 10, -1), 0);
});
