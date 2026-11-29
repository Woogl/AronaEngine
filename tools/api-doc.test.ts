// API 레퍼런스 생성: 소스의 선언과 주석을 뽑는다
import assert from "node:assert/strict";
import { test } from "node:test";
import { apiMarkdown, exportedValues, members } from "./api-doc.ts";

test("exportedValues: 내보낸 함수·상수의 선언과 바로 위 주석, 타입은 빼고 오버로드는 처음 것만", () => {
  const src = [
    "/** 더한다 */",
    "export function add(a: number, b: number): number {",
    "  return a + b;",
    "}",
    "export interface Skip { a: number }",
    "// 두 줄",
    "// 주석",
    "export const twice = (n: number) => n * 2;",
    "export const LIMIT = 3;",
    "export function over(a: string): string;",
    "export function over(a: number): number;",
    "const hidden = 1;",
    "export function wide(",
    "  a: number,",
    "  opts: { seed: number },",
    "): number {",
  ].join("\n");
  assert.deepEqual(exportedValues(src), [
    { sign: "add(a: number, b: number): number", doc: "더한다" },
    { sign: "twice(n: number)", doc: "두 줄 주석" },
    { sign: "LIMIT", doc: "" },
    { sign: "over(a: string): string", doc: "" },
    { sign: "wide(a: number, opts: { seed: number }): number", doc: "" },
  ]);
});

test("members: 블록 한 단계 안쪽 멤버만, 위 주석과 줄 끝 주석을 함께", () => {
  const src = [
    "export interface Ctx {",
    "  dt: number; // 한 틱의 초",
    "  /** 만든다.",
    "   *  번호를 돌려준다 */",
    "  spawn(prefab: string, at?: { x: number }): number;",
    "  rows(...c: (string | readonly string[])[]): { row: number }[];",
    "}",
    "const api = {",
    "  def,",
    "  /** 멈춘다 */",
    "  pause: () => void (paused = true),",
    "  dump: (id?: number) => {",
    "    inner: 1,",
    "  },",
    "};",
  ].join("\n");
  assert.deepEqual(members(src, /^export interface Ctx \{/), [
    { sign: "dt: number", doc: "한 틱의 초" },
    { sign: "spawn(prefab: string, at?: { x: number }): number", doc: "만든다. 번호를 돌려준다" },
    { sign: "rows(...c: (string | readonly string[])[]): { row: number }[]", doc: "" },
  ]);
  assert.deepEqual(members(src, /^const api = \{/), [
    { sign: "def", doc: "" },
    { sign: "pause()", doc: "멈춘다" },
    { sign: "dump(id?: number)", doc: "" },
  ]);
});

test("apiMarkdown: 실제 소스에서 ctx·import 함수·__engine 항목이 나온다", () => {
  const md = apiMarkdown();
  for (const line of ["- `spawn(prefab: string, overrides?: SpawnOverrides): number`", "- `system<", "- `scenario(", "- `shown()`", "- `exportReplay(): PlayLog`", "- `int(min: number, max: number): number` 양끝 포함", "- `at?: number`", "### engine/sim/params.ts"]) assert.ok(md.includes(line), line);
});
