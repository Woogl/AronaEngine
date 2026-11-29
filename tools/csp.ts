// 게임 페이지의 콘텐츠 보안 정책(CSP, <meta http-equiv>): 게임 코드가 엔진이 쓰는 것 밖으로 나가지 못하게 브라우저가 막는다.
//   - 스크립트는 빌드가 넣은 인라인 스크립트(해시로 고정)와 댓글 위젯(giscus)만. eval·new Function·나중에 끼워 넣은 스크립트는 실행되지 않는다 (번들이 WASM 을 쓰면 WASM 컴파일만 허용: wasm-unsafe-eval)
//   - 네트워크는 엔진이 쓰는 data:·blob: 와 댓글 위젯, 플레이 기록 수집 서버(있을 때)만. 다른 주소로 fetch·WebSocket·이미지 요청을 못 보낸다
// 같은 사이트(GitHub Pages 한 출처)에서 커뮤니티 게임(community/<id>)도 돌기 때문에 모든 게임 페이지에 같은 정책을 건다. GitHub Pages 는 응답 헤더를 못 바꾸므로 meta 로 넣는다.
import { createHash } from "node:crypto";

/** 댓글 위젯 출처 (tools/comments.ts 가 불러오는 giscus) */
const GISCUS_ORIGIN = "https://giscus.app";

/** html 안 인라인 <script>…</script> 본문들 (게임 번들은 <script type="module">, src 가 있는 script 는 빼고). 빌드가 만든 페이지라 본문 속 </script 는 이미 <\/script 로 바뀌어 있다 */
export function inlineScripts(html: string): string[] {
  return [...html.matchAll(/<script(?: type="module")?>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
}

/** 게임 페이지 CSP 값. html 은 <body> 까지 다 만든 페이지 본문(인라인 스크립트 해시를 뽑는다), recordsUrl 은 플레이 기록 수집 서버 주소 (없으면 "").
 *  frameSelf: 같은 사이트의 페이지를 iframe 으로 연다 (커뮤니티 게임 격리 틀, tools/game-page.ts) */
export function gamePageCsp(html: string, recordsUrl: string, frameSelf = false): string {
  // WASM 을 쓰는 번들(기능 모듈 rigid 의 물리 엔진)만 WASM 컴파일을 허용한다. JS 의 eval·new Function 은 그대로 막힌다
  const scripts = inlineScripts(html);
  const wasm = scripts.some((js) => js.includes("WebAssembly"));
  const hashes = scripts.map((s) => `'sha256-${createHash("sha256").update(s, "utf8").digest("base64")}'`);
  const connect = ["data:", "blob:", GISCUS_ORIGIN, ...(recordsUrl ? [new URL(recordsUrl).origin] : [])];
  return [
    "default-src 'none'",
    `script-src ${[...hashes, ...(wasm ? ["'wasm-unsafe-eval'"] : []), GISCUS_ORIGIN].join(" ")}`,
    `style-src 'unsafe-inline' ${GISCUS_ORIGIN}`, // 댓글 위젯이 default.css 를 붙인다
    "img-src data: blob:",
    "font-src data:",
    "media-src data: blob:",
    `connect-src ${connect.join(" ")}`,
    `frame-src ${frameSelf ? "'self' " : ""}${GISCUS_ORIGIN}`,
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");
}

/** <head> 맨 앞에 넣을 meta 태그 (다른 무엇보다 먼저 와야 그 뒤 스크립트에 걸린다) */
export const cspMeta = (csp: string) => `<meta http-equiv="Content-Security-Policy" content="${csp}">`;
