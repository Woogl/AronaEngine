// 각 게임을 단일 HTML 파일(dist/<game>.html)로 빌드. 서버 없이 더블클릭으로 플레이 가능.
import { build } from "esbuild";
import { mkdirSync, readdirSync, writeFileSync, existsSync } from "node:fs";

mkdirSync("dist", { recursive: true });
const games = process.argv[2] ? [process.argv[2]] : readdirSync("games").filter((g) => existsSync(`games/${g}/main.ts`));
for (const g of games) {
  const out = await build({ entryPoints: [`games/${g}/main.ts`], bundle: true, minify: true, format: "iife", write: false, target: "es2022" });
  const js = out.outputFiles[0].text.replace(/<\/script/g, "<\\/script");
  const def = (await import(`../games/${g}/index.ts`)).def;
  const html = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${def.title}</title>
<style>html,body{margin:0;height:100%;background:#020617;display:flex;align-items:center;justify-content:center}</style></head>
<body><script>${js}</script></body></html>`;
  writeFileSync(`dist/${g}.html`, html);
  console.log(`dist/${g}.html (${(html.length / 1024).toFixed(1)} KB)`);
}
