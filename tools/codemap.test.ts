// 코드 지도 테스트: 모든 엔진·도구 파일에 첫 줄 설명 주석이 있다.
import assert from "node:assert/strict";
import { test } from "node:test";
import { codeMap, headerOf } from "./codemap.ts";

test("모든 engine·tools 파일 첫 줄에 하는 일 주석이 있다 (npm run map)", () => {
  assert.deepEqual(codeMap().missing, []);
});

test("첫 줄 주석만 설명으로 인정한다", () => {
  assert.equal(headerOf(String.fromCharCode(0xfeff) + "// 하는 일\nimport x"), "하는 일");
  assert.equal(headerOf("import x\n// 늦은 주석"), undefined);
  assert.equal(headerOf("//\n"), undefined);
});
