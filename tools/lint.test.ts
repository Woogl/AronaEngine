import assert from "node:assert/strict";
import { test } from "node:test";
import { lintSource } from "./lint.ts";

const lint = (src: string) => lintSource("x.ts", src);

test("린트: 타입 위치의 any 를 잡는다", () => {
  assert.equal(lint("let a: any = 1;").length, 1);
  assert.equal(lint("f(x as any);").length, 1);
  assert.equal(lint("type T = Record<string, any>;").length, 1);
  assert.equal(lint("const xs: any[] = [];").length, 1);
});

test("린트: 문자열·주석·정규식·템플릿 안의 any 와 비슷한 이름은 무시한다", () => {
  assert.deepEqual(lint('const s = "any"; // any\n/* any */ const r = /any/g;'), []);
  assert.deepEqual(lint("const t = `any ${1 + 2} any`; const many = 1; o.any = 2; const anyway = 3;"), []);
  assert.equal(lint("const t = `${(x as any).y}`;").length, 1);
  assert.deepEqual(lint("const r = /[\"']/; let n = 1;"), []);
});

test("린트: @ts-ignore / @ts-nocheck 를 잡는다", () => {
  assert.equal(lint("// @ts-" + "ignore\nlet a = 1;").length, 1);
  assert.equal(lint("/* @ts-" + "nocheck */").length, 1);
  assert.deepEqual(lint("// @ts-expect-error 이유\nlet a = 1;"), []);
});
