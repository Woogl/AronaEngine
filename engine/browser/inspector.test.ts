// 인스펙터 값 칸: 적은 글을 값으로 읽는다
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseValue } from "./inspector.ts";

test("parseValue: 숫자·참거짓은 그 값으로, 그 밖에는 글 그대로", () => {
  assert.deepEqual(["3", " -1.5 ", "true", "false", "ko", "", "1e2", "0x10 번"].map(parseValue), [3, -1.5, true, false, "ko", "", 100, "0x10 번"]);
});
