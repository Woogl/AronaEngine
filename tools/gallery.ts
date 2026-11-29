// 게임 목록 페이지(썸네일·제목·설명 카드, 화면 너비에 맞춘 격자) HTML. 배포 첫 화면(build.ts)과 개발 서버 첫 화면(dev.ts)이 같은 페이지를 쓴다.
// 썸네일은 thumbs/<id>.png 를 가리키고, 그림이 없으면(로컬에서 thumbs 전) 그림 칸만 숨긴다.
// 카드 아래에 그 게임이 쓰는 엔진 기능을 칩으로 보여 준다 (tools/features.ts 가 정의에서 뽑는다).
// 이 브라우저에 플레이 기록이 있는 게임은 카드에 "리플레이 내보내기" 버튼이 뜬다 (engine/browser/browser.ts 가 기록).
// 같은 목록을 AI 가 읽는 llms.txt(https://llmstxt.org 형식: 제목·요약·링크 목록)로도 낸다: 작업 규칙 문서와 게임 링크.
import { readdirSync, readFileSync } from "node:fs";
import { PLAY_LOG_PREFIX } from "../engine/sim/playlog.ts";
import { RECORDS_CONSENT_KEY } from "../engine/browser/records.ts";
import type { GameDef } from "../engine/sim/types.ts";
import { engineFeatures, gameFiles } from "./features.ts";

export const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** 저장소 주소 (llms.txt 와 문서 사이트의 저장소 파일 링크) */
export const REPO = "https://github.com/Woogl/AronaEngine";

/** 배포 사이트의 llms.txt: 이 엔진으로 일하려는 AI 가 먼저 읽을 문서(AGENTS.md·docs/rules/ 주제 문서)와 게임 목록 */
export function llmsTxt(games: GameDef[]): string {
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
    ...games.map((g) => `- [${g.title}](${g.id}.html): ${g.description}`),
    "",
  ].join("\n");
}

/** 리플레이 내보내기: 이 브라우저에서 한 판이 기록돼 있는 게임 카드에 버튼을 띄우고, 누르면 그 기록(PlayLog)을 <id>-replay.json 으로 내려받는다 */
const PLAYS_SCRIPT = `const plays = (id) => localStorage.getItem(${JSON.stringify(PLAY_LOG_PREFIX)} + id);
const showPlays = () => {
  for (const b of document.querySelectorAll("[data-plays]")) {
    let n = 0;
    try {
      n = JSON.parse(plays(b.dataset.plays)).rounds.length;
    } catch {}
    b.hidden = !n;
    b.textContent = "리플레이 내보내기 (" + n + "판)";
    b.onclick = () => {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([plays(b.dataset.plays)], { type: "application/json" }));
      a.download = b.dataset.plays + "-replay.json";
      a.click();
    };
  }
};
addEventListener("pageshow", showPlays);`; // 게임에서 뒤로 가기로 돌아와도 다시 읽는다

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
export function galleryPage(games: GameDef[], records: boolean, head: string): string {
  const items = games
    .map((g) => {
      const chips = engineFeatures(g, gameFiles(g.id))
        .map((f) => `<span>${escapeHtml(f)}</span>`)
        .join("");
      return `<li><a href="${g.id}.html"><img src="thumbs/${g.id}.png" alt="${escapeHtml(g.title)} 플레이 화면" loading="lazy" onerror="this.remove()"><b>${escapeHtml(g.title)}</b></a><p>${escapeHtml(g.description)}</p>${chips ? `<div class="f">${chips}</div>` : ""}<button data-plays="${g.id}" hidden></button></li>`;
    })
    .join("");
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>AronaEngine Games</title>
${head}
<style>body{margin:0;padding:24px 16px;background:#020617;color:#e2e8f0;font:16px/1.5 system-ui,sans-serif}main{max-width:1600px;margin:auto}.lead{margin:-8px 0 16px}#records{margin:24px 0 0;font-size:14px}#records button{margin:0 0 0 4px}
ul{list-style:none;padding:0;margin:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(min(260px,100%),1fr));gap:16px}
li{background:#0f172a;border:1px solid #1e293b;border-radius:12px;padding:12px;position:relative;min-width:0;overflow-wrap:anywhere}li:hover{border-color:#38bdf8}
a{color:#38bdf8;font-size:18px;font-weight:600;text-decoration:none}a b{display:block}li a::after{content:"";position:absolute;inset:0}.d{font-size:inherit;font-weight:400}p{margin:4px 0 0;color:#94a3b8;font-size:14px}
.f{display:flex;flex-wrap:wrap;gap:4px;margin-top:8px}.f span{font-size:12px;line-height:1.6;padding:0 7px;border-radius:10px;background:#172554;color:#bfdbfe}
button{position:relative;z-index:1;margin-top:8px;padding:4px 10px;border:1px solid #334155;border-radius:8px;background:#1e293b;color:#e2e8f0;font:inherit;font-size:12px;cursor:pointer}
img{display:block;width:100%;aspect-ratio:16/10;object-fit:contain;border-radius:8px;margin-bottom:10px;background:#000;image-rendering:pixelated}
@media (max-width:600px){ul{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}li{padding:8px}a{font-size:15px}p{font-size:12px}.f span{font-size:11px;padding:0 5px}}</style></head>
<body><main><h1>AronaEngine Games</h1><p class="lead">카드 아래 칩은 그 게임에서 볼 수 있는 엔진 기능입니다. <a class="d" href="docs/index.html">엔진 문서</a></p><ul>${items}</ul>${records ? RECORDS_HTML : ""}</main>
<script>${PLAYS_SCRIPT}${records ? `\n${RECORDS_SCRIPT}` : ""}</script></body></html>`;
}
