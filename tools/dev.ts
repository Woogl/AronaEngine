// 개발 서버: 파일을 저장하면 다시 번들하고 브라우저가 자동 새로고침된다.
//   npm run dev        → http://localhost:8000
import { context } from "esbuild";
import { cpSync, existsSync, mkdirSync, readdirSync, watch, writeFileSync } from "node:fs";
import type { GameDef } from "../engine/sim/types.ts";
import { assembleAll, GEN_FILE } from "./assemble.ts";
import { FONT_FILE, fontFace } from "./font.ts";
import { docsSite } from "./docs-site.ts";
import { escapeHtml, galleryPage } from "./gallery.ts";
import { dirname } from "node:path";

const games = readdirSync("games").filter((g) => existsSync(`games/${g}/main.ts`));
mkdirSync("dist/dev", { recursive: true });
const page = (g: string, title: string) => `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no"><title>${escapeHtml(title)}</title>
<style>${fontFace("url(font.ttf)")}html,body{margin:0;height:100%;background:#020617;display:flex;align-items:center;justify-content:center}</style></head>
<body><script src="${g}.js"></script><script>new EventSource("/esbuild").addEventListener("change", () => location.reload())</script></body></html>`;
// 첫 화면은 배포 사이트와 같은 목록 페이지. 썸네일은 `npm run thumbs` 가 만든 dist/thumbs 가 있으면 복사해 쓴다
const defs: GameDef[] = [];
for (const g of games) defs.push((await import(`../games/${g}/index.ts`)).def as GameDef);
for (const [i, g] of games.entries()) writeFileSync(`dist/dev/${g}.html`, page(g, defs[i].title));
cpSync(FONT_FILE, "dist/dev/font.ttf");
if (existsSync("dist/thumbs")) cpSync("dist/thumbs", "dist/dev/thumbs", { recursive: true });
writeFileSync("dist/dev/index.html", galleryPage(defs, ""));
for (const [path, html] of Object.entries(docsSite())) {
  mkdirSync(dirname(`dist/dev/${path}`), { recursive: true });
  writeFileSync(`dist/dev/${path}`, html);
}

const ctx = await context({
  entryPoints: Object.fromEntries(games.map((g) => [g, `games/${g}/main.ts`])),
  bundle: true,
  format: "iife",
  sourcemap: true,
  outdir: "dist/dev",
  target: "es2022",
  logLevel: "info",
});
await ctx.watch();
// 항목 파일(prefabs/*.json 등)이나 game.json 을 고치면 game.gen.json 을 다시 조립한다 → esbuild 가 그 변화를 보고 새로고침
watch("games", { recursive: true }, (_e, f) => {
  if (f?.endsWith(GEN_FILE) || (f && /\.(ts|mjs)$/.test(f)) || (f && /^[^/\\]+[/\\]thumbnail\.png$/.test(f))) return; // .json·images/*.png 뿐 아니라 폴더 삭제·이름 바꾸기도 다시 조립
  const errs = assembleAll();
  if (errs.length) console.error("게임 정의 조립 오류:\n" + errs.map((e) => `  - ${e}`).join("\n"));
});
const { port } = await ctx.serve({ servedir: "dist/dev", port: Number(process.env.PORT ?? 8000) });
console.log(`개발 서버: http://localhost:${port}  (게임: ${games.join(", ")})`);
