// 빌드된 게임 페이지의 자리: 샘플 게임은 dist/<id>.html 이 곧 게임이고, 커뮤니티 게임은 dist/<id>.html 이 격리 틀(sandbox iframe)이며 게임은 dist/play/<id>.html 이다.
// 격리 틀: 남이 올린 게임 코드는 사이트와 다른 출처(opaque origin)에서 돌아 사이트 저장소(다른 게임 세이브·댓글 로그인)·바깥 페이지·팝업에 닿지 못한다.
// 저장(최고 점수·진행 슬롯·키 설정·플레이 기록)은 틀이 대신 사이트 저장소에 둔다: 그 게임 id 칸(gameStoreKeys)만, 칸 전체 MAX_FRAME_STORE_CHARS 까지 (engine/browser/store.ts).
// 틀 위 띠에 게시자(game.json author = 올린 사람의 GitHub 아이디)를 보인다. 댓글은 틀 쪽에 붙는다.
import { FRAME_STORE_MESSAGE, gameStoreKeys, MAX_COMMUNITY_STORE_CHARS, MAX_FRAME_STORE_CHARS } from "../engine/browser/store.ts";
import { gameFolder } from "../engine/test/game-dirs.ts";
import { escapeHtml } from "./gallery.ts";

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

/** 틀 위 띠의 높이 (px). 게임은 그 아래 iframe 을 꽉 채운다 */
export const BAR_PX = 28;

/** 격리 틀의 <body>: 위 띠(제목·게시자) + 게임을 꽉 채운 iframe (주소의 ?seed= 등을 그대로 넘긴다) + 댓글. 키 입력이 바로 게임으로 가게 iframe 에 포커스를 준다.
 *  저장 연결: iframe 이름에 그 게임 칸의 저장 값을 JSON 으로 실어 보내고(게임이 시작할 때 window.name 으로 읽는다), 게임이 보낸 바꾼 값은
 *  보낸 쪽이 이 iframe 이고 키가 그 게임 칸이며 칸 전체와 커뮤니티 게임(community: 모든 커뮤니티 게임 id) 칸 합이 상한 안일 때만 사이트 localStorage 에 쓴다
 *  (커뮤니티 게임 여럿이 사이트 저장소를 채워 샘플 게임 저장이 막히지 않게) */
export function frameBody(id: string, title: string, author: string, comments: string, community: string[] = [id]): string {
  const src = JSON.stringify(`${PLAY_DIR}/${id}.html`);
  const { prefix, exact } = gameStoreKeys(id);
  const by = `<a href="https://github.com/${encodeURIComponent(author)}" target="_blank" rel="noopener noreferrer">@${escapeHtml(author)}</a>`;
  return `<body><header id="arona-bar"><b>${escapeHtml(title)}</b><span>만든 사람 ${by}</span></header><script>(() => {
  // iframe 은 이름을 정한 뒤 만든다 (이미 있는 iframe 의 이름을 바꾸면 안쪽 창의 window.name 은 그대로다)
  const f = document.createElement("iframe");
  f.id = "arona-frame";
  f.title = "게임";
  f.setAttribute("sandbox", ${JSON.stringify(SANDBOX)});
  f.setAttribute("allow", ${JSON.stringify(FRAME_ALLOW)});
  const me = ${JSON.stringify({ prefix, exact })}, all = ${JSON.stringify(community.map(gameStoreKeys))}, max = ${MAX_FRAME_STORE_CHARS}, maxAll = ${MAX_COMMUNITY_STORE_CHARS};
  const of = (g, k) => typeof k === "string" && (k === g.prefix || k.startsWith(g.prefix + ":") || g.exact.includes(k));
  const own = (k) => of(me, k);
  const read = (test) => {
    const o = {};
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (test(k)) o[k] = localStorage.getItem(k);
      }
    } catch {}
    return o;
  };
  const size = (o) => Object.entries(o).reduce((n, [k, v]) => n + k.length + v.length, 0);
  addEventListener("message", (e) => {
    const d = e.data;
    if (e.source !== f.contentWindow || typeof d !== "object" || d === null || d.type !== ${JSON.stringify(FRAME_STORE_MESSAGE)} || !own(d.key) || (d.value !== null && typeof d.value !== "string")) return;
    const next = read((k) => own(k) || all.some((g) => of(g, k)));
    if (d.value === null) delete next[d.key];
    else next[d.key] = d.value;
    if (size(Object.fromEntries(Object.entries(next).filter(([k]) => own(k)))) > max || size(next) > maxAll) return;
    try {
      if (d.value === null) localStorage.removeItem(d.key);
      else localStorage.setItem(d.key, d.value);
    } catch {}
  });
  f.name = JSON.stringify(read(own));
  f.src = ${src} + location.search;
  f.addEventListener("load", () => f.focus());
  document.getElementById("arona-bar").after(f);
})();</script>${comments}</body>`;
}

/** 격리 틀 페이지의 추가 스타일: 위 띠 + 그 아래를 꽉 채운 iframe */
export const FRAME_STYLE =
  `body{flex-direction:column;width:100%}#arona-bar{align-self:stretch;box-sizing:border-box;height:${BAR_PX}px;flex:none;display:flex;gap:12px;align-items:center;padding:0 12px;color:#cbd5e1;font:13px/1 system-ui,sans-serif;white-space:nowrap;overflow:hidden}` +
  "#arona-bar b{color:#e2e8f0;overflow:hidden;text-overflow:ellipsis}#arona-bar a{color:#93c5fd}#arona-frame{align-self:stretch;border:0;width:100%;flex:1;min-height:0;display:block}";
