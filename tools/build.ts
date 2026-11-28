// 각 게임을 단일 HTML 파일(dist/<game>.html)로 빌드. 서버 없이 더블클릭으로 플레이 가능.
// 썸네일(dist/thumbs/<id>.png)은 `npm run thumbs` 가 만든다. 목록 카드와 og:image 가 그 경로를 가리킨다.
// SITE_URL(예: https://woogl.github.io/RuonEngine/) 을 주면 og:image·og:url 을 절대 주소로 쓴다 (링크 미리보기는 절대 주소가 필요).
import { build } from "esbuild";
import { mkdirSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import type { GameDef } from "../src/engine/types.ts";

mkdirSync("dist", { recursive: true });
const games = process.argv[2] ? [process.argv[2]] : readdirSync("games").filter((g) => existsSync(`games/${g}/main.ts`));
const site = process.env.SITE_URL ? process.env.SITE_URL.replace(/\/?$/, "/") : "";
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const meta = (title: string, description: string, image: string, url: string) =>
  `<meta name="description" content="${esc(description)}"><meta property="og:type" content="website"><meta property="og:title" content="${esc(title)}">` +
  `<meta property="og:description" content="${esc(description)}"><meta property="og:image" content="${site}${image}">${site ? `<meta property="og:url" content="${site}${url}">` : ""}` +
  `<meta name="twitter:card" content="summary_large_image">`;

const built: GameDef[] = [];
for (const g of games) {
  const out = await build({ entryPoints: [`games/${g}/main.ts`], bundle: true, minify: true, format: "iife", write: false, target: "es2022" });
  const js = out.outputFiles[0].text.replace(/<\/script/g, "<\\/script");
  const def = (await import(`../games/${g}/index.ts`)).def as GameDef;
  const html = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,user-scalable=no"><title>${esc(def.title)}</title>
${meta(def.title, def.description, `thumbs/${g}.png`, `${g}.html`)}
<style>html,body{margin:0;height:100%;background:#020617;display:flex;align-items:center;justify-content:center}</style></head>
<body><script>${js}</script></body></html>`;
  writeFileSync(`dist/${g}.html`, html);
  built.push(def);
  console.log(`dist/${g}.html (${(html.length / 1024).toFixed(1)} KB)`);
}

// 게임 목록 페이지 (GitHub Pages 첫 화면). 썸네일이 아직 없으면(로컬에서 thumbs 전) 그림 칸만 숨긴다
if (!process.argv[2]) {
  const items = built
    .map(
      (g) =>
        `<li><a href="${g.id}.html"><img src="thumbs/${g.id}.png" alt="${esc(g.title)} 플레이 화면" loading="lazy" onerror="this.remove()"><b>${esc(g.title)}</b></a><p>${esc(g.description)}</p></li>`,
    )
    .join("");
  const first = built[0]?.id;
  writeFileSync(
    "dist/index.html",
    `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>RuonEngine Games</title>
${first ? meta("RuonEngine Games", "RuonEngine 으로 만든 브라우저 게임 모음", `thumbs/${first}.png`, "") : ""}
<style>body{margin:0;padding:24px 16px;background:#020617;color:#e2e8f0;font:16px/1.5 system-ui,sans-serif}main{max-width:640px;margin:auto}
ul{list-style:none;padding:0}li{background:#0f172a;border:1px solid #1e293b;border-radius:12px;padding:16px;margin:12px 0}
a{color:#38bdf8;font-size:20px;font-weight:600;text-decoration:none}a b{display:block}p{margin:4px 0 0;color:#94a3b8}
img{display:block;width:100%;aspect-ratio:16/10;object-fit:contain;border-radius:8px;margin-bottom:12px;background:#000;image-rendering:pixelated}</style></head>
<body><main><h1>RuonEngine Games</h1><ul>${items}</ul></main></body></html>`,
  );
  console.log("dist/index.html");
}
