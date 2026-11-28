// 개발 서버: 파일을 저장하면 다시 번들하고 브라우저가 자동 새로고침된다.
//   npm run dev        → http://localhost:8000
import { context } from "esbuild";
import { existsSync, mkdirSync, readdirSync, watch, writeFileSync } from "node:fs";
import { assembleAll, GEN_FILE } from "./assemble.ts";

const games = readdirSync("games").filter((g) => existsSync(`games/${g}/main.ts`));
mkdirSync("dist/dev", { recursive: true });
const page = (g: string) => `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,user-scalable=no"><title>${g} (dev)</title>
<style>html,body{margin:0;height:100%;background:#020617;display:flex;align-items:center;justify-content:center}</style></head>
<body><script src="${g}.js"></script><script>new EventSource("/esbuild").addEventListener("change", () => location.reload())</script></body></html>`;
for (const g of games) writeFileSync(`dist/dev/${g}.html`, page(g));
writeFileSync(
  "dist/dev/index.html",
  `<!doctype html><meta charset="utf-8"><title>RuonEngine dev</title><body style="font:16px system-ui;padding:24px"><h1>RuonEngine dev</h1><ul>${games
    .map((g) => `<li><a href="${g}.html">${g}</a></li>`)
    .join("")}</ul>`,
);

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
  if (f?.endsWith(GEN_FILE) || (f && /\.(ts|mjs|png)$/.test(f))) return; // .json 뿐 아니라 폴더 삭제·이름 바꾸기도 다시 조립
  const errs = assembleAll();
  if (errs.length) console.error("게임 정의 조립 오류:\n" + errs.map((e) => `  - ${e}`).join("\n"));
});
const { port } = await ctx.serve({ servedir: "dist/dev", port: Number(process.env.PORT ?? 8000) });
console.log(`개발 서버: http://localhost:${port}  (게임: ${games.join(", ")})`);
