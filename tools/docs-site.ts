// 문서 사이트 (배포 사이트의 docs/, build.ts 가 쓴다): 저장소의 마크다운 문서와 생성 문서(schema/)를 의존성 없이 HTML 로 바꾼다.
// 원본은 늘 마크다운이다 (사이트용 글을 따로 쓰지 않는다). 문서끼리의 링크는 사이트 안 링크로, 그 밖의 저장소 파일 링크는 GitHub 로 간다.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { posix } from "node:path";
import { escapeHtml } from "./gallery.ts";

const REPO = "https://github.com/Woogl/AronaEngine";

export interface DocPage {
  /** 저장소 기준 원본 경로 (예: docs/rules/game.md) */
  source: string;
  /** dist 기준 출력 경로 (예: docs/rules/game.html) */
  out: string;
  /** 목차의 묶음 이름 */
  group: string;
}

/** 사이트에 싣는 문서 목록 (목차 순서). 생성 문서(schema/*.md)는 npm run schema 뒤에만 있다 */
export function docPages(exists: (path: string) => boolean = existsSync, rules: string[] = readdirSync("docs/rules").filter((f) => f.endsWith(".md")).sort()): DocPage[] {
  const page = (source: string, out: string, group: string): DocPage => ({ source, out: `docs/${out}.html`, group });
  return [
    page("README.md", "index", "시작"),
    page("CHANGELOG.md", "changelog", "시작"),
    page("ROADMAP.md", "roadmap", "시작"),
    page("AGENTS.md", "agents", "작업 규칙"),
    ...rules.map((f) => page(`docs/rules/${f}`, `rules/${f.replace(/\.md$/, "")}`, "작업 규칙")),
    page("schema/game.schema.md", "schema/game", "레퍼런스"),
    page("schema/systems.md", "schema/systems", "레퍼런스"),
    page("schema/api.md", "schema/api", "레퍼런스"),
    page("docs/aaa-path.md", "aaa-path", "그 밖에"),
    page("CREDITS.md", "credits", "그 밖에"),
  ].filter((p) => exists(p.source));
}

/** 제목 글 → 앵커 id (GitHub 와 같은 꼴: 소문자, 글자·숫자·한글·-·_ 만, 공백은 -) */
export const slug = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").trim().replace(/\s+/g, "-");

/** 줄 안 마크다운: `코드` · **굵게** · [글](주소). link 는 주소를 바꾼다 */
export function inlineHtml(text: string, link: (href: string) => string = (h) => h): string {
  const codes: string[] = [];
  // 코드 조각을 먼저 빼 둔다 (안의 * [ 가 서식으로 읽히지 않게)
  let s = text.replace(/`([^`]+)`/g, (_, c: string) => `\u0000${codes.push(`<code>${escapeHtml(c)}</code>`) - 1}\u0000`);
  s = escapeHtml(s)
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, t: string, h: string) => `<a href="${link(h)}">${t}</a>`)
    .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
    .replace(/(?<![">])https?:\/\/[^\s<)]+/g, (u) => `<a href="${u}">${u}</a>`); // 맨 주소
  return s.replace(/\u0000(\d+)\u0000/g, (_, i: string) => codes[Number(i)]);
}

const LIST_ITEM = /^(\s*)(?:[-*]|(\d+)\.)\s+(.*)$/;
const tableCells = (line: string) => line.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());

/** 마크다운 → HTML (이 저장소 문서가 쓰는 부분집합: 제목·문단·목록(중첩)·코드 블록·표·인용·가로줄) */
export function markdownHtml(md: string, link: (href: string) => string = (h) => h): string {
  const lines = md.replaceAll("\r\n", "\n").split("\n");
  const out: string[] = [];
  const inline = (t: string) => inlineHtml(t, link);
  let i = 0;
  /** 목록 한 단계: indent 보다 깊은 줄은 안쪽 목록·이어지는 글로 */
  const list = (indent: number): string => {
    const ordered = LIST_ITEM.exec(lines[i])?.[2] !== undefined;
    const items: string[] = [];
    while (i < lines.length) {
      const m = LIST_ITEM.exec(lines[i]);
      if (!m || m[1].length !== indent) break;
      let body = inline(m[3]);
      i++;
      while (i < lines.length && lines[i].trim() !== "") {
        const next = LIST_ITEM.exec(lines[i]);
        const depth = /^\s*/.exec(lines[i])![0].length;
        if (next && next[1].length <= indent) break;
        if (next) body += list(next[1].length);
        else if (depth > indent) body += " " + inline(lines[i++].trim());
        else break;
      }
      items.push(`<li>${body}</li>`);
    }
    return ordered ? `<ol>${items.join("")}</ol>` : `<ul>${items.join("")}</ul>`;
  };
  while (i < lines.length) {
    const line = lines[i];
    if (line.trim() === "") {
      i++;
    } else if (line.startsWith("```")) {
      const code: string[] = [];
      for (i++; i < lines.length && !lines[i].startsWith("```"); i++) code.push(lines[i]);
      i++;
      out.push(`<pre><code>${escapeHtml(code.join("\n"))}</code></pre>`);
    } else if (/^#{1,6} /.test(line)) {
      const level = line.indexOf(" "), text = line.slice(level + 1).trim();
      out.push(`<h${level} id="${escapeHtml(slug(text))}">${inline(text)}</h${level}>`);
      i++;
    } else if (/^(-{3,}|\*{3,})\s*$/.test(line)) {
      out.push("<hr>");
      i++;
    } else if (line.startsWith("|") && /^\|[\s:|-]+\|\s*$/.test(lines[i + 1] ?? "")) {
      const head = tableCells(line);
      const rows: string[][] = [];
      for (i += 2; i < lines.length && lines[i].startsWith("|"); i++) rows.push(tableCells(lines[i]));
      out.push(`<table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`);
    } else if (line.startsWith(">")) {
      const quote: string[] = [];
      for (; i < lines.length && lines[i].startsWith(">"); i++) quote.push(lines[i].replace(/^>\s?/, ""));
      out.push(`<blockquote>${markdownHtml(quote.join("\n"), link)}</blockquote>`);
    } else if (LIST_ITEM.test(line)) {
      out.push(list(LIST_ITEM.exec(line)![1].length));
    } else {
      const para: string[] = [];
      for (; i < lines.length && lines[i].trim() !== "" && !/^(#{1,6} |```|>|\|)/.test(lines[i]) && !LIST_ITEM.test(lines[i]); i++) para.push(lines[i].trim());
      out.push(`<p>${para.map(inline).join("<br>")}</p>`);
    }
  }
  return out.join("\n");
}

