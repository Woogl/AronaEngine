// 문서 사이트: 마크다운 부분집합을 HTML 로 바꾸고, 문서끼리의 링크는 사이트 안에서 끊기지 않는다.
import assert from "node:assert/strict";
import { test } from "node:test";
import { docPages, docsSite, inlineHtml, markdownHtml, siteLink, slug, type DocPage } from "./docs-site.ts";

test("줄 안: 코드·굵게·링크, HTML 은 글자로 나온다", () => {
  assert.equal(inlineHtml("**굵게** `a<b>` [글](x.md) <i>"), '<b>굵게</b> <code>a&lt;b&gt;</code> <a href="x.md">글</a> &lt;i&gt;');
  assert.equal(inlineHtml("`**안 굵게** [링크 아님](x)`"), "<code>**안 굵게** [링크 아님](x)</code>");
  assert.equal(inlineHtml("[a](b.md)", (h) => h.toUpperCase()), '<a href="B.MD">a</a>');
  assert.equal(inlineHtml("**목록: https://a.io/x/** 과 [글](https://b.io) (https://c.io)"), '<b>목록: <a href="https://a.io/x/">https://a.io/x/</a></b> 과 <a href="https://b.io">글</a> (<a href="https://c.io">https://c.io</a>)');
});

test("줄 안: 주소의 & 는 한 번만 이스케이프되고, 맨 주소 끝의 문장 부호는 주소가 아니고, javascript: 주소는 링크가 되지 않는다", () => {
  assert.equal(inlineHtml("[q](https://a.io/?a=1&b=2)"), '<a href="https://a.io/?a=1&amp;b=2">q</a>');
  assert.equal(inlineHtml("[q](x.md)", () => "a&b"), '<a href="a&amp;b">q</a>');
  assert.equal(inlineHtml("주소는 https://a.io/x. 끝"), '주소는 <a href="https://a.io/x">https://a.io/x</a>. 끝');
  assert.equal(inlineHtml("[https://a.io](https://b.io) [`코드` 글](c.md)"), '<a href="https://b.io">https://a.io</a> <a href="c.md"><code>코드</code> 글</a>');
  assert.equal(inlineHtml("[x](javascript:alert(1))"), "[x](javascript:alert(1))");
});

test("블록: 구분 줄 없는 | 줄은 문단이다 (멈추지 않는다), 문단 바로 아래 가로줄·표는 따로", () => {
  assert.equal(markdownHtml("| a | b |\n글"), "<p>| a | b |<br>글</p>");
  assert.equal(markdownHtml("글\n| a | b |"), "<p>글<br>| a | b |</p>");
  assert.equal(markdownHtml("글\n---"), "<p>글</p>\n<hr>");
  assert.equal(markdownHtml("글\n| a |\n|---|\n| 1 |"), "<p>글</p>\n<table><thead><tr><th>a</th></tr></thead><tbody><tr><td>1</td></tr></tbody></table>");
  assert.equal(markdownHtml("| a | b |\n|---|---|\n| `x|y` | p\\|q |"), "<table><thead><tr><th>a</th><th>b</th></tr></thead><tbody><tr><td><code>x|y</code></td><td>p|q</td></tr></tbody></table>");
});

test("블록: 제목(앵커)·문단·코드 블록·가로줄·인용", () => {
  assert.equal(markdownHtml("# 제목 `a`\n\n글 한 줄\n둘째 줄\n\n---"), '<h1 id="제목-a">제목 <code>a</code></h1>\n<p>글 한 줄<br>둘째 줄</p>\n<hr>');
  assert.equal(markdownHtml("```\n<b> **그대로**\n# 제목 아님\n```"), "<pre><code>&lt;b&gt; **그대로**\n# 제목 아님</code></pre>");
  assert.equal(markdownHtml("> 인용 **글**\n> 둘째"), "<blockquote><p>인용 <b>글</b><br>둘째</p></blockquote>");
  assert.equal(slug("CI 가 막는 규칙 (메시지를 보고 고친다)"), "ci-가-막는-규칙-메시지를-보고-고친다");
});

