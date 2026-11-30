// 배포 페이지 댓글 (giscus: 댓글을 이 저장소의 GitHub Discussions 에 저장하는 위젯. 서버 없음, 쓰는 사람은 GitHub 로그인).
// 게임 목록은 맨 아래 댓글 칸, 게임 페이지는 캔버스 밖 작은 "댓글" 버튼 → 오른쪽 패널. 게임 화면을 가리지 않게 패널은 누를 때만 열고, giscus 도 그때 처음 불러온다.
// 페이지마다 토론 하나: 게임은 게임 id, 목록은 "gallery" 를 제목으로 찾는다 (주소·제목이 바뀌어도 같은 토론).
/** giscus 설정 (https://giscus.app 이 저장소 이름으로 알려 주는 번호. 저장소 이름·분류를 바꾸면 거기서 다시 받는다). Announcements 분류라 새 토론은 giscus·관리자만 만든다 */
const GISCUS = {
  repo: "Woogl/AronaEngine",
  repoId: "R_kgDOV-15XQ",
  category: "Announcements",
  categoryId: "DIC_kwDOV-15Xc4DMO1r",
};

/** 위젯을 불러오는 script 의 data-* 속성 (값은 이 파일의 상수와 게임 id 라 HTML 이스케이프가 필요 없다) */
const attrs = (term: string, theme = "transparent_dark"): Record<string, string> => ({
  "data-repo": GISCUS.repo,
  "data-repo-id": GISCUS.repoId,
  "data-category": GISCUS.category,
  "data-category-id": GISCUS.categoryId,
  "data-mapping": "specific",
  "data-term": term,
  "data-strict": "1",
  "data-reactions-enabled": "1",
  "data-emit-metadata": "0",
  "data-input-position": "top",
  "data-theme": theme,
  "data-lang": "ko",
  "data-loading": "lazy",
});

/** 게임 목록 페이지 맨 아래 댓글 칸 (목록은 밝은 화면이라 밝은 테마) */
export function galleryComments(): string {
  const a = Object.entries(attrs("gallery", "light")).map(([k, v]) => `${k}="${v}"`).join(" ");
  return `<section id="comments"><h2>댓글</h2><div class="giscus"></div><script src="https://giscus.app/client.js" ${a} crossorigin="anonymous" async></script></section>`;
}

/** 게임 페이지: "댓글" 버튼과 오른쪽 패널. 버튼은 캔버스 밖 빈 띠(아래 가운데 → 오른쪽 위 → 왼쪽 위, 옆 띠 아래쪽은 터치 패드 자리)에 두어 게임 화면·썸네일·터치 패드를 가리지 않는다
 *  (창 비율이 게임과 똑같아 빈 띠가 없을 때만 오른쪽 아래 구석). 패널은 스스로 스크롤하고 (게임 페이지는 터치 스크롤·선택을 막으므로 패널만 다시 연다),
 *  패널 안에서 누른 키는 게임으로 가지 않는다 (게임은 window 에서 키를 듣는다). Esc 로 닫는다 */
export function gameComments(gameId: string): string {
  const css =
    "#arona-comments-open{position:fixed;right:6px;bottom:6px;z-index:15;box-sizing:border-box;height:26px;padding:0 12px;border:1px solid #334155;border-radius:13px;background:#0f172acc;color:#cbd5e1;font:12px/1 system-ui,sans-serif;cursor:pointer;opacity:.7;touch-action:manipulation}" +
    "#arona-comments-open:hover{opacity:1}" +
    "#arona-comments{position:fixed;top:0;right:0;bottom:0;z-index:30;box-sizing:border-box;width:min(440px,100vw);padding:12px 16px;overflow:auto;overscroll-behavior:contain;background:#0f172a;border-left:1px solid #334155;color:#e2e8f0;font:14px/1.5 system-ui,sans-serif;touch-action:pan-y;user-select:text;-webkit-user-select:text}" +
    "#arona-comments[hidden]{display:none}#arona-comments header{display:flex;align-items:center;justify-content:space-between;margin-bottom:8px}" +
    "#arona-comments button{padding:2px 10px;border:1px solid #334155;border-radius:8px;background:#1e293b;color:#e2e8f0;font:inherit;cursor:pointer}";
  const script = `(() => {
  const open = document.getElementById("arona-comments-open"), panel = document.getElementById("arona-comments");
  let loaded = false;
  // 캔버스 밖 빈 띠에 버튼을 둔다 (창 크기가 바뀔 때 다시 잰다. 캔버스가 없으면 기본 자리인 오른쪽 아래)
  const place = () => {
    const c = document.getElementById("arona-canvas")?.getBoundingClientRect();
    const st = open.style, w = open.offsetWidth || 52, h = open.offsetHeight || 26, vw = innerWidth, vh = innerHeight;
    Object.assign(st, { left: "", right: "6px", top: "", bottom: "6px" });
    if (!c) return;
    if (vh - c.bottom >= h + 8) Object.assign(st, { right: "auto", left: Math.round(vw / 2 - w / 2) + "px", bottom: Math.round((vh - c.bottom - h) / 2) + "px" });
    else if (vw - c.right >= w + 8) Object.assign(st, { right: Math.round((vw - c.right - w) / 2) + "px", bottom: "auto", top: "6px" });
    else if (c.left >= w + 8) Object.assign(st, { right: "auto", left: Math.round((c.left - w) / 2) + "px", bottom: "auto", top: "6px" });
  };
  addEventListener("resize", () => requestAnimationFrame(place));
  visualViewport?.addEventListener("resize", () => requestAnimationFrame(place));
  // 게임 번들은 모듈 스크립트라 이 스크립트보다 늦게 돌 수 있다 (WASM 을 올리는 게임은 더 늦다): 캔버스가 생길 때까지 프레임마다 다시 잰다
  const settle = () => (place(), document.getElementById("arona-canvas") || requestAnimationFrame(settle));
  requestAnimationFrame(settle);
  panel.tabIndex = -1;
  panel.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Escape") show(false);
  });
  const show = (on) => {
    panel.hidden = !on;
    open.hidden = on;
    if (!on) return document.getElementById("arona-canvas")?.focus();
    panel.focus();
    if (loaded) return;
    loaded = true;
    const s = document.createElement("script");
    s.src = "https://giscus.app/client.js";
    s.crossOrigin = "anonymous";
    s.async = true;
    for (const [k, v] of Object.entries(${JSON.stringify(attrs(gameId))})) s.setAttribute(k, v);
    panel.append(s);
  };
  open.onclick = () => show(true);
  panel.querySelector("header button").onclick = () => show(false);
})();`;
  return `<style>${css}</style><button id="arona-comments-open" type="button">댓글</button><aside id="arona-comments" hidden><header><b>댓글</b><button type="button">닫기</button></header><div class="giscus"></div></aside><script>${script}</script>`;
}
