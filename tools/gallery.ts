// 게임 목록 페이지(썸네일·제목·설명 카드, 화면 너비에 맞춘 격자) HTML. 배포 첫 화면(build.ts)과 개발 서버 첫 화면(dev.ts)이 같은 페이지를 쓴다.
// 썸네일은 thumbs/<id>.png 를 가리키고, 그림이 없으면(로컬에서 thumbs 전) 그림 칸만 숨긴다.
// 카드 아래에 game.json tags(플레이어용 태그: 장르·시점·그림체 등)를 칩으로 보여 준다.
// 샘플 게임(games/)과 커뮤니티 게임(community/: 다른 사람이 PR 로 올린 게임, 카드에 게시자 author = GitHub 아이디)은 칸을 나눈다. 커뮤니티 칸에는 올리는 법(CONTRIBUTING.md) 링크.
// 같은 목록을 AI 가 읽는 llms.txt(https://llmstxt.org 형식: 제목·요약·링크 목록)로도 낸다: 작업 규칙 문서와 게임 링크, 게임마다 볼 수 있는 엔진 기능(tools/features.ts 가 정의에서 뽑는다).
import { readdirSync, readFileSync } from "node:fs";
import { RECORDS_CONSENT_KEY } from "../engine/browser/records.ts";
import type { GameDef } from "../engine/sim/types.ts";
import type { GameRoot } from "../engine/test/game-dirs.ts";
import { galleryComments } from "./comments.ts";
import { engineFeatures, gameFiles } from "./features.ts";

export const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** 저장소 주소 (llms.txt 와 문서 사이트의 저장소 파일 링크) */
export const REPO = "https://github.com/Woogl/AronaEngine";

/** 목록에 싣는 게임 하나: 정의, 어느 칸(games 샘플·community 커뮤니티)인지, 폴더 */
export interface GalleryGame {
  def: GameDef;
  root: GameRoot;
  dir: string;
}

/** 커뮤니티 게임을 올리는 법 (저장소 문서. 게임 목록은 같은 사이트의 문서 사이트 쪽으로 링크한다) */
export const CONTRIBUTING_URL = `${REPO}/blob/main/CONTRIBUTING.md`;

/** 배포 사이트의 llms.txt: 이 엔진으로 일하려는 AI 가 먼저 읽을 문서(AGENTS.md·docs/rules/ 주제 문서)와 게임 목록 */
export function llmsTxt(games: GalleryGame[]): string {
  const doc = (path: string) => `- [${readFileSync(path, "utf8").split("\n")[0].replace(/^#\s*/, "")}](${REPO}/blob/main/${path})`;
  const rules = readdirSync("docs/rules").filter((f) => f.endsWith(".md")).sort().map((f) => doc(`docs/rules/${f}`));
  return [
    "# AronaEngine",
    "",
    "> AI 가 100% 작성·검증하는 브라우저 2D 게임 엔진. 게임은 game.json(데이터) + systems.ts(규칙), 시뮬레이션은 결정론적이라 봇·리플레이·해시로 검증한다. 사람용 에디터는 없다.",
    "",
    "작업 규칙은 AGENTS.md(핵심 원칙 + 목차)에서 시작해, 하는 일에 맞는 주제 문서만 읽는다. 검증은 전부 npm 스크립트다 (`npm run check`, `npm run -s sim -- <game> --json`).",
    "",
    "## 작업 규칙",
    doc("AGENTS.md"),
    ...rules,
    "",
    "## 게임",
    ...games.filter((g) => g.root === "games").map(llmsItem),
    "",
    "## 커뮤니티 게임",
    `> 다른 사람이 PR 로 올린 게임 (community/<id>/). 올리는 법: ${CONTRIBUTING_URL}`,
    ...games.filter((g) => g.root === "community").map(llmsItem),
    "",
  ].join("\n");
}

