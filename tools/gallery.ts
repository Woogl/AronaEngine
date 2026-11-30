// 게임 목록 페이지(썸네일·제목·설명 카드, 화면 너비에 맞춘 격자) HTML. 배포 첫 화면(build.ts)과 개발 서버 첫 화면(dev.ts)이 같은 페이지를 쓴다.
// 썸네일은 thumbs/<id>.png 를 가리키고, 그림이 없으면(로컬에서 thumbs 전) 그림 칸만 숨긴다.
// 제목은 한 줄, 설명은 세 줄에서 말줄임 (길이 자체는 validate.ts 가 40자·120자로 묶는다).
// 카드 아래에 game.json tags(플레이어용 태그: 장르·시점·그림체 등)를 칩으로 보여 준다.
// 샘플 게임(games/)과 커뮤니티 게임(community/: 다른 사람이 PR 로 올린 게임, 카드에 게시자 author = GitHub 아이디)은 칸을 나눈다. 커뮤니티 칸에는 올리는 법(CONTRIBUTING.md) 링크.
// 목록 위 찾기 줄: 검색(제목·만든 사람·설명·태그), 샘플·커뮤니티 고르기, 태그 칩(여럿 고르면 모두 가진 게임만). 카드의 data-* 를 브라우저에서 거르고, 고른 조건은 주소 ?q=&kind=&tag= 에 남는다 (서버 없음, 스크립트가 없으면 찾기 줄 없이 전부 보인다).
// 같은 목록을 AI 가 읽는 llms.txt(https://llmstxt.org 형식: 제목·요약·링크 목록)로도 낸다: 작업 규칙 문서와 게임 링크, 게임마다 볼 수 있는 엔진 기능(tools/features.ts 가 정의에서 뽑는다).
import { readdirSync, readFileSync } from "node:fs";
import { RECORDS_CONSENT_KEY } from "../engine/browser/records.ts";
import { GAME_TAGS } from "../engine/sim/game-tags.ts";
import type { GameDef } from "../engine/sim/types.ts";
import type { GameRoot } from "../engine/test/game-dirs.ts";
import { galleryComments } from "./comments.ts";
import { engineFeatures, gameFiles } from "./features.ts";

export const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** 사이트 이름 (게임 목록 제목·탭 제목·공유 미리보기) */
export const SITE_TITLE = "Arona Engine Games";

/** 저장소 주소 (llms.txt·게임 목록의 저장소 문서 링크) */
export const REPO = "https://github.com/Woogl/AronaEngine";

/** 목록에 싣는 게임 하나: 정의, 어느 칸(games 샘플·community 커뮤니티)인지, 폴더 */
export interface GalleryGame {
  def: GameDef;
  root: GameRoot;
  dir: string;
}

/** 커뮤니티 게임을 올리는 법 (저장소 문서. 게임 목록이 GitHub 의 이 문서로 링크한다) */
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

