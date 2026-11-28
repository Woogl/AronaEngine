// 각 게임을 단일 HTML 파일(dist/<game>.html)로 빌드. 서버 없이 더블클릭으로 플레이 가능.
import { build } from "esbuild";
import { mkdirSync, readdirSync, writeFileSync, existsSync } from "node:fs";

mkdirSync("dist", { recursive: true });
const games = process.argv[2] ? [process.argv[2]] : readdirSync("games").filter((g) => existsSync(`games/${g}/main.ts`));
const built: { id: string; title: string; description?: string }[] = [];
for (const g of games) {
  const out = await build({ entryPoints: [`games/${g}/main.ts`], bundle: true, minify: true, format: "iife", write: false, target: "es2022" });
  const js = out.outputFiles[0].text.replace(/<\/script/g, "<\\/script");
  const def = (await import(`../games/${g}/index.ts`)).def;
  const html = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,user-scalable=no"><title>${def.title}</title>
<style>html,body{margin:0;height:100%;background:#020617;display:flex;align-items:center;justify-content:center}</style></head>
<body><script>${js}</script></body></html>`;
  writeFileSync(`dist/${g}.html`, html);
  built.push({ id: g, title: def.title, description: def.description });
  console.log(`dist/${g}.html (${(html.length / 1024).toFixed(1)} KB)`);
}

// 게임 목록 페이지 (GitHub Pages 첫 화면)
if (!process.argv[2]) {
  const items = built.map((g) => `<li><a href="${g.id}.html">${g.title}</a><p>${g.description ?? ""}</p></li>`).join("");
  writeFileSync(
    "dist/index.html",
    `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>RuonEngine Games</title>
<style>body{margin:0;padding:24px 16px;background:#020617;color:#e2e8f0;font:16px/1.5 system-ui,sans-serif}main{max-width:640px;margin:auto}
ul{list-style:none;padding:0}li{background:#0f172a;border:1px solid #1e293b;border-radius:12px;padding:16px;margin:12px 0}
a{color:#38bdf8;font-size:20px;font-weight:600;text-decoration:none}p{margin:4px 0 0;color:#94a3b8}</style></head>
<body><main><h1>RuonEngine Games</h1><ul>${items}</ul></main></body></html>`,
  );
  console.log("dist/index.html");
}
