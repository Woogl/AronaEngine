// 기록 공유: 판을 주소 글로 줄였다 풀면 같은 판, 깨진 글은 undefined. 오늘의 도전 날짜
import assert from "node:assert/strict";
import { test } from "node:test";
import { dailyDate, decodeShared, encodeShared, type SharedRound } from "./share.ts";

test("주소 글: 줄였다 풀면 같은 판이고 base64url 글자만 쓴다", async () => {
  const r: SharedRound = { game: "g", round: { build: "abc", seed: 42, saved: { best: 3 }, slots: [null, { lv: 2 }], runs: [[120, "right"], [3], [60, "jump", "@10,20"]], hash: "h1" }, daily: 20261130 };
  const text = await encodeShared(r);
  assert.match(text, /^[A-Za-z0-9_-]+$/);
  assert.deepEqual(await decodeShared(text), r);
});

test("주소 글: 긴 판도 짧게 줄어든다 (같은 입력이 이어지면 거의 늘지 않는다)", async () => {
  const runs: SharedRound["round"]["runs"] = Array.from({ length: 400 }, (_, i) => [1 + (i % 7), i % 2 ? "left" : "right"]);
  const text = await encodeShared({ game: "g", round: { build: "b", seed: 1, runs, hash: "h" } });
  assert.ok(text.length < JSON.stringify(runs).length / 3, `${text.length} 자`);
});

test("주소 글: 깨진 글·꼴이 다른 판은 undefined", async () => {
  assert.equal(await decodeShared("!!not-base64"), undefined);
  assert.equal(await decodeShared(await encodeShared({ game: "g", round: { build: "b", seed: 1, runs: [[0, "x"]], hash: "h" } })), undefined, "틱 수 0 인 구간");
  assert.equal(await decodeShared(await encodeShared({ game: "g", round: { build: "b", seed: 1, runs: [], hash: "h", slots: [3 as never] } })), undefined, "슬롯 요약이 변수 묶음이 아니다");
});

test("오늘의 도전 날짜: 이 기기의 날짜 YYYYMMDD", () => {
  assert.equal(dailyDate(new Date(2026, 10, 30, 23, 59)), 20261130);
  assert.equal(dailyDate(new Date(2027, 0, 1, 0, 0)), 20270101);
});