test("목록: 중첩·번호·이어지는 줄", () => {
  assert.equal(markdownHtml("- 하나\n  - 안쪽\n  - 안쪽 둘\n- 둘\n  이어지는 글"), "<ul><li>하나<ul><li>안쪽</li><li>안쪽 둘</li></ul></li><li>둘 이어지는 글</li></ul>");
  assert.equal(markdownHtml("1. 첫째\n2. 둘째\n   - 점\n\n문단"), "<ol><li>첫째</li><li>둘째<ul><li>점</li></ul></li></ol>\n<p>문단</p>");
});

test("표: 머리 줄과 칸", () => {
  assert.equal(markdownHtml("| 언제 | 문서 |\n|---|---|\n| 늘 | `a` |"), "<table><thead><tr><th>언제</th><th>문서</th></tr></thead><tbody><tr><td>늘</td><td><code>a</code></td></tr></tbody></table>");
});

const pages: DocPage[] = [
  { source: "README.md", out: "docs/index.html", group: "시작" },
  { source: "AGENTS.md", out: "docs/agents.html", group: "규칙" },
  { source: "docs/rules/game.md", out: "docs/rules/game.html", group: "규칙" },
];

test("링크: 실린 문서는 사이트 안 상대 경로로(앵커 유지), 다른 저장소 파일은 GitHub 로, 바깥 주소는 그대로", () => {
  assert.equal(siteLink(pages[1], pages, "docs/rules/game.md"), "rules/game.html");
  assert.equal(siteLink(pages[2], pages, "../../AGENTS.md#핵심-원칙"), "../agents.html#핵심-원칙");
  assert.equal(siteLink(pages[2], pages, "../../engine/sim/types.ts"), "https://github.com/Woogl/AronaEngine/blob/main/engine/sim/types.ts");
  assert.equal(siteLink(pages[0], pages, "https://example.com/a.md"), "https://example.com/a.md");
  assert.equal(siteLink(pages[0], pages, "#구조"), "#구조");
});

test("사이트: 문서마다 페이지 하나, 목차는 모든 문서와 게임 목록을 가리키고 지금 문서를 표시한다", () => {
  const site = docsSite(pages, (p) => `# ${p} 제목\n\n[게임 규칙](${p === "docs/rules/game.md" ? "../../README.md" : "docs/rules/game.md"})`);
  assert.deepEqual(Object.keys(site), ["docs/index.html", "docs/agents.html", "docs/rules/game.html"]);
  assert.match(site["docs/rules/game.html"], /<a href="\.\.\/agents\.html">AGENTS\.md 제목<\/a>/);
  assert.match(site["docs/rules/game.html"], /<a href="game\.html" class="on">/);
  assert.match(site["docs/rules/game.html"], /<a href="\.\.\/\.\.\/index\.html">▶ 게임 목록<\/a>/);
  assert.match(site["docs/rules/game.html"], /<main><h1[^>]*>docs\/rules\/game\.md 제목<\/h1>\n<p><a href="\.\.\/index\.html">게임 규칙<\/a><\/p>/);
  assert.match(site["docs/index.html"], /<title>시작하기 · AronaEngine 문서<\/title>/);
});

test("실제 문서: 모든 주제 문서와 생성 레퍼런스가 실리고, 사이트 안 링크가 가리키는 페이지가 모두 있다", () => {
  const all = docPages();
  for (const s of ["README.md", "AGENTS.md", "CHANGELOG.md", "docs/roadmap.md", "docs/rules/game.md", "docs/rules/testing.md", "schema/systems.md", "schema/game.schema.md", "schema/api.md"]) assert.ok(all.some((p) => p.source === s), s);
  const site = docsSite(all);
  for (const [out, html] of Object.entries(site)) {
    assert.ok(html.length > 500, out);
    for (const m of html.matchAll(/href="([^"#]+\.html)(?:#[^"]*)?"/g)) {
      if (/^https?:/.test(m[1])) continue;
      const target = new URL(m[1], `https://x/${out}`).pathname.slice(1);
      assert.ok(target === "index.html" || Object.hasOwn(site, target), `${out}: ${m[1]} 이 가리키는 페이지가 없다`);
    }
  }
});
