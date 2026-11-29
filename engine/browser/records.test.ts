// 사람 플레이 기록 보내기 테스트: 동의한 사람의 판만, 보낼 만한 판만 보낸다
import { test } from "node:test";
import assert from "node:assert/strict";
import type { PlayRound } from "../sim/playlog.ts";
import { browserIo, createRecords, MAX_LEAVING_BYTES, MAX_RECORD_CHARS, recordBody, type RecordsIo } from "./records.ts";

const round = (over: Partial<PlayRound> = {}): PlayRound => ({ build: "abc1234", seed: 7, runs: [[3], [2, "jump"]], hash: "h", ...over });

/** 가짜 브라우저: 저장된 답, 물어본 횟수, 보낸 본문을 적는다 */
function fakeIo(stored: string | null, canStore = true) {
  const log = { consent: stored, asked: 0, posts: [] as { url: string; body: string; leaving: boolean }[], answer: (_yes: boolean) => {}, ids: 0 };
  const io: RecordsIo = {
    consent: () => log.consent,
    setConsent: (v) => void (canStore && (log.consent = v)),
    ask: (answer) => (log.asked++, (log.answer = answer)),
    post: (url, body, leaving) => void log.posts.push({ url, body, leaving }),
    id: () => `id${++log.ids}`,
  };
  return { io, log };
}

test("recordBody: 한 판을 id·game·round 로 담는다", () => {
  assert.deepEqual(JSON.parse(recordBody("platformer", "x", round()) ?? ""), { id: "x", game: "platformer", round: round() });
});

test("recordBody: 값을 고친 판·입력이 없는 판·너무 긴 판은 보내지 않는다", () => {
  const state = { tick: 0, scene: "a", vars: {}, ecs: {}, below: [] } as unknown as PlayRound["start"];
  assert.equal(recordBody("g", "x", round({ start: state })), undefined);
  assert.equal(recordBody("g", "x", round({ runs: [[500]] })), undefined);
  assert.equal(recordBody("g", "x", round({ runs: [] })), undefined);
  const long = round({ runs: Array.from({ length: MAX_RECORD_CHARS / 8 }, (_, i) => [1, `@${i},${i}`] as [number, string]) });
  assert.equal(recordBody("g", "x", long), undefined);
});

test("수집 주소가 없으면 묻지도 보내지도 않는다", () => {
  const { io, log } = fakeIo(null);
  createRecords("g", "", io).send(round(), true);
  assert.equal(log.asked, 0);
  assert.equal(log.posts.length, 0);
  assert.equal(log.ids, 0);
});

test("아직 답하지 않은 사람에게 한 번 묻고, 답하기 전에는 보내지 않는다", () => {
  const { io, log } = fakeIo(null);
  const records = createRecords("g", "https://r.example", io);
  assert.equal(log.asked, 1);
  records.send(round(), false);
  assert.equal(log.posts.length, 0);
  log.answer(true);
  assert.equal(log.consent, "yes");
  records.send(round(), true);
  assert.deepEqual(log.posts.map((p) => p.url), ["https://r.example"]);
});

test("거절하면 저장하고 보내지 않으며, 이미 답한 사람에게는 다시 묻지 않는다", () => {
  const first = fakeIo(null);
  const records = createRecords("g", "u", first.io);
  first.log.answer(false);
  records.send(round(), true);
  assert.equal(first.log.consent, "no");
  assert.equal(first.log.posts.length, 0);
  for (const stored of ["yes", "no"]) {
    const again = fakeIo(stored);
    createRecords("g", "u", again.io).send(round(), true);
    assert.equal(again.log.asked, 0);
    assert.equal(again.log.posts.length, stored === "yes" ? 1 : 0);
  }
});

test("같은 판은 같은 id 로 다시 보내고, 판이 끝나면 다음 판은 새 id 다", () => {
  const { io, log } = fakeIo("yes");
  const records = createRecords("g", "u", io);
  records.send(round(), false);
  records.send(round({ hash: "later" }), true);
  records.send(round(), true);
  assert.deepEqual(log.posts.map((p) => JSON.parse(p.body).id), ["id1", "id1", "id2"]);
  assert.deepEqual(log.posts.map((p) => p.leaving), [true, false, false], "페이지를 떠나는 중에만 keepalive 로 보낸다");
});

test("달라지지 않은 판은 다시 보내지 않는다 (숨김·떠남 알림이 잇달아 올 때)", () => {
  const { io, log } = fakeIo("yes");
  const records = createRecords("g", "u", io);
  records.send(round(), false);
  records.send(round(), false);
  assert.equal(log.posts.length, 1);
  records.send(round({ hash: "moved" }), false);
  assert.equal(log.posts.length, 2);
});

test("떠나는 중에는 바이트 상한 안의 판만 보내고, 긴 판은 끝날 때 보낸다 (한글은 글자보다 바이트가 많다)", () => {
  const { io, log } = fakeIo("yes");
  const records = createRecords("g", "u", io);
  const big = round({ runs: Array.from({ length: MAX_LEAVING_BYTES / 10 }, (_, i) => [1, `@${i},${i}`] as [number, string]) });
  const korean = round({ runs: [[1, "가".repeat(MAX_LEAVING_BYTES / 2)]] }); // 글자 수는 상한의 절반, 바이트는 1.5배
  assert.ok((recordBody("g", "x", korean) ?? "").length < MAX_LEAVING_BYTES);
  records.send(big, false);
  records.send(korean, false);
  assert.equal(log.posts.length, 0);
  records.send(big, true);
  assert.deepEqual(log.posts.map((p) => p.leaving), [false]);
});

test("브라우저의 판 번호는 randomUUID 없이도 서버가 받는 꼴이다", () => {
  const id = browserIo.id();
  assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  assert.notEqual(id, browserIo.id());
});

test("다른 곳(게임 목록·다른 탭)에서 끄면 바로 따른다", () => {
  const { io, log } = fakeIo(null);
  const records = createRecords("g", "u", io);
  log.answer(true);
  log.consent = "no";
  records.send(round(), true);
  assert.equal(log.posts.length, 0);
});

test("답을 저장하지 못해도 고른 페이지에서는 그 답을 따른다", () => {
  const { io, log } = fakeIo(null, false);
  const records = createRecords("g", "u", io);
  log.answer(true);
  records.send(round(), true);
  assert.equal(log.posts.length, 1);
});
