// 검증 기준 변경 가드 테스트.
import assert from "node:assert/strict";
import { test } from "node:test";
import { baselineChanges } from "./baseline.ts";

test("기준치: 바뀐 값·지운 값을 잡고, 새로 더한 값은 통과시킨다", () => {
  const base = { dodge: { winRate: 0.75, seeds: [1, 2, 3] }, platformer: { coins: 10 } };
  assert.deepEqual(baselineChanges(base, base), []);
  assert.deepEqual(baselineChanges(base, { ...base, newgame: { winRate: 0.5 }, dodge: { ...base.dodge, extra: 1 } }), []);
  assert.deepEqual(baselineChanges(base, { ...base, dodge: { winRate: 0.5, seeds: [1, 2, 3] } }), ["dodge.winRate: 0.75 → 0.5"]);
  assert.deepEqual(baselineChanges(base, { ...base, dodge: { winRate: 0.75, seeds: [1] } }), ["dodge.seeds: [1,2,3] → [1]"]);
  assert.deepEqual(baselineChanges(base, { dodge: base.dodge }), ["platformer.coins: 10 → (삭제)"]);
  assert.deepEqual(baselineChanges({}, base), []);
});
