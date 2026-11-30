// 파일 곡의 재생 위치: 음악 시계의 초를 반복 구간(loopStart~loopEnd) 안의 자리로 바꾼다
import assert from "node:assert/strict";
import { test } from "node:test";
import { sfxDue, trackPosition } from "./audio.ts";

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

test("같은 효과음이 짧은 틈에 여러 번 나면 한 번만 낸다 (다른 효과음과 틈이 지난 뒤는 낸다)", () => {
  const heard = new Map<string, number>();
  assert.equal(sfxDue(heard, "slash", 1), true);
  assert.equal(sfxDue(heard, "slash", 1), false);
  assert.equal(sfxDue(heard, "slash", 1.02), false);
  assert.equal(sfxDue(heard, "thud", 1.02), true);
  assert.equal(sfxDue(heard, "slash", 1.05), true);
  assert.equal(sfxDue(heard, "slash", 0.5), true); // 오디오 시계가 다시 시작했으면 낸다
});