/** 찾기 줄: 조건(검색어·종류·태그)을 주소에서 읽어 카드·칸을 숨기고, 바꿀 때마다 주소를 고친다 (뒤로 가기 기록은 쌓지 않는다) */
const FIND_SCRIPT = `(() => {
  const form = document.getElementById("find");
  const q = document.getElementById("q");
  const cards = [...document.querySelectorAll("main li[data-k]")];
  const kindButtons = [...document.querySelectorAll("#kind button")];
  const tagButtons = [...document.querySelectorAll("#tags button")];
  const params = new URLSearchParams(location.search);
  let kind = ["games", "community"].includes(params.get("kind")) ? params.get("kind") : "";
  const tags = new Set(params.getAll("tag").filter((t) => tagButtons.some((b) => b.dataset.t === t)));
  q.value = params.get("q") ?? "";
  const apply = () => {
    const words = q.value.toLowerCase().replace(/@/g, " ").split(/\\s+/).filter(Boolean);
    const filtering = words.length > 0 || tags.size > 0 || kind !== "";
    let shown = 0;
    for (const li of cards) {
      const t = li.dataset.t ? li.dataset.t.split("|") : [];
      const ok = (kind === "" || li.dataset.k === kind) && words.every((w) => li.dataset.s.includes(w)) && [...tags].every((x) => t.includes(x));
      li.hidden = !ok;
      if (ok) shown++;
    }
    // 걸러 낸 게 없는 칸은 숨긴다 (거르지 않을 때는 빈 커뮤니티 칸의 안내도 그대로 보인다)
    for (const sec of document.querySelectorAll("#games, #community, #local")) {
      const has = [...sec.querySelectorAll("li[data-k]")].some((li) => !li.hidden);
      sec.hidden = filtering && !has;
    }
    for (const b of kindButtons) b.setAttribute("aria-pressed", String(b.dataset.k === kind));
    for (const b of tagButtons) b.setAttribute("aria-pressed", String(tags.has(b.dataset.t)));
    document.getElementById("count").textContent = filtering ? shown + "개 게임" : "게임 " + cards.length + "개";
    document.getElementById("none").hidden = shown > 0;
    // 찾기 줄 몫(q·kind·tag)만 바꾸고 다른 값(댓글 로그인의 giscus 등)과 #조각은 그대로 둔다
    const p = new URLSearchParams(location.search);
    for (const k of ["q", "kind", "tag"]) p.delete(k);
    if (q.value.trim()) p.set("q", q.value.trim());
    if (kind) p.set("kind", kind);
    for (const t of tags) p.append("tag", t);
    const s = p.toString();
    history.replaceState(null, "", (s ? "?" + s : location.pathname) + location.hash);
  };
  q.addEventListener("input", apply);
  form.addEventListener("submit", (e) => e.preventDefault());
  for (const b of kindButtons) b.onclick = () => { kind = b.dataset.k; apply(); };
  for (const b of tagButtons) b.onclick = () => { tags.has(b.dataset.t) ? tags.delete(b.dataset.t) : tags.add(b.dataset.t); apply(); };
  document.getElementById("reset").onclick = () => { q.value = ""; kind = ""; tags.clear(); apply(); };
  form.hidden = false;
  apply();
})();`;

