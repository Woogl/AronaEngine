// 에이전트 문서 크기 예산 검사 (`npm run docs:size`, CI 에서 실행). 넘으면 실패한다.
// 대상: 에이전트 규칙 파일 + 시스템 카탈로그(schema/systems.md) + 스키마 요약. 새 AI 세션이 읽어야 하는 최소 문서다.
// AGENTS.md 는 핵심 규칙 + 목차만 둔다: 줄 수·토큰 상한을 따로 두고, 목차 링크가 docs/rules/ 의 모든 주제 문서를 가리키는지 본다.
// 주제 문서(docs/rules/*.md)는 그 작업을 할 때만 읽으므로 기본 합계에 넣지 않고 파일마다 상한을 둔다. 대신 주제 문서까지 다 합친 것도 같은 예산 안이어야 한다.
// 토큰 수는 의존성 없는 근사치다: ASCII 4글자 = 1토큰, 그 밖의 글자(한글 등) 1글자 = 1토큰. 실제 토크나이저보다 약간 넉넉하게(크게) 잡힌다.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { gameSchema, schemaSummary } from "../engine/sim/schema.ts";
import { allSystems, modules } from "./modules.ts";
import { apiMarkdown } from "./api-doc.ts";
import { systemsMarkdown } from "../engine/sim/catalog.ts";

export const BUDGET_TOKENS = 30_000;
/** AGENTS.md 상한: 한 화면 남짓. 넘으면 자세한 내용을 주제 문서로 옮긴다 */
export const AGENTS_MAX_LINES = 60;
export const AGENTS_MAX_TOKENS = 2_500;
/** 주제 문서 하나의 상한. 넘으면 주제를 쪼갠다 */
export const TOPIC_MAX_TOKENS = 4_000;
export const TOPIC_DIR = "docs/rules";
/** API 레퍼런스(schema/api.md) 상한. 이름으로 찾아 필요한 줄만 읽는 표라 예산 합계에는 넣지 않고 따로 막는다 */
export const API_MAX_TOKENS = 8_000;

export function estimateTokens(text: string): number {
  let ascii = 0;
  let other = 0;
  for (const ch of text) (ch.codePointAt(0)! < 128 ? ascii++ : other++);
  return Math.ceil(ascii / 4) + other;
}

export function docParts(): { name: string; text: string }[] {
  return [
    { name: "AGENTS.md", text: readFileSync("AGENTS.md", "utf8") },
    { name: "CLAUDE.md", text: readFileSync("CLAUDE.md", "utf8") },
    { name: "시스템 카탈로그 (schema/systems.md)", text: systemsMarkdown(modules) },
    { name: "스키마 요약 (schema/game.schema.md)", text: schemaSummary(gameSchema(allSystems)) },
  ];
}

/** AGENTS.md 길이·목차 검사. topics = docs/rules 안의 .md 파일 이름, exists = 링크 대상 경로가 있는지 */
export function agentsErrors(agents: string, topics: string[], exists: (path: string) => boolean): string[] {
  const errs: string[] = [];
  const lines = agents.replace(/\n$/, "").split("\n").length;
  if (lines > AGENTS_MAX_LINES) errs.push(`AGENTS.md 가 ${lines}줄이다 (상한 ${AGENTS_MAX_LINES}). 자세한 내용을 ${TOPIC_DIR}/ 주제 문서로 옮긴다.`);
  const tokens = estimateTokens(agents);
  if (tokens > AGENTS_MAX_TOKENS) errs.push(`AGENTS.md 가 ${tokens} 토큰이다 (상한 ${AGENTS_MAX_TOKENS}). 자세한 내용을 ${TOPIC_DIR}/ 주제 문서로 옮긴다.`);
  const links = [...agents.matchAll(/\]\(([^)#\s]+)[^)]*\)/g)].map((m) => m[1]!);
  for (const l of links) if (!exists(l)) errs.push(`AGENTS.md 의 링크 ${l} 가 가리키는 파일이 없다.`);
  for (const t of topics) if (!links.includes(`${TOPIC_DIR}/${t}`)) errs.push(`${TOPIC_DIR}/${t} 가 AGENTS.md 목차에 없다 (주제 문서는 목차에서 찾을 수 있어야 한다).`);
  return errs;
}

export function topicErrors(name: string, text: string): string[] {
  const tokens = estimateTokens(text);
  return tokens > TOPIC_MAX_TOKENS ? [`${TOPIC_DIR}/${name} 가 ${tokens} 토큰이다 (상한 ${TOPIC_MAX_TOKENS}). 주제를 쪼갠다.`] : [];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const parts = docParts().map((p) => ({ ...p, tokens: estimateTokens(p.text) }));
  const total = parts.reduce((s, p) => s + p.tokens, 0);
  for (const p of parts) console.log(`${String(p.tokens).padStart(7)}  ${p.name}`);
  console.log(`${String(total).padStart(7)}  합계 / 예산 ${BUDGET_TOKENS} (${Math.round((total / BUDGET_TOKENS) * 100)}%)`);
  const topics = readdirSync(TOPIC_DIR).filter((f) => f.endsWith(".md")).sort();
  const errs = agentsErrors(parts[0]!.text, topics, existsSync);
  console.log(`  AGENTS.md ${parts[0]!.text.split("\n").length}줄 / 상한 ${AGENTS_MAX_LINES}, ${parts[0]!.tokens} 토큰 / 상한 ${AGENTS_MAX_TOKENS}`);
  for (const t of topics) {
    const text = readFileSync(`${TOPIC_DIR}/${t}`, "utf8");
    console.log(`${String(estimateTokens(text)).padStart(7)}  ${TOPIC_DIR}/${t} (주제 문서, 상한 ${TOPIC_MAX_TOKENS})`);
    errs.push(...topicErrors(t, text));
  }
  const all = total + topics.reduce((s, t) => s + estimateTokens(readFileSync(`${TOPIC_DIR}/${t}`, "utf8")), 0);
  console.log(`${String(all).padStart(7)}  주제 문서까지 합계 / 예산 ${BUDGET_TOKENS}`);
  if (all > BUDGET_TOKENS) errs.push(`주제 문서까지 합친 규칙 문서가 예산을 ${all - BUDGET_TOKENS} 토큰 넘었다. 중복을 줄인다.`);
  const api = estimateTokens(apiMarkdown());
  console.log(`${String(api).padStart(7)}  schema/api.md (찾아보는 표, 예산 밖, 상한 ${API_MAX_TOKENS})`);
  if (api > API_MAX_TOKENS) errs.push(`schema/api.md 가 ${api} 토큰이다 (상한 ${API_MAX_TOKENS}). 공개 API 를 줄이거나 주석을 짧게 쓴다.`);
  if (total > BUDGET_TOKENS) errs.push(`문서가 예산을 ${total - BUDGET_TOKENS} 토큰 넘었다. 중복을 줄이거나 덜 중요한 설명을 코드 주석으로 옮긴다.`);
  if (errs.length) {
    console.error(errs.join("\n"));
    process.exit(1);
  }
}
