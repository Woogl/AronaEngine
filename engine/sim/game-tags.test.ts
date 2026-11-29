// engine/sim/game-tags.ts: game.json tags 는 공용 어휘에서 3~6개, 겹치지 않게.
import assert from "node:assert/strict";
import { test } from "node:test";
import { GAME_TAGS, gameTagErrors } from "./game-tags.ts";

test("공용 어휘 안의 태그 3~6개만 받는다", () => {
  assert.deepEqual(gameTagErrors(undefined), []);
  assert.deepEqual(gameTagErrors(["플랫폼 게임", "횡스크롤", "귀여운"]), []);
  assert.equal(gameTagErrors(["플랫폼 게임", "횡스크롤"]).length, 1); // 너무 적다
  assert.equal(gameTagErrors(GAME_TAGS.slice(0, 7)).length, 1); // 너무 많다
  assert.match(gameTagErrors(["플랫폼 게임", "횡스크롤", "패럴랙스 배경"]).join(), /공용 어휘에 없다/); // 엔진 기능 이름은 태그가 아니다
  assert.match(gameTagErrors(["액션", "액션", "탑다운"]).join(), /겹침/);
  assert.equal(new Set(GAME_TAGS).size, GAME_TAGS.length, "어휘가 묶음끼리 겹친다");
});
