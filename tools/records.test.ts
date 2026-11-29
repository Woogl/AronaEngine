// 사람 플레이 기록 수집 서버와 내려받기 테스트: 꼴이 맞는 판만 저장하고, 읽기 토큰이 있어야 내주고, 보낸 사람에 대한 값은 남기지 않는다
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { MAX_RECORD_CHARS, recordBody } from "../engine/browser/records.ts";
import type { PlayRound } from "../engine/sim/playlog.ts";
import { acceptRecord, handleRecords, MAX_RECORD_TICKS, RECORDS_PAGE, type RecordsDb, type RecordsEnv } from "./records-worker.ts";
import { buildId } from "./build-id.ts";
import { fetchRounds, logsByBuild } from "./records.ts";

const ID = "123e4567-e89b-42d3-a456-426614174000";
const round = (over: Partial<PlayRound> = {}): PlayRound => ({ build: "abc1234", seed: 7, runs: [[3], [2, "jump"]], hash: "h", ...over });
const body = (over: Record<string, unknown> = {}) => JSON.stringify({ id: ID, game: "platformer", round: round(), ...over });

/** D1 대신 메모리 SQLite: 실제 표(records-worker.sql)에 서버의 SQL 을 그대로 돌린다 */
function fakeDb() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(readFileSync("tools/records-worker.sql", "utf8"));
  const db: RecordsDb = {
    prepare: (sql) => ({
      bind: (...v) => ({
        run: async () => void sqlite.prepare(sql).run(...v),
        all: async () => ({ results: sqlite.prepare(sql).all(...v) as Record<string, unknown>[] }),
      }),
    }),
  };
  return { db, rows: () => sqlite.prepare("SELECT rowid AS n, * FROM records ORDER BY rowid").all().map((r) => ({ ...r })) };
}
const env = (db: RecordsDb, over: Partial<RecordsEnv> = {}): RecordsEnv => ({ DB: db, ALLOW_ORIGIN: "https://site.example", READ_TOKEN: "secret", ...over });
const ORIGIN = { Origin: "https://site.example" };
const post = (text: string, headers: Record<string, string> = ORIGIN) => new Request("https://r.example/", { method: "POST", body: text, headers });
const get = (query: string, token?: string) => new Request(`https://r.example/?${query}`, { headers: token === undefined ? {} : { Authorization: `Bearer ${token}` } });

test("브라우저가 만든 본문을 서버가 그대로 받는다", () => {
  const sent = recordBody("platformer", ID, round({ saved: { best: 3, lang: "ko" } }));
  assert.deepEqual(acceptRecord(sent ?? ""), { id: ID, game: "platformer", round: round({ saved: { best: 3, lang: "ko" } }) });
});

test("acceptRecord: 빌드 도구가 만드는 빌드 번호 꼴을 모두 받는다", () => {
  for (const build of [buildId(), "f1df36bbbc", "f1df36bbbc+", "dev"]) assert.equal(acceptRecord(body({ round: round({ build }) }))?.round.build, build);
});

test("acceptRecord: 꼴이 다른 본문은 받지 않는다", () => {
  const state = { tick: 0, scene: "a", vars: {}, ecs: {}, below: [] };
  const bad = [
    "not json",
    "null",
    body({ id: "me@example.com" }),
    body({ game: "../x" }),
    body({ round: { ...round(), build: "a b" } }),
    body({ round: { ...round(), seed: 1.5 } }),
    body({ round: { ...round(), runs: [[0, "jump"]] } }),
    body({ round: { ...round(), hash: "h".repeat(65) } }),
    body({ round: { ...round(), runs: [[1e12, "jump"]] } }),
    body({ round: { ...round(), runs: [[MAX_RECORD_TICKS, "jump"], [1]] } }),
    body({ round: { ...round(), start: state } }),
    body({ round: { ...round(), saved: { name: { first: "x" } } } }),
    body({ round: { ...round(), saved: [1] } }),
    body({ round: { ...round(), saved: { note: "x".repeat(201) } } }),
    body({ round: { ...round(), runs: [[1, "x".repeat(MAX_RECORD_CHARS)]] } }),
  ];
  for (const text of bad) assert.equal(acceptRecord(text), undefined, text.slice(0, 80));
});

test("acceptRecord: 아는 필드만 남긴다 (딸려 온 값은 버린다)", () => {
  const got = acceptRecord(body({ email: "me@example.com", round: { ...round(), name: "someone" } }));
  assert.deepEqual(got, { id: ID, game: "platformer", round: round() });
});

