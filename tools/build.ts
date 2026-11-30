// 각 게임(샘플 games/<id> 와 커뮤니티 community/<id>)을 단일 HTML 파일(dist/<game>.html)로 빌드. 서버 없이 더블클릭으로 플레이 가능.
// 커뮤니티 게임은 격리 틀(tools/game-page.ts) 안에서 돈다. 게임 페이지마다 콘텐츠 보안 정책(tools/csp.ts)을 걸어 게임 코드가 엔진 밖의 네트워크·스크립트를 쓰지 못하게 한다.
// 게임 코드는 실행하지 않는다 (esbuild 는 묶기만 하고, 게임 정의는 game.gen.json 을 읽는다). 썸네일(dist/thumbs/<id>.png)은 `npm run thumbs` 가 만든다. 목록 카드와 og:image 가 그 경로를 가리킨다.
// SITE_URL(예: https://woogl.github.io/AronaEngine/) 을 주면 og:image·og:url 을 절대 주소로 쓴다 (링크 미리보기는 절대 주소가 필요).
import { build } from "esbuild";
import { mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import type { GameDef } from "../engine/sim/types.ts";
import { gameFolder, gameFolders, type GameFolder } from "../engine/test/game-dirs.ts";
import { cspMeta, gamePageCsp } from "./csp.ts";
import { FRAME_STYLE, frameBody, guardedScript, PLAY_DIR } from "./game-page.ts";
import { GEN_FILE } from "./assemble.ts";
import { partDefines } from "../engine/browser/parts.ts";
import { embeddedFontFace } from "./font.ts";
import { buildId } from "./build-id.ts";
import { gameComments } from "./comments.ts";
import { escapeHtml, galleryPage, llmsTxt, SITE_TITLE, type GalleryGame } from "./gallery.ts";

mkdirSync("dist", { recursive: true });
const only = process.argv[2];
const one = only ? gameFolder(only) : undefined;
if (only && !one) throw new Error(`게임 "${only}" 가 games/·community/ 에 없다`);
const games: GameFolder[] = (one ? [one] : gameFolders()).filter((g) => existsSync(`${g.dir}/main.ts`));
if (!only) rmSync(`dist/${PLAY_DIR}`, { recursive: true, force: true }); // 지운 커뮤니티 게임의 옛 본체 제거
const site = process.env.SITE_URL ? process.env.SITE_URL.replace(/\/?$/, "/") : "";
const meta = (title: string, description: string, image: string, url: string) =>
  `<meta name="description" content="${escapeHtml(description)}"><meta property="og:type" content="website"><meta property="og:title" content="${escapeHtml(title)}">` +
  `<meta property="og:description" content="${escapeHtml(description)}"><meta property="og:image" content="${site}${image}">${site ? `<meta property="og:url" content="${site}${url}">` : ""}` +
  `<meta name="twitter:card" content="summary_large_image">`;

// 리플레이에 남는 빌드 번호와 사람 플레이 기록 수집 서버 주소 (engine/browser/browser.ts). 주소가 없으면 수집하지 않는 빌드다
const recordsUrl = process.env.ARONA_RECORDS_URL ?? "";
const define = { ARONA_BUILD: JSON.stringify(buildId()), ARONA_RECORDS: JSON.stringify(recordsUrl) };
const built: GalleryGame[] = [];
/** 모든 커뮤니티 게임 id (틀이 커뮤니티 게임 저장 합계를 잴 때 쓴다). 한 게임만 빌드해도 전부 */
const communityIds = gameFolders(".", ["community"]).map((g) => g.id);
for (const folder of games) {
  const { id: g, dir } = folder;
  // 커뮤니티 게임은 격리 틀(dist/<id>.html, 댓글) 안 iframe 으로 dist/play/<id>.html 을 연다 (tools/game-page.ts).
  // 틀 안에서는 저장소를 못 써 기록 동의를 기억할 수 없으므로 플레이 기록을 수집하지 않는 빌드로 만든다
  const community = folder.root === "community";
  const records = community ? "" : recordsUrl;
  // 게임 정의는 조립 생성물(JSON)을 읽기만 한다: 빌드는 게임 코드를 실행하지 않는다 (배포용 빌드가 커뮤니티 코드를 돌리지 않게, .github/workflows/ci.yml site)
  const def = JSON.parse(readFileSync(`${dir}/${GEN_FILE}`, "utf8")) as GameDef;
  // 이 게임이 쓰지 않는 엔진 부분(온라인 판·3D 그리기)은 번들에서 뺀다 (engine/browser/parts.ts)
  const out = await build({ entryPoints: [`${dir}/main.ts`], bundle: true, minify: true, format: "esm", write: false, target: "es2022", charset: "utf8", define: { ...define, ...partDefines(def), ARONA_RECORDS: JSON.stringify(records) } });
  const js = out.outputFiles[0].text.replace(/<\/script/g, "<\\/script");
  const head = (body: string, extraStyle: string, frame = false) =>
    `<!doctype html><html lang="ko"><head><meta charset="utf-8">${cspMeta(gamePageCsp(body, records, frame))}<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no"><title>${escapeHtml(def.title)}</title>
${meta(def.title, def.description, `thumbs/${g}.png`, `${g}.html`)}
<style>${extraStyle}html,body{margin:0;height:100%;background:#020617;display:flex;align-items:center;justify-content:center}</style></head>
${body}</html>`;
  const gameBody = `<body><script type="module">${community ? guardedScript(g, js) : js}</script>${community ? "" : gameComments(g)}</body>`;
  const html = head(gameBody, await embeddedFontFace(out.outputFiles[0].text));
  if (community) {
    mkdirSync(`dist/${PLAY_DIR}`, { recursive: true });
    writeFileSync(`dist/${PLAY_DIR}/${g}.html`, html);
    writeFileSync(`dist/${g}.html`, head(frameBody(g, def.title, def.author ?? "", gameComments(g), communityIds), FRAME_STYLE, true));
  } else writeFileSync(`dist/${g}.html`, html);
  built.push({ def, root: folder.root, dir });
  console.log(`dist/${g}.html (${(html.length / 1024).toFixed(1)} KB)`);
}

// 게임 목록 페이지 (GitHub Pages 첫 화면)
if (!only) {
  const first = built[0]?.def.id;
  writeFileSync("dist/index.html", galleryPage(built, recordsUrl !== "", first ? meta(SITE_TITLE, "Arona Engine 으로 만든 브라우저 게임 모음", `thumbs/${first}.png`, "") : ""));
  console.log("dist/index.html");
  writeFileSync("dist/llms.txt", llmsTxt(built));
  console.log("dist/llms.txt");
}
