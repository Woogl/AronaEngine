// 개발 서버: 파일을 저장하면 다시 번들하고 브라우저가 자동 새로고침된다.
//   npm run dev        → http://localhost:8000
// 앞에 작은 프록시를 둬 모든 HTML 에 연결 유지 스크립트를 붙인다. 열린 페이지가 하나도 없게 되면 잠시 뒤, 켠 뒤 페이지가 한 번도 열리지 않으면 NO_PAGE_MS 뒤 서버가 스스로 꺼진다 (띄워 두고 잊어도 남지 않는다).
import { context } from "esbuild";
import { cpSync, existsSync, mkdirSync, watch, writeFileSync } from "node:fs";
import { createServer, request, type ServerResponse } from "node:http";
import type { GameDef } from "../engine/sim/types.ts";
import { GAME_ROOTS, gameFolders } from "../engine/test/game-dirs.ts";
import { assembleAll, GEN_FILE } from "./assemble.ts";
import { FONT_FILE, fontFace } from "./font.ts";
import { escapeHtml, galleryPage, type GalleryGame } from "./gallery.ts";

const folders = gameFolders().filter((g) => existsSync(`${g.dir}/main.ts`));
const games = folders.map((g) => g.id);
mkdirSync("dist/dev", { recursive: true });
const page = (g: string, title: string) => `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no"><title>${escapeHtml(title)}</title>
<style>${fontFace("url(font.ttf)")}html,body{margin:0;height:100%;background:#020617;display:flex;align-items:center;justify-content:center}</style></head>
<body><script type="module" src="${g}.js"></script><script>new EventSource("/esbuild").addEventListener("change", () => location.reload())</script></body></html>`;
// 첫 화면은 배포 사이트와 같은 목록 페이지. 썸네일은 `npm run thumbs` 가 만든 dist/thumbs 가 있으면 복사해 쓴다
const listed: GalleryGame[] = [];
for (const { root, dir } of folders) listed.push({ def: (await import(`../${dir}/index.ts`)).def as GameDef, root, dir });
for (const { def } of listed) writeFileSync(`dist/dev/${def.id}.html`, page(def.id, def.title));
cpSync(FONT_FILE, "dist/dev/font.ttf");
if (existsSync("dist/thumbs")) cpSync("dist/thumbs", "dist/dev/thumbs", { recursive: true });
writeFileSync("dist/dev/index.html", galleryPage(listed, false, ""));

const ctx = await context({
  entryPoints: Object.fromEntries(folders.map((g) => [g.id, `${g.dir}/main.ts`])),
  bundle: true,
  format: "esm",
  sourcemap: true,
  outdir: "dist/dev",
  target: "es2022",
  logLevel: "warning", // esbuild 가 내부 주소(127.0.0.1:임의 포트)를 알리지 않게: 사람이 여는 주소는 프록시 하나뿐
});
await ctx.watch();
// 항목 파일(prefabs/*.json 등)이나 game.json 을 고치면 game.gen.json 을 다시 조립한다 → esbuild 가 그 변화를 보고 새로고침
for (const root of GAME_ROOTS.filter((r) => existsSync(r)))
  watch(root, { recursive: true }, (_e, f) => {
    if (f?.endsWith(GEN_FILE) || (f && /\.(ts|mjs)$/.test(f)) || (f && /^[^/\\]+[/\\]thumbnail\.png$/.test(f))) return; // .json·images/*.png 뿐 아니라 폴더 삭제·이름 바꾸기도 다시 조립
    const errs = assembleAll();
    if (errs.length) console.error("게임 정의 조립 오류:\n" + errs.map((e) => `  - ${e}`).join("\n"));
  });
const inner = await ctx.serve({ servedir: "dist/dev", host: "127.0.0.1", port: 0 });

// 페이지마다 /__alive 에 이벤트 스트림을 하나 열어 둔다. 탭을 닫으면 연결이 바로 끊기고(백그라운드 탭의 타이머 늦추기와 무관), 새로고침·페이지 이동은 유예 시간 안에 다시 붙는다
const ALIVE_PATH = "/__alive";
const CLOSE_GRACE_MS = 5000;
const KEEPALIVE_MS = 15000;
const aliveScript = `<script>new EventSource("${ALIVE_PATH}")</script>`;
/** 켠 뒤 페이지가 한 번도 열리지 않을 때 기다리는 시간 */
const NO_PAGE_MS = 10 * 60_000;
const pages = new Set<ServerResponse>();
let closeTimer: NodeJS.Timeout | undefined = setTimeout(() => {
  console.log("페이지가 열리지 않아 개발 서버를 끕니다.");
  process.exit(0);
}, NO_PAGE_MS);
const onPageClosed = (res: ServerResponse) => {
  pages.delete(res);
  if (pages.size > 0) return;
  closeTimer = setTimeout(() => {
    console.log("열린 페이지가 없어 개발 서버를 끕니다.");
    process.exit(0);
  }, CLOSE_GRACE_MS);
};
setInterval(() => {
  for (const res of pages) res.write(": keepalive\n\n");
}, KEEPALIVE_MS);

const server = createServer((req, res) => {
  if (req.url === ALIVE_PATH) {
    clearTimeout(closeTimer);
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
    res.write(": open\n\n");
    pages.add(res);
    req.on("close", () => onPageClosed(res));
    return;
  }
  const upstream = request({ host: "127.0.0.1", port: inner.port, path: req.url, method: req.method, headers: req.headers }, (up) => {
    if (!(up.headers["content-type"] ?? "").startsWith("text/html")) {
      res.writeHead(up.statusCode ?? 502, up.headers);
      up.pipe(res);
      return;
    }
    const chunks: Buffer[] = [];
    up.on("data", (c: Buffer) => chunks.push(c));
    up.on("end", () => {
      const html = Buffer.concat(chunks).toString("utf8");
      const body = Buffer.from(html.includes("</body>") ? html.replace("</body>", `${aliveScript}</body>`) : html + aliveScript);
      res.writeHead(up.statusCode ?? 200, { ...up.headers, "content-length": body.length });
      res.end(body);
    });
  });
  res.on("close", () => upstream.destroy()); // 탭을 닫거나 새로고침하면 esbuild 쪽 연결(특히 /esbuild 이벤트 스트림)도 닫는다
  upstream.on("error", () => {
    if (res.headersSent) return void res.destroy();
    res.writeHead(502);
    res.end();
  });
  req.pipe(upstream);
});
const port = Number(process.env.PORT ?? 8000);
server.listen(port, () => console.log(`개발 서버: http://localhost:${port}  (게임: ${games.join(", ")})`));
