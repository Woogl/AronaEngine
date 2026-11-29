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

test("게임 번들은 모듈 스크립트다: 최상위 await 가 든 번들도 틀 안 검사로 감싼 채 모듈로 읽힌다", async () => {
  const g = guardedScript("hop", "await 0;globalThis.hopRan=1;");
  assert.equal(g, 'if(self.origin==="null"){await 0;globalThis.hopRan=1;}else location.replace("../hop.html");');
  // 모듈로 읽혀야 한다 (문법 오류면 import 가 던진다). 틀 안인 척 self.origin 을 "null" 로 둔다
  Object.assign(globalThis, { self: { origin: "null" } });
  await import(`data:text/javascript,${encodeURIComponent(g)}`);
  assert.equal((globalThis as { hopRan?: number }).hopRan, 1);
});
