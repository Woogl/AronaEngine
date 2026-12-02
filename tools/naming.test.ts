// 이름 규칙 검사 테스트: 코드 이름(tools/naming.ts)과 game.json 데이터 이름(validateDef).
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileNameError, namingErrors } from "./naming.ts";
import { validateDef } from "../engine/sim/validate.ts";
import { builtinSystems } from "../engine/sim/systems.ts";
import * as lantern from "../games/sample/last-lantern/index.ts";
import type { GameDef } from "../engine/sim/types.ts";

const names = (src: string) => namingErrors("x.ts", src).map((e) => e.replace(/^x\.ts:\d+: /, ""));

test("이름: 타입은 PascalCase, 함수·지역 변수는 camelCase", () => {
  assert.deepEqual(names("type GameDef = {}; interface Vec {} enum Kind {} function moveAndCollide() {}"), []);
  assert.equal(names("type game_def = {};").length, 1);
  assert.equal(names("interface vec {}").length, 1);
  assert.equal(names("function Move_it() {}").length, 1);
  assert.equal(names("function f() {\n  const W = 1;\n}").length, 1);
  assert.equal(names("let bad_name = 1;").length, 1);
});

test("이름: UPPER_SNAKE 는 모듈 최상위 const 만", () => {
  assert.deepEqual(names("const MAX_DEPTH = 2;\nexport const BUILTIN = {};\nconst builtinSystems = {};"), []);
  assert.equal(names("let MAX = 1;").length, 1);
  assert.equal(names("if (x) {\n  const MAX = 1;\n}").length, 1);
  assert.equal(names("export const Foo = 1;").length, 1);
});

test("이름: 주석·문자열·구조 분해·const 타입 매개변수는 무시한다", () => {
  assert.deepEqual(names('// const BAD_x = 1\nconst s = "type bad = 1";\nconst { A_b } = o;\nfunction f<const T>(v: T) {}'), []);
  assert.deepEqual(names("import type { Foo } from 'x';\nconst type = 1; o.type = type;"), []);
});

test("이름: 소스 파일은 소문자 케밥", () => {
  assert.equal(fileNameError("engine/render-canvas.ts"), undefined);
  assert.equal(fileNameError("tools/naming.test.ts"), undefined);
  assert.ok(fileNameError("engine/renderCanvas.ts"));
  assert.ok(fileNameError("tools/my_tool.ts"));
});

test("이름: game.json 데이터 이름 규칙을 validateDef 가 잡는다", () => {
  const def: GameDef = structuredClone(lantern.def);
  def.prefabs.chestOpen = def.prefabs.chest_open; // snake_case 여야 함
  def.vars.best_score = 0; // camelCase 여야 함
  def.actions.move_left = { keys: ["KeyQ"] }; // 한 단어
  def.sfx = { ...def.sfx, big_hit: "hit" }; // 이벤트도 한 단어
  const errs = validateDef(def, lantern.systems).filter((e) => e.includes("이름은"));
  for (const bad of ["prefabs.chestOpen", "vars.best_score", "actions.move_left", "sfx.big_hit"]) assert.ok(errs.some((e) => e.startsWith(bad)), `${bad} 를 잡아야 함: ${errs.join(" / ")}`);
});

test("이름: 빌트인 시스템 이름은 camelCase", () => {
  for (const name of Object.keys(builtinSystems)) assert.match(name, /^[a-z][a-zA-Z0-9]*$/);
});

test("이름: declare const 도 최상위 상수로 본다", () => {
  assert.deepEqual(names("declare const MAX_X: number;\nexport declare const LIMIT: number;"), []);
});
