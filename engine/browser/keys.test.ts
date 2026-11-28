// 키 설정(keys.ts)의 순수한 부분: 기본 키 표, 키 바꾸기(맞바꾸기·예약 키), 키 이름. 검증.
import assert from "node:assert/strict";
import { test } from "node:test";
import { builtinSystems } from "../sim/systems.ts";
import { validateDef } from "../sim/validate.ts";
import type { GameDef } from "../sim/types.ts";
import { createKeymap, defaultKeys, keyLabel, merged, rebind } from "./keys.ts";

const def = (): GameDef => ({
  id: "t",
  title: "t",
  description: "t",
  tickRate: 60,
  world: { width: 100, height: 80, background: "#000" },
  actions: { left: { keys: ["ArrowLeft", "a"] }, jump: { keys: [" "], label: "{@jump}" }, ok: { keys: ["Enter"] }, tap: { keys: [], mouse: ["left"] } },
  vars: { lang: "ko" },
  locale: { langs: ["ko", "en"], var: "lang", strings: { jump: ["뛰기", "Jump"] } },
  prefabs: {},
  initial: [],
  systems: [{ use: "focus", with: { confirm: "ok", event: "select" } }],
  widgets: [{ button: { text: "keys", emit: "keys" }, x: 50, y: 40 }],
  keySettings: "keys",
});

test("키 설정: 기본 키 표는 키보드로 누르는 액션만", () => {
  assert.deepEqual(defaultKeys(def()), { left: ["ArrowLeft", "a"], jump: [" "], ok: ["Enter"] });
});

test("키 설정: 키를 바꾸면 그 액션은 새 키 하나, 그 키를 쓰던 액션은 그 키를 잃는다 (하나뿐이었으면 맞바꾼다)", () => {
  const base = defaultKeys(def());
  assert.deepEqual(rebind(base, "jump", "x"), { left: ["ArrowLeft", "a"], jump: ["x"], ok: ["Enter"] });
  assert.deepEqual(rebind(base, "jump", "a"), { left: ["ArrowLeft"], jump: ["a"], ok: ["Enter"] }, "키가 남는 액션은 그 키만 잃는다");
  assert.deepEqual(rebind(base, "jump", "Enter"), { left: ["ArrowLeft", "a"], jump: ["Enter"], ok: [" "] }, "키가 하나뿐이면 맞바꾼다");
  assert.deepEqual(rebind(base, "jump", " "), base, "같은 키면 그대로");
  assert.equal(rebind(base, "jump", "r"), base, "R 은 다시 시작 키라 줄 수 없다");
  assert.equal(rebind(base, "nope", "x"), base);
  assert.equal(rebind(base, "jump", "Shift"), base, "조합 키·한글 입력 중(Process)은 줄 수 없다");
  assert.equal(rebind(base, "jump", "Process"), base);
  assert.deepEqual(rebind(base, "jump", "X").jump, ["x"], "글자는 소문자로 (CapsLock·Shift)");
  assert.deepEqual(base, defaultKeys(def()), "원래 표는 바뀌지 않는다");
});

test("키 설정: 저장된 키는 지금 있는 액션의 맞는 값만 덮고, 새 액션의 기본 키와 겹치면 저장된 쪽이 갖는다", () => {
  const base = defaultKeys(def());
  const valid = (v: unknown): v is string[] => Array.isArray(v) && v.length > 0 && v.every((k) => typeof k === "string");
  assert.deepEqual(merged(base, { jump: ["x"], gone: ["y"], ok: 5 }, valid), { left: ["ArrowLeft", "a"], jump: ["x"], ok: ["Enter"] });
  assert.deepEqual(merged(base, { jump: ["a"] }, valid), { left: ["ArrowLeft"], jump: ["a"], ok: ["Enter"] }, "겹친 키는 저장된 액션이 갖는다");
  assert.equal(merged(base, { jump: ["Enter"] }, valid), base, "그래서 키가 없어지는 액션이 생기면 저장된 값을 버린다");
  assert.equal(merged(base, { jump: ["x"], ok: ["x"] }, valid), base, "저장된 값끼리 키가 겹치면 버린다");
  assert.deepEqual(merged(base, { jump: ["X"] }, valid).jump, ["x"], "저장된 글자도 소문자로");
});

test("키 설정: 글자 키는 대소문자 없이 찾는다 (CapsLock, 누른 채 Shift 를 누르고 뗄 때)", () => {
  const keys = createKeymap(def()); // localStorage 없는 환경: 기본 키
  assert.equal(keys.actionOf("a"), "left");
  assert.equal(keys.actionOf("A"), "left");
  assert.equal(keys.actionOf("ArrowLeft"), "left");
  assert.equal(keys.actionOf("arrowleft"), undefined, "글자 하나가 아닌 키 이름은 그대로");
});

test("키 설정: 화면에 보일 키 이름", () => {
  assert.deepEqual([" ", "ArrowLeft", "a", "Enter", "Escape"].map(keyLabel), ["Space", "←", "A", "Enter", "Esc"]);
});

test("검증: keySettings 는 어디선가 나는 이벤트, 액션 label 은 있는 문자열", () => {
  const d = def();
  assert.deepEqual(validateDef(d, builtinSystems), []);
  d.keySettings = "nope";
  assert.match(validateDef(d, builtinSystems).join("\n"), /keySettings: "nope" 를 발생시키는 버튼·시스템이 없음/);
  d.keySettings = "scene";
  assert.match(validateDef(d, builtinSystems).join("\n"), /keySettings: "scene" 는 엔진이 내는 고정 이벤트라 쓸 수 없음/, "엔진 고정 이벤트는 안 된다");
  d.keySettings = "keys";
  d.actions.jump.label = "{@nope}";
  assert.match(validateDef(d, builtinSystems).join("\n"), /actions\.jump\.label: locale\.strings 에 없는 문자열/);
});