/** records: 사람 플레이 기록을 수집하는 빌드면 켬·끔 줄을 보인다. head: <head> 끝에 넣을 추가 태그(og 메타, 개발 서버 자동 새로고침 등). */
export function galleryPage(games: GalleryGame[], records: boolean, head: string): string {
  const card = ({ def: g, root }: GalleryGame) => {
    const chips = (g.tags ?? []).map((t) => `<span>${escapeHtml(t)}</span>`).join("");
    // 게시자: 커뮤니티 게임 author = 올린 사람의 GitHub 아이디 (tools/community.ts 가 모양을, CI 가 PR 을 연 사람과 같은지 본다)
    const by = g.author ? `<p class="by">만든 사람 <a href="https://github.com/${encodeURIComponent(g.author)}" target="_blank" rel="noopener noreferrer">@${escapeHtml(g.author)}</a></p>` : "";
    // 오늘의 도전 (game.json daily): 그날의 시드로 하는 판 (커뮤니티 게임 틀도 주소의 ?daily 를 게임에 넘긴다)
    const daily = g.daily ? `<a class="day" href="${g.id}.html?daily">오늘의 도전</a>` : "";
    // 찾기 줄이 거르는 값: s 검색할 글(소문자), t 태그(| 로 잇는다. 태그 어휘에 | 는 없다)
    const s = [g.title, g.author ?? "", g.description, ...(g.tags ?? [])].join(" ").toLowerCase();
    return `<li data-k="${root}" data-s="${escapeHtml(s)}" data-t="${escapeHtml((g.tags ?? []).join("|"))}"><a href="${g.id}.html"><img src="thumbs/${g.id}.png" alt="${escapeHtml(g.title)} 플레이 화면" loading="lazy" onerror="this.remove()"><b>${escapeHtml(g.title)}</b></a>${by}<p>${escapeHtml(g.description)}</p>${daily}${chips ? `<div class="f">${chips}</div>` : ""}</li>`;
  };
  const items = games.filter((g) => g.root === "games").map(card).join("");
  // 태그 칩은 목록에 있는 게임이 쓰는 태그만, 공용 어휘 순서(장르 → 시점 → 그림체 …)로
  const used = new Set(games.flatMap((g) => g.def.tags ?? []));
  const tagChips = GAME_TAGS.filter((t) => used.has(t)).map((t) => `<button type="button" data-t="${escapeHtml(t)}" aria-pressed="false">${escapeHtml(t)}</button>`).join("");
  const kinds = [["", "전체"], ["games", "샘플"], ["community", "커뮤니티"]].map(([k, label]) => `<button type="button" data-k="${k}" aria-pressed="${k === ""}">${label}</button>`).join("");
  const findHtml =
    `<form id="find" role="search" hidden><input type="search" id="q" placeholder="검색" aria-label="게임 검색" autocomplete="off">` +
    `<div class="g" id="kind" role="group" aria-label="게임 종류">${kinds}</div>` +
    (tagChips ? `<div class="g" id="tags" role="group" aria-label="태그">${tagChips}</div>` : "") +
    `<p id="count" aria-live="polite"></p></form><p class="lead" id="none" hidden>조건에 맞는 게임이 없습니다. <button type="button" id="reset">조건 지우기</button></p>`;
  const community = games.filter((g) => g.root === "community").map(card).join("");
  // 로컬 전용 게임(games-local/)은 그 PC 의 빌드·개발 서버에만 있다 (CI·Pages 에는 폴더가 없어 칸도 없다)
  const local = games.filter((g) => g.root === "games-local").map(card).join("");
  const localHtml = local ? `<section id="local"><h2>로컬 전용 게임</h2><p class="lead">이 PC 에만 있는 게임입니다 (games-local/, 저장소·사이트에 올리지 않음).</p><ul>${local}</ul></section>` : "";
  const communityHtml =
    `<section id="community"><h2>커뮤니티 게임</h2><p class="lead">다른 사람이 Arona Engine 으로 만들어 올린 게임입니다. <a class="d" href="${CONTRIBUTING_URL}">내 게임 올리기</a></p>` +
    (community ? `<ul>${community}</ul>` : `<p class="lead">아직 올라온 게임이 없습니다. 첫 게임을 올려 주세요.</p>`) +
    `</section>`;
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="theme-color" content="#0ea5e9"><title>${SITE_TITLE}</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Nunito:wght@900&display=swap&text=${encodeURIComponent(SITE_TITLE)}">
${head}
<style>:root{--ink:#0b2545;--muted:#3f5872;--sky:#0ea5e9;--deep:#0369a1;--line:#bae6fd;--card:rgba(255,255,255,.78);--pink:#f9a8d4}
body{margin:0;color:var(--ink);font:16px/1.5 system-ui,sans-serif;background:linear-gradient(180deg,#e0f7ff 0,#f5fcff 420px,#fff 900px) #fff;min-height:100vh}
body::before{content:"";position:fixed;inset:0;z-index:-1;pointer-events:none;background:linear-gradient(115deg,transparent 0 58%,rgba(56,189,248,.10) 58% 72%,transparent 72%),linear-gradient(115deg,transparent 0 76%,rgba(34,211,238,.10) 76% 84%,transparent 84%),linear-gradient(115deg,rgba(125,211,252,.12) 0 14%,transparent 14%)}
header{position:relative;overflow:hidden;padding:40px 16px 56px;background:linear-gradient(120deg,#0284c7 0%,#0ea5e9 45%,#22d3ee 100%);clip-path:polygon(0 0,100% 0,100% 82%,0 100%)}
header::before{content:"";position:absolute;inset:0;background:linear-gradient(115deg,transparent 0 52%,rgba(255,255,255,.16) 52% 66%,transparent 66%),linear-gradient(115deg,transparent 0 72%,rgba(255,255,255,.10) 72% 80%,transparent 80%)}
header div{position:relative;max-width:1600px;margin:auto;padding:18px 22px;border:1px solid rgba(255,255,255,.7);box-sizing:border-box}
header div::after{content:"";position:absolute;right:-1px;top:14px;width:3px;height:44px;background:repeating-linear-gradient(#fff 0 2px,transparent 2px 5px)}
h1{margin:0;color:#fff;font:900 clamp(30px,6vw,56px)/1.05 Nunito,system-ui,sans-serif;letter-spacing:.01em;text-shadow:0 2px 12px rgba(3,105,161,.35)}
header p{margin:8px 0 0;color:#f0f9ff;font-size:15px}
main{max-width:1600px;margin:-8px auto 0;padding:0 16px 40px}.lead{margin:-8px 0 16px}#records{margin:28px 0 0;font-size:14px}#comments,#community,#local{margin-top:40px}
h2{margin:0 0 16px;font-size:22px;font-weight:800;padding-left:12px;border-left:5px solid var(--sky);position:relative}h2::after{content:"";position:absolute;left:-5px;bottom:0;width:5px;height:35%;background:var(--pink)}
ul{list-style:none;padding:0;margin:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(min(260px,100%),1fr));gap:18px}
.day{position:relative;z-index:1;display:inline-block;font-size:14px;margin:0 0 8px;padding:4px 12px;border-radius:999px;background:#ffd166;color:#0b2545;font-weight:700;text-decoration:none}.day:hover{background:#fbbf24}.day::after{content:none}
li{background:var(--card);-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px);border:1px solid var(--line);border-radius:16px;padding:12px;position:relative;min-width:0;overflow-wrap:anywhere;box-shadow:0 6px 18px rgba(14,165,233,.10);transition:transform .15s,box-shadow .15s,border-color .15s}
li:hover{border-color:var(--sky);transform:translateY(-3px);box-shadow:0 12px 26px rgba(14,165,233,.22)}
a{color:var(--deep);font-size:18px;font-weight:800;text-decoration:none}a b{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}li>p:not(.by){display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}li a::after{content:"";position:absolute;inset:0}.d{font-size:inherit;font-weight:600;text-decoration:underline}p{margin:4px 0 0;color:var(--muted);font-size:14px}.by{color:#9d174d;font-size:13px;font-weight:600}.by a{position:relative;z-index:1;display:inline;color:inherit;font-size:inherit;font-weight:700;text-decoration:underline}.by a::after{content:none}
.f{display:flex;flex-wrap:wrap;gap:4px;margin-top:8px}.f span{font-size:12px;line-height:1.6;padding:0 8px;border-radius:10px;background:#e0f2fe;color:#075985}
#find{display:flex;flex-direction:column;gap:10px;margin:0 0 24px;padding:14px;border:1px solid var(--line);border-radius:16px;background:var(--card);-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px);box-shadow:0 6px 18px rgba(14,165,233,.10)}#find[hidden],#none[hidden],section[hidden],li[hidden]{display:none}
#q{box-sizing:border-box;width:100%;max-width:520px;padding:10px 16px;border:1px solid #7dd3fc;border-radius:999px;background:#fff;color:var(--ink);font:inherit}#q::placeholder{color:#64809b}#q:focus{outline:2px solid var(--sky);outline-offset:1px}
.g{display:flex;flex-wrap:wrap;gap:6px}.g button,#reset,#records button{padding:4px 12px;border:1px solid #7dd3fc;border-radius:999px;background:#fff;color:#075985;font:inherit;font-size:13px;cursor:pointer}.g button:hover,#reset:hover,#records button:hover{border-color:var(--sky);background:#f0f9ff}
.g button[aria-pressed="true"]{background:var(--deep);border-color:var(--deep);color:#fff}#kind button{font-weight:700}#count{margin:0;font-size:13px}
img{display:block;width:100%;aspect-ratio:16/10;object-fit:contain;border-radius:10px;margin-bottom:10px;background:#0c1a2e;image-rendering:pixelated}
@media (max-width:600px){header{padding:28px 12px 44px}header div{padding:14px 16px}#find{padding:10px}#tags{flex-wrap:nowrap;overflow-x:auto;padding-bottom:4px;scrollbar-width:thin}#tags button{flex:none}ul{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}li{padding:8px;border-radius:12px}a{font-size:15px}p,.by{font-size:12px}.f span{font-size:11px;padding:0 5px}}
@media (prefers-reduced-motion:reduce){li{transition:none}li:hover{transform:none}}</style></head>
<body><header><div><h1>${SITE_TITLE}</h1><p>설치 없이 브라우저에서 바로 즐기는 게임 모음</p></div></header><main>${findHtml}<section id="games"><ul>${items}</ul></section>${communityHtml}${localHtml}${records ? RECORDS_HTML : ""}${galleryComments()}</main>
<script>${FIND_SCRIPT}</script>${records ? `<script>${RECORDS_SCRIPT}</script>` : ""}</body></html>`;
}
