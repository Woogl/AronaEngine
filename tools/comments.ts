// 배포 페이지 댓글 (giscus: 댓글을 이 저장소의 GitHub Discussions 에 저장하는 위젯. 서버 없음, 쓰는 사람은 GitHub 로그인).
// 댓글은 게임 목록 맨 아래 칸에만 둔다 (게임 화면에는 버튼을 두지 않는다). 토론은 "gallery" 를 제목으로 찾는다 (주소·제목이 바뀌어도 같은 토론).
/** giscus 설정 (https://giscus.app 이 저장소 이름으로 알려 주는 번호. 저장소 이름·분류를 바꾸면 거기서 다시 받는다). Announcements 분류라 새 토론은 giscus·관리자만 만든다 */
const GISCUS = {
  repo: "Woogl/AronaEngine",
  repoId: "R_kgDOV-15XQ",
  category: "Announcements",
  categoryId: "DIC_kwDOV-15Xc4DMO1r",
};

/** 위젯을 불러오는 script 의 data-* 속성 (값은 이 파일의 상수라 HTML 이스케이프가 필요 없다) */
const attrs = (term: string, theme: string): Record<string, string> => ({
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
