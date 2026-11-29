// engine/browser/store.ts: 격리 틀 안 저장소는 틀이 준 값으로 시작하고, 바꾼 값을 틀에 알리며, 칸 상한을 넘으면 localStorage 처럼 던진다.
import assert from "node:assert/strict";
import { test } from "node:test";
import { PLAY_LOG_PREFIX } from "../sim/playlog.ts";
import { frameStore, gameStoreKeys, MAX_FRAME_STORE_CHARS } from "./store.ts";

test("틀 안 저장소: 시작 값(문자열만)을 읽고, 쓰고 지울 때마다 틀에 알린다", () => {
  const sent: [string, string | null][] = [];
  const s = frameStore({ "arona:hop": '{"best":3}', bad: 1 }, (k, v) => sent.push([k, v]));
  assert.equal(s.get("arona:hop"), '{"best":3}');
  assert.equal(s.get("bad"), null);
  s.set("arona:hop:slot1", "{}");
  s.remove("arona:hop");
  assert.equal(s.get("arona:hop"), null);
  assert.deepEqual(sent, [["arona:hop:slot1", "{}"], ["arona:hop", null]]);
  assert.equal(frameStore("깨진 값", () => {}).get("x"), null);
});

test("틀 안 저장소: 칸 전체가 상한을 넘는 쓰기는 던지고 앞 값을 남긴다 (틀에 보내지 않는다)", () => {
  const sent: string[] = [];
  const s = frameStore({}, (k) => sent.push(k));
  s.set("a", "1");
  assert.throws(() => s.set("a", "x".repeat(MAX_FRAME_STORE_CHARS)), /용량/);
  assert.throws(() => s.set("b", "x".repeat(MAX_FRAME_STORE_CHARS)), /용량/);
  assert.equal(s.get("a"), "1");
  assert.equal(s.get("b"), null);
  assert.deepEqual(sent, ["a"]);
});

test("게임 칸은 엔진이 쓰는 키(저장·슬롯·키 설정·플레이 기록)를 덮는다", () => {
  const { prefix, exact } = gameStoreKeys("hop");
  assert.equal(prefix, "arona:hop");
  assert.deepEqual(exact, [PLAY_LOG_PREFIX + "hop"]);
});
