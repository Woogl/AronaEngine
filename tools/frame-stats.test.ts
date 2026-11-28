// 빈 화면 판정 테스트: 한 색이 BLANK_DOMINANT 이상이면 빈 화면, 그보다 조금이라도 다른 색이 많으면 통과.
import assert from "node:assert/strict";
import { test } from "node:test";
import { BLANK_DOMINANT, blankReason } from "./frame-stats.ts";

test("한 색뿐인 화면은 빈 화면이다", () => {
  assert.match(blankReason({ dominant: 1, colors: 1 }) ?? "", /빈 화면/);
  assert.ok(blankReason({ dominant: BLANK_DOMINANT, colors: 3 }));
});

test("그려진 것이 화면의 0.5% 를 넘으면 빈 화면이 아니다", () => {
  assert.equal(blankReason({ dominant: BLANK_DOMINANT - 0.001, colors: 2 }), undefined);
  assert.equal(blankReason({ dominant: 0.58, colors: 30 }), undefined);
});
