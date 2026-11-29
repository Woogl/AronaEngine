// 빌드 번호 견주기: 깨끗한 커밋끼리만 같은 빌드다
import assert from "node:assert/strict";
import { test } from "node:test";
import { sameBuild } from "./build-id.ts";

test("sameBuild: 같은 커밋만 같다. 커밋 안 한 변경(+)·dev·unknown 은 같다고 하지 않는다", () => {
  assert.equal(sameBuild("9c492cf4f1", "9c492cf4f1"), true);
  assert.equal(sameBuild("9c492cf4f1", "0000000000"), false);
  for (const b of ["9c492cf4f1+", "dev", "unknown"]) assert.equal(sameBuild(b, b), false);
});