/** 문서 안 링크 주소를 바꾼다: 사이트에 실린 문서면 그 HTML 로(앵커 유지), 저장소의 다른 파일이면 GitHub 로, 바깥 주소·앵커는 그대로 */
export function siteLink(from: DocPage, pages: DocPage[], href: string): string {
  if (/^[a-z][a-z0-9+.-]*:|^#/i.test(href)) return href;
  const [path, anchor] = href.split("#");
  const target = posix.normalize(posix.join(posix.dirname(from.source), path));
  const page = pages.find((p) => p.source === target);
  if (!page) return `${REPO}/blob/main/${target}${anchor ? `#${anchor}` : ""}`;
  return posix.relative(posix.dirname(from.out), page.out) + (anchor ? `#${anchor}` : "");
}

/** 문서 첫 제목 (# 줄에서 서식과 "(자동 생성: …)" 을 뗀 것. 없으면 파일 이름) */
export const docTitle = (md: string, source: string) => /^#\s+(.+)$/m.exec(md)?.[1].replace(/[`*]/g, "").replace(/\s*\(자동 생성[^)]*\)/, "").trim() ?? source;

const STYLE = `body{margin:0;background:#020617;color:#e2e8f0;font:16px/1.7 system-ui,sans-serif}
.wrap{display:flex;max-width:1280px;margin:auto}nav{flex:0 0 240px;padding:24px 16px;font-size:14px;position:sticky;top:0;align-self:flex-start;max-height:100vh;overflow:auto;box-sizing:border-box}
nav b{display:block;margin:16px 0 4px;color:#94a3b8;font-size:12px}nav a{display:block;padding:3px 8px;border-radius:6px;color:#cbd5e1;text-decoration:none}nav a:hover{background:#1e293b}nav a.on{background:#172554;color:#bfdbfe}
nav .home{font-size:18px;font-weight:700;color:#e2e8f0;padding:0 8px}
main{flex:1;min-width:0;padding:24px 24px 80px;overflow-wrap:anywhere}main a{color:#38bdf8}h1{font-size:30px;line-height:1.3}h2{margin-top:40px;padding-top:16px;border-top:1px solid #1e293b}
code{background:#1e293b;border-radius:4px;padding:1px 5px;font-size:.9em}pre{background:#0f172a;border:1px solid #1e293b;border-radius:8px;padding:12px;overflow:auto;line-height:1.5}pre code{background:none;padding:0}
table{border-collapse:collapse;display:block;overflow:auto}th,td{border:1px solid #1e293b;padding:6px 10px;text-align:left;vertical-align:top}th{background:#0f172a}
blockquote{margin:16px 0;padding:4px 16px;border-left:3px solid #38bdf8;background:#0f172a;color:#cbd5e1}li{margin:4px 0}hr{border:0;border-top:1px solid #1e293b}
@media (max-width:800px){.wrap{display:block}nav{position:static;max-height:none;padding:16px 16px 0}nav a{display:inline-block}nav b{margin:8px 0 2px}main{padding:16px}}`;

/** 문서 사이트의 모든 페이지: dist 기준 경로 → HTML. read 는 저장소 기준 경로의 파일 글을 준다 */
export function docsSite(pages: DocPage[] = docPages(), read: (path: string) => string = (p) => readFileSync(p, "utf8")): Record<string, string> {
  const texts = new Map(pages.map((p) => [p.source, read(p.source)]));
  const titles = new Map(pages.map((p) => [p.source, p.source === "README.md" ? "시작하기" : docTitle(texts.get(p.source)!, p.source)]));
  const site: Record<string, string> = {};
  for (const page of pages) {
    const rel = (out: string) => posix.relative(posix.dirname(page.out), out);
    const groups = [...new Set(pages.map((p) => p.group))];
    const nav = groups.map((g) => `<b>${escapeHtml(g)}</b>` + pages.filter((p) => p.group === g).map((p) => `<a href="${rel(p.out)}"${p === page ? ' class="on"' : ""}>${escapeHtml(titles.get(p.source)!)}</a>`).join("")).join("");
    const title = titles.get(page.source)!;
    site[page.out] = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)} · AronaEngine 문서</title>
<style>${STYLE}</style></head>
<body><div class="wrap"><nav><a class="home" href="${rel("docs/index.html")}">AronaEngine 문서</a><a href="${rel("index.html")}">▶ 게임 목록</a>${nav}</nav>
<main>${markdownHtml(texts.get(page.source)!, (h) => escapeHtml(siteLink(page, pages, h)))}</main></div></body></html>`;
  }
  return site;
}