const llmsItem = ({ def, dir }: GalleryGame) =>
  `- [${def.title}](${def.id}.html): ${def.description}${def.author ? ` (만든 사람: @${def.author}, https://github.com/${def.author})` : ""}\n  - 엔진 기능: ${engineFeatures(def, gameFiles(dir)).join(", ")}`;

/** 플레이 기록 보내기 켬·끔: 게임 페이지의 안내 띠에서 고른 답(engine/browser/records.ts)을 여기서 보고 바꾼다 */
const RECORDS_HTML = `<p class="lead" id="records">플레이 기록 보내기: <b></b> <button></button><br>켜면 게임을 고치는 데 쓰도록 누른 입력, 게임 저장값(최고 점수·진행·설정), 빌드 번호만 보냅니다. 누구인지 알 수 있는 정보는 저장하지 않아, 이미 보낸 기록은 골라 지울 수 없습니다.</p>`;
const RECORDS_SCRIPT = `const showRecords = () => {
  const p = document.getElementById("records");
  let on = false;
  try {
    on = localStorage.getItem(${JSON.stringify(RECORDS_CONSENT_KEY)}) === "yes";
  } catch {}
  p.querySelector("b").textContent = on ? "켬" : "끔";
  const b = p.querySelector("button");
  b.textContent = on ? "끄기" : "켜기";
  b.onclick = () => {
    try {
      localStorage.setItem(${JSON.stringify(RECORDS_CONSENT_KEY)}, on ? "no" : "yes");
    } catch {}
    showRecords();
  };
};
addEventListener("pageshow", showRecords);`;

/** records: 사람 플레이 기록을 수집하는 빌드면 켬·끔 줄을 보인다. head: <head> 끝에 넣을 추가 태그(og 메타, 개발 서버 자동 새로고침 등). */
export function galleryPage(games: GalleryGame[], records: boolean, head: string): string {
  const card = ({ def: g }: GalleryGame) => {
    const chips = (g.tags ?? []).map((t) => `<span>${escapeHtml(t)}</span>`).join("");
    // 게시자: 커뮤니티 게임 author = 올린 사람의 GitHub 아이디 (tools/community.ts 가 모양을, CI 가 PR 을 연 사람과 같은지 본다)
    const by = g.author ? `<p class="by">만든 사람 <a href="https://github.com/${encodeURIComponent(g.author)}" target="_blank" rel="noopener noreferrer">@${escapeHtml(g.author)}</a></p>` : "";
    return `<li><a href="${g.id}.html"><img src="thumbs/${g.id}.png" alt="${escapeHtml(g.title)} 플레이 화면" loading="lazy" onerror="this.remove()"><b>${escapeHtml(g.title)}</b></a>${by}<p>${escapeHtml(g.description)}</p>${chips ? `<div class="f">${chips}</div>` : ""}</li>`;
  };
  const items = games.filter((g) => g.root === "games").map(card).join("");
  const community = games.filter((g) => g.root === "community").map(card).join("");
  // 로컬 전용 게임(games-local/)은 그 PC 의 빌드·개발 서버에만 있다 (CI·Pages 에는 폴더가 없어 칸도 없다)
  const local = games.filter((g) => g.root === "games-local").map(card).join("");
  const localHtml = local ? `<section id="local"><h2>로컬 전용 게임</h2><p class="lead">이 PC 에만 있는 게임입니다 (games-local/, 저장소·사이트에 올리지 않음).</p><ul>${local}</ul></section>` : "";
  const communityHtml =
    `<section id="community"><h2>커뮤니티 게임</h2><p class="lead">다른 사람이 AronaEngine 으로 만들어 올린 게임입니다. <a class="d" href="docs/contributing.html">내 게임 올리기</a></p>` +
    (community ? `<ul>${community}</ul>` : `<p class="lead">아직 올라온 게임이 없습니다. 첫 게임을 올려 주세요.</p>`) +
    `</section>`;
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>AronaEngine Games</title>
${head}
<style>body{margin:0;padding:24px 16px;background:#020617;color:#e2e8f0;font:16px/1.5 system-ui,sans-serif}main{max-width:1600px;margin:auto}.lead{margin:-8px 0 16px}#records{margin:24px 0 0;font-size:14px}#comments,#community,#local{margin-top:32px}h2{margin:0 0 16px}.by{color:#cbd5e1;font-size:13px}.by a{position:relative;z-index:1;display:inline;color:#93c5fd;font-size:inherit;font-weight:400}.by a::after{content:none}
ul{list-style:none;padding:0;margin:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(min(260px,100%),1fr));gap:16px}
li{background:#0f172a;border:1px solid #1e293b;border-radius:12px;padding:12px;position:relative;min-width:0;overflow-wrap:anywhere}li:hover{border-color:#38bdf8}
a{color:#38bdf8;font-size:18px;font-weight:600;text-decoration:none}a b{display:block}li a::after{content:"";position:absolute;inset:0}.d{font-size:inherit;font-weight:400}p{margin:4px 0 0;color:#94a3b8;font-size:14px}
.f{display:flex;flex-wrap:wrap;gap:4px;margin-top:8px}.f span{font-size:12px;line-height:1.6;padding:0 7px;border-radius:10px;background:#172554;color:#bfdbfe}
#records button{margin:0 0 0 4px;padding:4px 10px;border:1px solid #334155;border-radius:8px;background:#1e293b;color:#e2e8f0;font:inherit;font-size:12px;cursor:pointer}
img{display:block;width:100%;aspect-ratio:16/10;object-fit:contain;border-radius:8px;margin-bottom:10px;background:#000;image-rendering:pixelated}
@media (max-width:600px){ul{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}li{padding:8px}a{font-size:15px}p,.by{font-size:12px}.f span{font-size:11px;padding:0 5px}}</style></head>
<body><main><h1>AronaEngine Games</h1><p class="lead"><a class="d" href="docs/index.html">엔진 문서</a></p><ul>${items}</ul>${communityHtml}${localHtml}${records ? RECORDS_HTML : ""}${galleryComments()}</main>
${records ? `<script>${RECORDS_SCRIPT}</script>` : ""}</body></html>`;
}
