// tools/game-page.ts: 커뮤니티 게임 격리 틀이 같은 출처·팝업·바깥 페이지 이동을 허용하지 않는다.
import assert from "node:assert/strict";
import { test } from "node:test";
import { FRAME_ALLOW, frameBody, guardedScript, SANDBOX } from "./game-page.ts";

test("격리 틀의 iframe 은 스크립트만 허용하고 같은 출처·팝업·바깥 이동·폼은 막는다", () => {
  for (const no of ["allow-same-origin", "allow-popups", "allow-top-navigation", "allow-forms", "allow-modals"]) assert.ok(!SANDBOX.includes(no), no);
  const body = frameBody("hop", "<aside></aside>");
  assert.match(body, /<iframe id="arona-frame"[^>]* sandbox="allow-scripts allow-pointer-lock"/);
  assert.match(body, /"play\/hop\.html" \+ location\.search/);
  assert.ok(body.endsWith("<aside></aside></body>"), "댓글은 틀 쪽에 붙는다");
});

test("커뮤니티 게임 본체는 틀 안(출처 \"null\")에서만 돌고, 사이트에서 바로 열면 틀로 간다 (use strict 는 맨 앞에 남는다)", () => {
  const g = guardedScript("hop", '"use strict";(()=>{go()})();');
  assert.equal(g, '"use strict";if(self.origin==="null"){(()=>{go()})();}else location.replace("../hop.html");');
  const ran: string[] = [];
  const run = (origin: string) => new Function("self", "location", "go", g)({ origin }, { replace: (u: string) => ran.push(`replace ${u}`) }, () => ran.push("game"));
  run("null");
  run("https://woogl.github.io");
  assert.deepEqual(ran, ["game", "replace ../hop.html"]);
  assert.ok(FRAME_ALLOW.includes("clipboard-write"), "온라인 초대 코드 복사");
});
