// 썸네일 정의(캡처 봇·시드·시간·이미지) 검증과 첫 화면 기본값 테스트.
import assert from "node:assert/strict";
import { test } from "node:test";
import { thumbnailBot, thumbnailErrors } from "./thumbnail.ts";
import type { Policy } from "./headless.ts";
import type { GameDef } from "./types.ts";

const bots: Record<string, Policy> = { idle: () => [], runner: () => [], jumper: () => [] };
const def = (thumbnail: GameDef["thumbnail"]) => ({ id: "t", tickRate: 60, thumbnail }) as GameDef;

test("기본 캡처 봇은 idle 이 아닌 마지막 봇", () => {
  assert.equal(thumbnailBot(def({ seconds: 2 }), bots), "jumper");
  assert.equal(thumbnailBot(def({ bot: "runner" }), bots), "runner");
  assert.equal(thumbnailBot(def(undefined), { idle: bots.idle }), "idle");
});

test("썸네일 정의 오류를 잡는다", () => {
  assert.deepEqual(thumbnailErrors(def(undefined), bots), []); // 없으면 첫 화면
  assert.deepEqual(thumbnailErrors(def(undefined), {}), []); // 첫 화면은 봇이 필요 없다
  assert.deepEqual(thumbnailErrors(def({ seconds: 2 }), bots), []);
  assert.deepEqual(thumbnailErrors(def({ image: "thumbnail.png" }), bots), []);
  assert.match(thumbnailErrors(def({}), bots).join(), /비어 있음/);
  assert.match(thumbnailErrors(def({ bot: "nope" }), bots).join(), /없는 봇 "nope"/);
  assert.match(thumbnailErrors(def({ image: "thumbnail.png", seconds: 2 }), bots).join(), /함께 쓸 수 없음/);
  assert.match(thumbnailErrors(def({ seconds: 0.001 }), bots).join(), /seconds: 1틱 이상/);
  assert.match(thumbnailErrors(def({ seconds: 2 }), {}).join(), /캡처할 봇이 없음/);
  assert.match(thumbnailErrors(def({ seed: 1.5 }), bots).join(), /seed: 정수/);
});
