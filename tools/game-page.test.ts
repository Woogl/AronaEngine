// tools/game-page.ts: 커뮤니티 게임 격리 틀이 같은 출처·팝업·바깥 페이지 이동을 허용하지 않는다.
import assert from "node:assert/strict";
import { test } from "node:test";
import { frameBody, SANDBOX } from "./game-page.ts";

test("격리 틀의 iframe 은 스크립트만 허용하고 같은 출처·팝업·바깥 이동·폼은 막는다", () => {
  for (const no of ["allow-same-origin", "allow-popups", "allow-top-navigation", "allow-forms", "allow-modals"]) assert.ok(!SANDBOX.includes(no), no);
  const body = frameBody("hop", "<aside></aside>");
  assert.match(body, /<iframe id="arona-frame"[^>]* sandbox="allow-scripts allow-pointer-lock"/);
  assert.match(body, /"play\/hop\.html" \+ location\.search/);
  assert.ok(body.endsWith("<aside></aside></body>"), "댓글은 틀 쪽에 붙는다");
});
