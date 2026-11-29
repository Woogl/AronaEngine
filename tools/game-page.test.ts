// tools/game-page.ts: 커뮤니티 게임 격리 틀이 같은 출처·팝업·바깥 페이지 이동을 허용하지 않는다.
import assert from "node:assert/strict";
import { test } from "node:test";
import { FRAME_STORE_MESSAGE, MAX_COMMUNITY_STORE_CHARS, MAX_FRAME_STORE_CHARS } from "../engine/browser/store.ts";
import { PLAY_LOG_PREFIX } from "../engine/sim/playlog.ts";
import { FRAME_ALLOW, frameBody, guardedScript, SANDBOX } from "./game-page.ts";

test("격리 틀의 iframe 은 스크립트만 허용하고 같은 출처·팝업·바깥 이동·폼은 막는다", () => {
  for (const no of ["allow-same-origin", "allow-popups", "allow-top-navigation", "allow-forms", "allow-modals"]) assert.ok(!SANDBOX.includes(no), no);
  const body = frameBody("hop", "Hop <1>", "some-one", "<aside></aside>");
  assert.match(body, /setAttribute\("sandbox", "allow-scripts allow-pointer-lock"\)/);
  assert.match(body, /<b>Hop &lt;1&gt;<\/b><span>만든 사람 <a href="https:\/\/github\.com\/some-one"[^>]*>@some-one<\/a>/, "위 띠에 제목·게시자");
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

test("격리 틀의 저장 연결: 그 게임 칸 값만 iframe 이름으로 넘기고, 그 iframe 이 보낸 그 게임 칸의 상한 안 쓰기만 사이트 저장소에 쓴다", () => {
  const data = new Map<string, string>([["arona:hop", "1"], ["arona:hop:keys", "k"], ["arona:hopper", "남의 것"], ["arona:other", "남의 것"], [PLAY_LOG_PREFIX + "hop", "p"]]);
  const { frame, send } = openFrame(frameBody("hop", "Hop", "a", ""), data);
  assert.equal(frame.src, "play/hop.html?seed=1");
  assert.deepEqual(JSON.parse(frame.name), { "arona:hop": "1", "arona:hop:keys": "k", [PLAY_LOG_PREFIX + "hop"]: "p" });
  send({ type: FRAME_STORE_MESSAGE, key: "arona:hop:slot1", value: "s" });
  send({ type: FRAME_STORE_MESSAGE, key: "arona:hop", value: null });
  send({ type: FRAME_STORE_MESSAGE, key: "arona:other", value: "x" }); // 다른 게임 칸
  send({ type: FRAME_STORE_MESSAGE, key: "arona:hopper", value: "x" }); // 이름이 hop 으로 시작하는 다른 게임
  send({ type: FRAME_STORE_MESSAGE, key: "records-consent", value: "yes" });
  send({ type: FRAME_STORE_MESSAGE, key: "arona:hop:slot2", value: "x".repeat(MAX_FRAME_STORE_CHARS) }); // 칸 상한 초과
  send({ type: FRAME_STORE_MESSAGE, key: "arona:hop:slot3", value: 3 });
  send({ type: FRAME_STORE_MESSAGE, key: "arona:hop:slot4", value: "x" }, {}); // 다른 창이 보냄
  send("arona:hop:slot5");
  assert.deepEqual(Object.fromEntries(data), { "arona:hop:keys": "k", "arona:hopper": "남의 것", "arona:other": "남의 것", [PLAY_LOG_PREFIX + "hop"]: "p", "arona:hop:slot1": "s" });
});

test("격리 틀의 저장 연결: 커뮤니티 게임 칸을 모두 합친 크기도 상한 안이어야 쓴다 (샘플 게임 저장 몫을 남긴다)", () => {
  const big = "x".repeat(MAX_FRAME_STORE_CHARS - 100);
  const data = new Map<string, string>(Array.from({ length: Math.floor(MAX_COMMUNITY_STORE_CHARS / big.length) }, (_, i) => [`arona:g${i}`, big]));
  data.set("arona:platformer", big); // 샘플 게임 칸은 세지 않는다
  const ids = ["hop", ...Array.from({ length: data.size - 1 }, (_, i) => `g${i}`)];
  const { send } = openFrame(frameBody("hop", "Hop", "a", "", ids), data);
  send({ type: FRAME_STORE_MESSAGE, key: "arona:hop", value: "y".repeat(1000) });
  assert.equal(data.get("arona:hop"), undefined, "합계 초과");
  send({ type: FRAME_STORE_MESSAGE, key: "arona:hop", value: "y" });
  assert.equal(data.get("arona:hop"), "y");
});

/** 틀 스크립트를 가짜 DOM·저장소로 돌린다 */
function openFrame(body: string, data: Map<string, string>) {
  const script = /<script>(\(\(\) => \{[\s\S]*?\}\)\(\);)<\/script>/.exec(body)?.[1] ?? "";
  const localStorage = {
    get length() {
      return data.size;
    },
    key: (i: number) => [...data.keys()][i] ?? null,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
  const child = {};
  const frame = { name: "", src: "", contentWindow: child, addEventListener: () => {}, setAttribute: () => {} };
  let onMessage: (e: { source: unknown; data: unknown }) => void = () => {};
  const listen = (type: string, f: typeof onMessage) => void (type === "message" && (onMessage = f));
  new Function("document", "addEventListener", "localStorage", "location", script)({ createElement: () => frame, getElementById: () => ({ after: () => {} }) }, listen, localStorage, { search: "?seed=1" });
  const send = (data: unknown, source: unknown = child) => onMessage({ source, data });
  return { frame, send };
}
