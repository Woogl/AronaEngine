// 키 설정(keys.ts)의 순수한 부분: 기본 키 표, 키 바꾸기(맞바꾸기·예약 키), 키 이름. 검증.
import assert from "node:assert/strict";
import { test } from "node:test";
import { builtinSystems } from "../sim/systems.ts";
import { validateDef } from "../sim/validate.ts";
import type { GameDef } from "../sim/types.ts";
import { defaultKeys, keyLabel, rebind } from "./keys.ts";

const def = (): GameDef => ({
  id: "t",
  title: "t",
  description: "t",
  tickRate: 60,
  world: { width: 100, height: 80, background: "#000" },
  actions: { left: { keys: ["ArrowLeft", "a"] }, jump: { keys: [" "], label: "{@jump}" }, ok: { keys: ["Enter"] }, tap: { keys: [], mouse: ["left"] } },
  vars: { lang: 0 },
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
  assert.deepEqual(base, defaultKeys(def()), "원래 표는 바뀌지 않는다");
});

test("키 설정: 화면에 보일 키 이름", () => {
  assert.deepEqual([" ", "ArrowLeft", "a", "Enter", "Escape"].map(keyLabel), ["Space", "←", "A", "Enter", "Esc"]);
});

test("검증: keySettings 는 어디선가 나는 이벤트, 액션 label 은 있는 문자열", () => {
  const d = def();
  assert.deepEqual(validateDef(d, builtinSystems), []);
  d.keySettings = "nope";
  assert.match(validateDef(d, builtinSystems).join("\n"), /keySettings: "nope" 를 발생시키는 버튼·시스템이 없음/);
  d.keySettings = "keys";
  d.actions.jump.label = "{@nope}";
  assert.match(validateDef(d, builtinSystems).join("\n"), /actions\.jump\.label: locale\.strings 에 없는 문자열/);
});
