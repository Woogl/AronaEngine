// tools/site-thumbs.ts: 배포 빌드는 검사 단계가 넘긴 썸네일 중 빌드한 게임의 PNG 만 받는다.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { thumbProblem } from "./site-thumbs.ts";

test("썸네일: 빌드한 게임의 <id>.png 이고 PNG 머리말로 시작할 때만", () => {
  const dir = mkdtempSync(join(tmpdir(), "arona-thumbs-"));
  try {
    writeFileSync(join(dir, "hop.html"), "");
    writeFileSync(join(dir, "index.html"), "");
    const png = join(dir, "png");
    writeFileSync(png, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]));
    const html = join(dir, "html");
    writeFileSync(html, "<script>x</script>");
    assert.equal(thumbProblem("hop.png", dir, png), undefined);
    assert.match(thumbProblem("hop.png", dir, html) ?? "", /PNG/);
    assert.match(thumbProblem("jump.png", dir, png) ?? "", /빌드한 게임/);
    assert.match(thumbProblem("index.png", dir, png) ?? "", /이름/);
    assert.match(thumbProblem("../hop.png", dir, png) ?? "", /이름/);
    assert.match(thumbProblem("hop.html", dir, png) ?? "", /이름/);
  } finally {
    rmSync(dir, { recursive: true });
  }
});
