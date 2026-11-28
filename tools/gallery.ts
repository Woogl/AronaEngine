// 게임 목록 페이지(썸네일·제목·설명 카드, 화면 너비에 맞춘 격자) HTML. 배포 첫 화면(build.ts)과 개발 서버 첫 화면(dev.ts)이 같은 페이지를 쓴다.
// 썸네일은 thumbs/<id>.png 를 가리키고, 그림이 없으면(로컬에서 thumbs 전) 그림 칸만 숨긴다.
// 카드 아래에 그 게임이 쓰는 엔진 기능을 칩으로 보여 준다 (tools/features.ts 가 정의에서 뽑는다).
import type { GameDef } from "../engine/sim/types.ts";
import { engineFeatures, gameFiles } from "./features.ts";

export const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** head: <head> 끝에 넣을 추가 태그(og 메타, 개발 서버 자동 새로고침 등). */
export function galleryPage(games: GameDef[], head: string): string {
  const items = games
    .map((g) => {
      const chips = engineFeatures(g, gameFiles(g.id))
        .map((f) => `<span>${escapeHtml(f)}</span>`)
        .join("");
      return `<li><a href="${g.id}.html"><img src="thumbs/${g.id}.png" alt="${escapeHtml(g.title)} 플레이 화면" loading="lazy" onerror="this.remove()"><b>${escapeHtml(g.title)}</b></a><p>${escapeHtml(g.description)}</p>${chips ? `<div class="f" title="이 게임에서 볼 수 있는 엔진 기능">${chips}</div>` : ""}</li>`;
    })
    .join("");
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>AronaEngine Games</title>
${head}
<style>body{margin:0;padding:24px 16px;background:#020617;color:#e2e8f0;font:16px/1.5 system-ui,sans-serif}main{max-width:1600px;margin:auto}.lead{margin:-8px 0 16px}
ul{list-style:none;padding:0;margin:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(min(260px,100%),1fr));gap:16px}
li{background:#0f172a;border:1px solid #1e293b;border-radius:12px;padding:12px;position:relative;min-width:0;overflow-wrap:anywhere}li:hover{border-color:#38bdf8}
a{color:#38bdf8;font-size:18px;font-weight:600;text-decoration:none}a b{display:block}a::after{content:"";position:absolute;inset:0}p{margin:4px 0 0;color:#94a3b8;font-size:14px}
.f{display:flex;flex-wrap:wrap;gap:4px;margin-top:8px}.f span{font-size:12px;line-height:1.6;padding:0 7px;border-radius:10px;background:#172554;color:#bfdbfe}
img{display:block;width:100%;aspect-ratio:16/10;object-fit:contain;border-radius:8px;margin-bottom:10px;background:#000;image-rendering:pixelated}
@media (max-width:600px){ul{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}li{padding:8px}a{font-size:15px}p{font-size:12px}.f span{font-size:11px;padding:0 5px}}</style></head>
<body><main><h1>AronaEngine Games</h1><p class="lead">카드 아래 칩은 그 게임에서 볼 수 있는 엔진 기능입니다.</p><ul>${items}</ul></main></body></html>`;
}
