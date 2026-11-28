// JSON 정규 포맷 테스트: 값·키 순서 보존, 멱등, 한 줄/여러 줄 규칙.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { formatJson, jsonFiles, WIDTH } from "./format.ts";

test("정규 포맷은 값과 키 순서를 바꾸지 않고, 두 번 돌려도 같다", () => {
  for (const f of jsonFiles()) {
    const v: unknown = JSON.parse(readFileSync(f, "utf8"));
    const once = formatJson(v);
    assert.equal(JSON.stringify(JSON.parse(once)), JSON.stringify(v), f);
    assert.equal(formatJson(JSON.parse(once)), once, f);
  }
});

test("짧은 값은 한 줄, 긴 값은 원소마다 한 줄, 그림 격자는 항상 한 줄에 한 행", () => {
  assert.equal(formatJson({ b: 1, a: [1, 2], e: {}, l: [] }), '{"b":1,"a":[1,2],"e":{},"l":[]}\n');
  const long = { notes: "x".repeat(WIDTH) };
  assert.equal(formatJson({ m: long }), `{\n  "m": {\n    "notes": "${"x".repeat(WIDTH)}"\n  }\n}\n`);
  assert.equal(formatJson({ s: { pixels: ["ab", "cd"] } }), '{\n  "s": {\n    "pixels": [\n      "ab",\n      "cd"\n    ]\n  }\n}\n');
});
