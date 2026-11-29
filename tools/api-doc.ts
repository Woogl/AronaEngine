// API 레퍼런스 schema/api.md 만들기 (npm run schema): 소스의 선언과 주석에서 ctx 멤버·게임 코드가 import 하는 함수·브라우저 디버그 API(__engine)를 뽑는다. 손으로 쓰지 않는다.
import { readFileSync } from "node:fs";
import { GAME_API, GAME_TEST_API } from "./deps.ts";

/** 한 항목의 선언(이름과 인자)이 이 길이를 넘으면 자른다 */
const MAX_SIGNATURE = 140;

interface Entry {
  sign: string;
  doc: string;
}

/** 주석 글만 (표시·줄 머리의 * 를 떼고 한 줄로) */
const commentText = (lines: string[]) => lines.map((l) => l.trim().replace(/^\/\*\*?\s?|\s*\*\/$|^\*\s?|^\/\/\s?/g, "")).join(" ").replace(/\s+/g, " ").trim();
const clip = (s: string) => (s.length > MAX_SIGNATURE ? s.slice(0, MAX_SIGNATURE - 1) + "…" : s);

/** lines[i] 바로 위에 붙은 주석 블록(/** … *\/ 또는 // 줄들)의 글 */
function docAbove(lines: string[], i: number): string {
  const out: string[] = [];
  let j = i - 1;
  if (j >= 0 && lines[j].trim().endsWith("*/")) {
    for (; j >= 0; j--) {
      out.unshift(lines[j]);
      if (lines[j].trim().startsWith("/**")) break;
    }
  } else for (; j >= 0 && lines[j].trim().startsWith("//"); j--) out.unshift(lines[j]);
  return commentText(out);
}

/** 안 닫힌 여는 괄호 수 */
const depth = (s: string) => s.split("(").length - s.split(")").length;

/** 소스에서 값으로 내보낸 것(export function·const)의 선언과 주석. 같은 이름(오버로드)은 처음 것만 */
export function exportedValues(src: string): Entry[] {
  const lines = src.split("\n");
  const seen = new Set<string>();
  const out: Entry[] = [];
  lines.forEach((first, i) => {
    if (!/^export (?:async )?(?:function|const) /.test(first)) return;
    // 여러 줄에 걸친 선언은 괄호가 닫힐 때까지 한 줄로 잇는다
    let line = first;
    for (let j = i + 1; j < lines.length && depth(line) > 0; j++) line += (line.endsWith("(") ? "" : " ") + lines[j].trim();
    line = line.replace(/,\s*\)/g, ")");
    const m = /^export (?:async )?(function|const) (\w+)(.*)$/.exec(line);
    if (!m || seen.has(m[2])) return;
    seen.add(m[2]);
    // 함수는 본문 앞까지, 화살표 함수는 인자까지, 그 밖의 상수는 이름만
    const rest = m[1] === "function" ? m[3].replace(/\s*\{\s*$/, "").replace(/;$/, "") : (/^(?:: [^=]+)? = (?:async )?(<[^>]*>)?(\([^)]*\))(?:: [^=]+?)? =>/.exec(m[3])?.[2] ?? "");
    out.push({ sign: clip(m[2] + rest), doc: docAbove(lines, i) });
  });
  return out;
}

/** start 에 맞는 줄 다음부터 그 블록이 닫히는 줄 전까지에서, 한 단계 안쪽 멤버의 선언과 주석 (위 주석 + 줄 끝 // 주석) */
export function members(src: string, start: RegExp): Entry[] {
  const lines = src.split("\n");
  const from = lines.findIndex((l) => start.test(l));
  if (from < 0) return [];
  const outer = /^\s*/.exec(lines[from])![0], indent = outer + "  ";
  const out: Entry[] = [];
  for (let i = from + 1; i < lines.length && !lines[i].startsWith(outer + "}"); i++) {
    const line = lines[i].slice(indent.length);
    if (!lines[i].startsWith(indent) || !/^\w+(?:\??[:(]|,?$)/.test(line)) continue; // 더 안쪽 줄·주석 줄은 멤버가 아니다 (`이름,` 은 줄여 쓴 멤버)
    const [code, ...tail] = line.split(" // ");
    // 화살표 함수 멤버(`이름: (인자) => 본문`)는 인자까지, 그 밖에는 선언 줄 그대로
    const arrow = /^(\w+): (?:async )?(\(.*?\)(?:: [\w<>[\]| ]+)?) =>/.exec(code);
    const sign = arrow ? arrow[1] + arrow[2] : code.replace(/\s*[;,{]?\s*$/, "");
    out.push({ sign: clip(sign), doc: [docAbove(lines, i), tail.join(" // ").trim()].filter(Boolean).join(" ") });
  }
  return out;
}

const list = (entries: Entry[]) => entries.map((e) => `- \`${e.sign}\`${e.doc ? ` ${e.doc}` : ""}`);

/** schema/api.md 내용. read 는 저장소 기준 경로의 파일 글을 준다 */
export function apiMarkdown(read: (path: string) => string = (p) => readFileSync(p, "utf8")): string {
  const files = [...GAME_API, ...GAME_TEST_API].map((f) => `engine/${f}`);
  return [
    "# API 레퍼런스 (자동 생성: npm run schema)",
    "",
    "소스의 선언과 주석에서 뽑은 목록이다. 이름으로 찾아 읽는다 (전체를 읽지 않는다). 타입(interface·type)은 여기 없다: 그 파일을 본다.",
    "",
    "## ctx: 시스템이 받는 컨텍스트 (`Ctx`, engine/sim/types.ts)",
    "",
    ...list(members(read("engine/sim/types.ts"), /^export interface Ctx \{/)),
    "",
    "### ctx.rng (`Rng`)",
    "",
    ...list(members(read("engine/sim/types.ts"), /^export interface Rng \{/)),
    "",
    "### ctx.spawn 의 overrides (`SpawnOverrides`)",
    "",
    ...list(members(read("engine/sim/types.ts"), /^export interface SpawnOverrides \{/)),
    "",
    "## 게임·모듈 코드가 import 하는 함수와 상수",
    ...files.flatMap((f) => {
      const entries = exportedValues(read(f));
      return entries.length ? ["", `### ${f}`, "", ...list(entries)] : [];
    }),
    "",
    "## __engine: 브라우저 디버그 API (`window.__engine`, engine/browser/browser.ts)",
    "",
    ...list(members(read("engine/browser/browser.ts"), /^\s*const api = \{/)),
    "",
  ].join("\n");
}