test("POST: 판을 저장하고, 같은 id 는 덮어쓴다. 보낸 사람에 대한 값은 저장하지 않는다", async () => {
  const { db, rows } = fakeDb();
  const headers = { ...ORIGIN, "CF-Connecting-IP": "203.0.113.9", "User-Agent": "TestBrowser/1", Cookie: "who=me" };
  assert.equal((await handleRecords(post(body(), headers), env(db), "2026-11-29")).status, 204);
  assert.equal((await handleRecords(post(body({ round: round({ runs: [[9, "jump"]] }) }), headers), env(db), "2026-11-30")).status, 204);
  assert.deepEqual(rows(), [{ n: 1, id: ID, game: "platformer", build: "abc1234", day: "2026-11-30", round: JSON.stringify(round({ runs: [[9, "jump"]] })) }]);
  assert.doesNotMatch(JSON.stringify(rows()), /203\.0\.113|TestBrowser|who=me/);
});

test("POST: 다른 게임 이름으로는 남의 판을 덮어쓰지 못한다", async () => {
  const { db, rows } = fakeDb();
  await handleRecords(post(body()), env(db), "d1");
  await handleRecords(post(body({ game: "barrage", round: round({ seed: 99 }) })), env(db), "d2");
  assert.equal(rows().length, 1);
  assert.equal(rows()[0].game, "platformer");
  assert.equal(rows()[0].day, "d1");
});

test("POST: 허용하지 않은 사이트·잘못된 본문·너무 큰 본문은 거절한다", async () => {
  const { db, rows } = fakeDb();
  assert.equal((await handleRecords(post(body(), { Origin: "https://other.example" }), env(db), "d")).status, 403);
  assert.equal((await handleRecords(post("{}"), env(db), "d")).status, 400);
  assert.equal((await handleRecords(post(body(), { ...ORIGIN, "Content-Length": String(MAX_RECORD_CHARS * 4 + 1) }), env(db), "d")).status, 413);
  assert.equal((await handleRecords(post(body(), {}), env(db), "d")).status, 403, "Origin 없이 보낸 것");
  assert.equal(rows().length, 0);
  // 허용 사이트를 정하지 않은 서버는 어디서든 받는다
  assert.equal((await handleRecords(post(body(), { Origin: "https://other.example" }), env(db, { ALLOW_ORIGIN: "" }), "d")).status, 204);
});

test("GET: 읽기 토큰이 맞아야 내준다 (토큰을 정하지 않은 서버는 아무에게도 안 내준다)", async () => {
  const { db } = fakeDb();
  await handleRecords(post(body()), env(db), "2026-11-29");
  assert.equal((await handleRecords(get("game=platformer"), env(db), "d")).status, 401);
  assert.equal((await handleRecords(get("game=platformer", "wrong!"), env(db), "d")).status, 401);
  assert.equal((await handleRecords(get("game=platformer", ""), env(db, { READ_TOKEN: "" }), "d")).status, 401);
  assert.equal((await handleRecords(get("game=", "secret"), env(db), "d")).status, 400);
  const res = await handleRecords(get("game=platformer", "secret"), env(db), "d");
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { records: [{ n: 1, day: "2026-11-29", round: round() }] });
});

test("그 밖의 메서드: OPTIONS 는 허용 사이트를 알리고, 나머지는 405", async () => {
  const { db } = fakeDb();
  const options = await handleRecords(new Request("https://r.example/", { method: "OPTIONS" }), env(db), "d");
  assert.equal(options.status, 204);
  assert.equal(options.headers.get("Access-Control-Allow-Origin"), "https://site.example");
  assert.equal((await handleRecords(new Request("https://r.example/", { method: "DELETE" }), env(db), "d")).status, 405);
});

test("npm run records: 쪽을 끝까지 받아 빌드별 리플레이 파일로 나눈다", async () => {
  const { db } = fakeDb();
  const total = RECORDS_PAGE + 3;
  for (let i = 0; i < total; i++) {
    const id = ID.slice(0, -4) + String(i).padStart(4, "0");
    await handleRecords(post(body({ id, round: round({ seed: i, build: i % 2 ? "bbb" : "aaa" }) })), env(db), "d");
  }
  await handleRecords(post(body({ id: ID.slice(0, -4) + "ffff", game: "barrage" })), env(db), "d");
  const calls: string[] = [];
  const viaServer: typeof fetch = async (input, init) => (calls.push(String(input)), handleRecords(new Request(String(input), init), env(db), "d"));
  const rounds = await fetchRounds("https://r.example/", "secret", "platformer", viaServer);
  assert.equal(calls.length, 2);
  assert.deepEqual(rounds.map((r) => r.seed), Array.from({ length: total }, (_, i) => i));
  const logs = logsByBuild("platformer", rounds);
  assert.deepEqual(Object.keys(logs).sort(), ["aaa", "bbb"]);
  assert.equal(logs.aaa.game, "platformer");
  assert.deepEqual(logs.bbb.rounds.slice(0, 2).map((r) => r.seed), [1, 3]);
  await assert.rejects(fetchRounds("https://r.example/", "wrong", "platformer", viaServer), /401/);
});
