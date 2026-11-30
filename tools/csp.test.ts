// tools/csp.ts: 게임 페이지 보안 정책이 빌드가 넣은 스크립트만 허용하고 eval·바깥 네트워크를 막는다.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { gamePageCsp, inlineScripts } from "./csp.ts";

test("인라인 스크립트마다 해시가 들어가고 src 스크립트는 빼고 본다", () => {
  const body = `<body><script>a()</script><script src="https://giscus.app/client.js"></script><script>b("<\\/script")</script></body>`;
  assert.deepEqual(inlineScripts(body), ["a()", `b("<\\/script")`]);
  const csp = gamePageCsp(body, "");
  for (const s of inlineScripts(body)) assert.ok(csp.includes(`'sha256-${createHash("sha256").update(s).digest("base64")}'`), s);
});

test("eval·인라인 끼워 넣기·바깥 주소 연결을 허용하지 않고, 기록 서버는 있을 때만 연다", () => {
  const csp = gamePageCsp("<body><script>x</script></body>", "");
  assert.doesNotMatch(csp, /unsafe-eval/);
  assert.doesNotMatch(/script-src [^;]*/.exec(csp)?.[0] ?? "", /unsafe-inline/);
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /connect-src data: blob:(;|$)/);
  assert.doesNotMatch(csp, /giscus/);
  assert.match(gamePageCsp("<body></body>", "https://records.example.workers.dev/api"), /connect-src [^;]*https:\/\/records\.example\.workers\.dev(;|$)/);
});

test("모듈 스크립트도 해시로 고정하고, WASM 을 쓰는 번들만 WASM 컴파일을 허용한다 (eval 은 그대로 막는다)", () => {
  const plain = `<body><script type="module">run()</script></body>`;
  assert.deepEqual(inlineScripts(plain), ["run()"]);
  assert.ok(gamePageCsp(plain, "").includes(`'sha256-${createHash("sha256").update("run()").digest("base64")}'`));
  assert.doesNotMatch(gamePageCsp(plain, ""), /unsafe-eval/);
  const script = /script-src [^;]*/.exec(gamePageCsp(`<body><script type="module">await WebAssembly.instantiate(b)</script></body>`, ""))?.[0] ?? "";
  assert.match(script, /'wasm-unsafe-eval'/);
  assert.doesNotMatch(script, /(^| )'unsafe-eval'|unsafe-inline/);
});
