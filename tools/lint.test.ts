// 강타입 린트(any·@ts-ignore 금지) 테스트.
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

test("린트: 키워드 뒤 정규식·닫히지 않은 따옴표에서도 줄 번호가 맞다", () => {
  assert.deepEqual(lint("function f(s: string) {\n  return /'`/.test(s);\n}\nconst x: any = 1;"), ["x.ts:4: any 금지 (unknown 으로 받고 좁히거나 정확한 타입을 쓴다)"]);
  assert.deepEqual(lint("const s = 'oops\nconst x: any = 1;"), ["x.ts:2: any 금지 (unknown 으로 받고 좁히거나 정확한 타입을 쓴다)"]);
});

test("린트: @ts-ignore / @ts-nocheck 를 잡는다", () => {
  assert.equal(lint("// @ts-" + "ignore\nlet a = 1;").length, 1);
  assert.equal(lint("/* @ts-" + "nocheck */").length, 1);
  assert.deepEqual(lint("// @ts-expect-error 이유\nlet a = 1;"), []);
});

test("린트: 클래스 상속을 잡는다 (ECS: 컴포넌트는 데이터, 시스템은 함수)", () => {
  assert.equal(lint("class Tank extends Enemy {}").length, 1);
  assert.equal(lint("export class A<T> extends B<T> {").length, 1);
  assert.deepEqual(lint('const s = "class A extends B"; type X<T extends string> = T;'), []);
  assert.deepEqual(lint("class Box<T extends string> { v!: T }"), [], "제네릭 제약은 상속이 아님");
  assert.equal(lint("const A = class extends B {};").length, 1);
  assert.equal(lint("export default class extends B {}").length, 1);
  assert.deepEqual(lint("let a = 1;\nclass Foo\n  extends Bar {}"), ["x.ts:2: 클래스 상속 금지 (ECS: 컴포넌트는 데이터, 시스템은 함수. 데이터 기본값은 프리팹 extends)"]);
});
