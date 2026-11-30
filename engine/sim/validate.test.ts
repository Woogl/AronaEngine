// engine/sim/validate.ts: game.json 제목은 한 줄 40자, 설명은 한 줄 120자까지 (게임 목록 카드가 넘치지 않게).
import assert from "node:assert/strict";
import { test } from "node:test";
import { arr, dataMap, entry, obj, opt, ref, system, text } from "./params.ts";
import { gameSchema } from "./schema.ts";
import { builtinSystems } from "./systems.ts";
import type { GameDef } from "./types.ts";
import { validateDef } from "./validate.ts";

const def = (title: string, description: string): GameDef => ({
  id: "g",
  title,
  description,
  tickRate: 60,
  world: { width: 100, height: 100, background: "#000" },
  actions: {},
  vars: {},
  components: {},
  prefabs: {},
  initial: [],
  systems: [],
});
const lengthErrs = (title: string, description: string) => validateDef(def(title, description), builtinSystems).filter((e) => /^(title|description):/.test(e));

test("제목 40자·설명 120자까지는 통과한다 (한글도 한 글자)", () => {
  assert.deepEqual(lengthErrs("가".repeat(40), "나".repeat(120)), []);
});

test("길거나 여러 줄인 제목·설명은 막는다", () => {
  assert.deepEqual(lengthErrs("가".repeat(41), "나".repeat(121)), ["title: 한 줄 40자 이하 (지금 41자)", "description: 한 줄 120자 이하 (지금 121자)"]);
  assert.equal(lengthErrs("두\n줄", "설명").length, 1);
  assert.equal(lengthErrs("제목", "두\n줄").length, 1);
  assert.equal(lengthErrs("두\r줄", "설명").length, 1);
});

test("기능 모듈 데이터(dataMap): 쓰는 시스템이 있어야 하고, 항목 꼴·글·항목 이름·이름 규칙·모듈 check 를 보고, 스키마에 나온다", () => {
  const notes = dataMap("notes", obj({ say: text(), next: opt(entry("notes")), tags: opt(arr(ref("prefab"))) }), "쪽지", (_n, v) => (v.say === "x" ? "x 는 안 된다" : undefined));
  const systems = { ...builtinSystems, read: system({ first: entry("notes") }, "테스트: 쪽지를 읽는다", () => {}, { data: [notes] }) };
  const make = (data: unknown, use = true) => ({ ...def("t", "t"), vars: { coins: 1 }, notes: data, systems: use ? [{ use: "read", with: { first: "a" } }] : [] }) as unknown as GameDef;
  const errs = (data: unknown, use = true) => validateDef(make(data, use), systems).join("\n");
  assert.equal(errs({ a: { say: "hi {coins}", next: "b" }, b: { say: "bye" } }), "");
  assert.match(errs({ a: { say: "hi" } }, false), /notes: read 시스템의 데이터다/);
  assert.match(errs({ a: { say: 3 } }), /notes\.a\.say: string 이어야 함/);
  assert.match(errs({ a: { say: "{nope}" } }), /notes\.a\.say: 없는 변수 \{nope\}/);
  assert.match(errs({ a: { say: "hi", next: "zz" } }), /notes\.a\.next: notes 에 없는 항목 "zz"/);
  assert.match(errs({ b: { say: "hi" } }), /systems\[0\]\.with\.first: notes 에 없는 항목 "a"/);
  assert.match(errs({ a: { say: "x" } }), /notes\.a: x 는 안 된다/);
  assert.match(errs({ a: { say: "hi", tags: ["p"] } }), /tags\[0\]: 모듈 데이터에서는 text\(\)·entry\(\) 말고/);
  assert.match(errs({ a: { say: "hi" }, Bad: { say: "hi" } }), /notes\.Bad: 이름은/);
  assert.match(errs([]), /notes: \{ 이름: 값 \} 객체여야 함/);
  const props = (gameSchema(systems) as { properties: Record<string, { description?: string }> }).properties;
  assert.match(String(props.notes?.description), /쪽지 \(기능 모듈 데이터\)/);
  assert.equal((gameSchema(builtinSystems) as { properties: Record<string, unknown> }).properties.notes, undefined, "그 시스템이 없는 엔진 스키마에는 없다");
});
