// 빌드된 게임 페이지의 자리: 샘플 게임은 dist/<id>.html 이 곧 게임이고, 커뮤니티 게임은 dist/<id>.html 이 격리 틀(sandbox iframe)이며 게임은 dist/play/<id>.html 이다.
// 격리 틀: 남이 올린 게임 코드는 사이트와 다른 출처(opaque origin)에서 돌아 사이트 저장소(다른 게임 세이브·댓글 로그인)·바깥 페이지·팝업에 닿지 못한다.
// 대신 커뮤니티 게임은 저장(save)·키 설정이 그 탭에서만 유지된다 (엔진은 저장소를 못 쓰는 환경을 이미 견딘다). 댓글은 틀 쪽에 붙는다.
import { gameFolder } from "../engine/test/game-dirs.ts";

/** 커뮤니티 게임 본체를 두는 dist 아래 폴더 */
export const PLAY_DIR = "play";
/** 틀의 iframe 권한: 스크립트·포인터 잠금만 (같은 출처·팝업·바깥 페이지 이동·폼 없음) */
export const SANDBOX = "allow-scripts allow-pointer-lock";
/** 틀 안 게임이 쓰는 브라우저 기능 (전체 화면·게임패드·소리 자동 재생·캔버스 포커스) */
export const FRAME_ALLOW = "fullscreen; gamepad; autoplay; focus-without-user-activation; clipboard-write";

/** 엔진이 도는 페이지 (dist 기준): 스모크·썸네일·녹화가 __engine 으로 조작하는 곳. 커뮤니티 게임이면 본체 */
export const enginePage = (id: string, dist = "dist") => (gameFolder(id)?.root === "community" ? `${dist}/${PLAY_DIR}/${id}.html` : `${dist}/${id}.html`);

/** 커뮤니티 게임 본체의 스크립트: 틀 밖에서 바로 열면(사이트 출처) 게임을 돌리지 않고 틀로 보낸다. sandbox iframe 안(출처 "null")에서만 돈다.
 *  file:// 로 연 페이지도 출처가 "null" 이라 스모크·썸네일은 본체를 바로 연다. js 는 esbuild esm 번들 (<script type="module"> 이라 최상위 await 가 if 안에서도 된다. 맨 앞 "use strict" 지시어가 있으면 앞에 남긴다) */
export function guardedScript(id: string, js: string): string {
  const strict = js.startsWith('"use strict";') ? '"use strict";' : "";
  return `${strict}if(self.origin==="null"){${js.slice(strict.length)}}else location.replace(${JSON.stringify(`../${id}.html`)});`;
}

/** 격리 틀의 <body>: 게임을 꽉 채운 iframe (주소의 ?seed= 등을 그대로 넘긴다) + 댓글. 키 입력이 바로 게임으로 가게 iframe 에 포커스를 준다 */
export function frameBody(id: string, comments: string): string {
  const src = JSON.stringify(`${PLAY_DIR}/${id}.html`);
  return `<body><iframe id="arona-frame" title="게임" sandbox="${SANDBOX}" allow="${FRAME_ALLOW}"></iframe><script>(() => {
  const f = document.getElementById("arona-frame");
  f.src = ${src} + location.search;
  f.addEventListener("load", () => f.focus());
})();</script>${comments}</body>`;
}
