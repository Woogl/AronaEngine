// 에이전트 문서 크기 검사 (`npm run docs:size`, CI 에서 실행). 넘으면 실패한다.
// 문서는 두 갈래다. "꼭 읽을 문서" = AGENTS.md + docs/rules/ (작업마다 읽는 묶음 BUNDLES, 작게 둔다). "찾아보기" = docs/reference/ + 생성 문서 schema/ (막힐 때 필요한 것만 연다).
// 꼭 읽을 묶음마다 READ_BUDGET 안이어야 하고 모든 docs/rules 문서는 어느 묶음엔가 든다. 찾아보기는 파일마다 상한과 전체 합 상한(REFERENCE_BUDGET)을 둔다.
// AGENTS.md 는 핵심 규칙 + 목차만: 줄 수·토큰 상한, 목차가 docs/rules/ 의 모든 문서를 가리키는지 본다. docs/reference/ 의 모든 문서는 찾아보기 표(게임 game.md, 엔진 engine.md) 중 하나가 가리켜야 한다.
// 토큰 수는 의존성 없는 근사치다: ASCII 4글자 = 1토큰, 그 밖의 글자(한글 등) 1글자 = 1토큰. 실제 토크나이저보다 약간 넉넉하게(크게) 잡힌다.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { gameSchema, schemaSummary } from "../engine/sim/schema.ts";
import { allSystems, modules } from "./modules.ts";
import { apiMarkdown } from "./api-doc.ts";
import { systemsMarkdown } from "../engine/sim/catalog.ts";

/** 꼭 읽을 문서 묶음 하나(AGENTS.md·CLAUDE.md + 그 작업의 docs/rules 문서)의 상한 */
export const READ_BUDGET = 10_000;
/** 찾아보기(docs/reference/ + 생성 문서 schema/, api.md 제외) 전체 합의 상한 */
export const REFERENCE_BUDGET = 36_000;
/** AGENTS.md 상한: 한 화면 남짓 */
export const AGENTS_MAX_LINES = 60;
export const AGENTS_MAX_TOKENS = 2_500;
/** 문서 하나(docs/rules·docs/reference)의 상한. 넘으면 주제를 쪼갠다 */
export const TOPIC_MAX_TOKENS = 4_000;
/** 생성 문서 하나(시스템 카탈로그·스키마 요약)의 상한 */
export const GENERATED_MAX_TOKENS = 12_000;
export const TOPIC_DIR = "docs/rules";
export const REFERENCE_DIR = "docs/reference";
/** 찾아보기 표가 있는 문서: docs/reference/ 의 모든 문서를 이 중 하나가 가리켜야 한다 */
export const REFERENCE_INDEXES = ["docs/rules/game.md", "docs/rules/engine.md"];
/** API 레퍼런스(schema/api.md) 상한. 이름으로 찾아 필요한 줄만 읽는 표라 찾아보기 합계에는 넣지 않고 따로 막는다 */
export const API_MAX_TOKENS = 8_000;

export function estimateTokens(text: string): number {
  let ascii = 0;
  let other = 0;
  for (const ch of text) (ch.codePointAt(0)! < 128 ? ascii++ : other++);
  return Math.ceil(ascii / 4) + other;
}

/** 꼭 읽을 묶음: 작업 이름 → 읽는 docs/rules 문서. AGENTS.md·CLAUDE.md 는 모든 묶음에 든다 */
export const BUNDLES: Record<string, string[]> = {
  "게임 만들기": ["game.md", "code.md"],
  "엔진 코드": ["engine.md", "code.md"],
  "PR·머지": ["merge.md"],
};

/** 찾아보기 생성 문서 (schema/) */
export function generatedParts(): { name: string; text: string }[] {
  const schema = gameSchema(allSystems);
  return [
    { name: "schema/systems.md", text: systemsMarkdown(modules) },
    { name: "schema/game.schema.md", text: schemaSummary(schema) },
    { name: "schema/systems-3d.md", text: systemsMarkdown(modules, "3d") },
    { name: "schema/game-3d.schema.md", text: schemaSummary(schema, "3d") },
    { name: "schema/systems-2d.md", text: systemsMarkdown(modules, "2d") },
  ];
}

/** 묶음별 합계와 예산 오류. base = 모든 묶음에 드는 토큰(AGENTS.md·CLAUDE.md), topics = docs/rules 문서 [파일 이름, 토큰] */
export function bundleErrors(base: number, topics: [string, number][], bundles = BUNDLES): { totals: Record<string, number>; errors: string[] } {
  const totals: Record<string, number> = {};
  const errors: string[] = [];
  for (const [name, read] of Object.entries(bundles)) {
    let total = base;
    for (const t of read) {
      const found = topics.find(([n]) => n === t);
      if (found) total += found[1];
      else errors.push(`"${name}" 묶음이 읽는 ${TOPIC_DIR}/${t} 가 없다 (BUNDLES 를 고친다).`);
    }
    totals[name] = total;
    if (total > READ_BUDGET) errors.push(`"${name}" 작업에서 꼭 읽을 문서가 상한을 ${total - READ_BUDGET} 토큰 넘었다 (${total} / ${READ_BUDGET}). 기능 설명은 ${REFERENCE_DIR}/ 나 코드·스키마 설명으로 옮긴다.`);
  }
  for (const [t] of topics) if (!Object.values(bundles).some((read) => read.includes(t))) errors.push(`${TOPIC_DIR}/${t} 가 어느 작업 묶음에도 들어 있지 않다 (꼭 읽을 문서가 아니면 ${REFERENCE_DIR}/ 로 옮긴다).`);
  return { totals, errors };
}

/** 찾아보기 오류: 파일마다 상한, 전체 합 상한, 찾아보기 표(index = 찾아보기 표 문서들을 이은 글)가 모든 docs/reference 문서를 가리키는지. refs = docs/reference 문서 [파일 이름, 토큰], generated = 생성 문서 [이름, 토큰] */
export function referenceErrors(refs: [string, number][], generated: [string, number][], index: string): { total: number; errors: string[] } {
  const errors: string[] = [];
  for (const [n, tokens] of refs) {
    if (tokens > TOPIC_MAX_TOKENS) errors.push(`${REFERENCE_DIR}/${n} 가 ${tokens} 토큰이다 (상한 ${TOPIC_MAX_TOKENS}). 주제를 쪼갠다.`);
    if (!index.includes(`(../reference/${n})`)) errors.push(`${REFERENCE_DIR}/${n} 가 찾아보기 표(${REFERENCE_INDEXES.join("·")})에 없다 (찾을 수 있어야 한다).`);
  }
  for (const [n, tokens] of generated) if (tokens > GENERATED_MAX_TOKENS) errors.push(`${n} 가 ${tokens} 토큰이다 (상한 ${GENERATED_MAX_TOKENS}). 설명을 짧게 쓴다.`);
  const total = [...refs, ...generated].reduce((s, [, t]) => s + t, 0);
  if (total > REFERENCE_BUDGET) errors.push(`찾아보기 문서 합계가 상한을 ${total - REFERENCE_BUDGET} 토큰 넘었다 (${total} / ${REFERENCE_BUDGET}). 중복을 줄인다.`);
  return { total, errors };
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
  for (const t of topics) if (!links.includes(`${TOPIC_DIR}/${t}`)) errs.push(`${TOPIC_DIR}/${t} 가 AGENTS.md 목차에 없다 (꼭 읽을 문서는 목차에서 찾을 수 있어야 한다).`);
  return errs;
}

export function topicErrors(name: string, text: string): string[] {
  const tokens = estimateTokens(text);
  return tokens > TOPIC_MAX_TOKENS ? [`${TOPIC_DIR}/${name} 가 ${tokens} 토큰이다 (상한 ${TOPIC_MAX_TOKENS}). 주제를 쪼갠다.`] : [];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const md = (dir: string) => readdirSync(dir).filter((f) => f.endsWith(".md")).sort();
  const agents = readFileSync("AGENTS.md", "utf8");
  const base = estimateTokens(agents) + estimateTokens(readFileSync("CLAUDE.md", "utf8"));
  const topics = md(TOPIC_DIR);
  const errs = agentsErrors(agents, topics, existsSync);
  console.log(`  AGENTS.md ${agents.split("\n").length}줄 / 상한 ${AGENTS_MAX_LINES}, ${estimateTokens(agents)} 토큰 / 상한 ${AGENTS_MAX_TOKENS}`);
  console.log("꼭 읽을 문서");
  const sized: [string, number][] = [];
  for (const t of topics) {
    const text = readFileSync(`${TOPIC_DIR}/${t}`, "utf8");
    sized.push([t, estimateTokens(text)]);
    console.log(`${String(estimateTokens(text)).padStart(7)}  ${TOPIC_DIR}/${t} (상한 ${TOPIC_MAX_TOKENS})`);
    errs.push(...topicErrors(t, text));
  }
  const { totals, errors } = bundleErrors(base, sized);
  for (const [name, total] of Object.entries(totals)) console.log(`${String(total).padStart(7)}  "${name}" 묶음 합계 (AGENTS.md·CLAUDE.md 포함) / 상한 ${READ_BUDGET}`);
  errs.push(...errors);
  console.log("찾아보기 (필요할 때만)");
  const refs: [string, number][] = md(REFERENCE_DIR).map((f) => [f, estimateTokens(readFileSync(`${REFERENCE_DIR}/${f}`, "utf8"))]);
  const generated: [string, number][] = generatedParts().map((p) => [p.name, estimateTokens(p.text)]);
  for (const [n, t] of refs) console.log(`${String(t).padStart(7)}  ${REFERENCE_DIR}/${n} (상한 ${TOPIC_MAX_TOKENS})`);
  for (const [n, t] of generated) console.log(`${String(t).padStart(7)}  ${n} (상한 ${GENERATED_MAX_TOKENS})`);
  const ref = referenceErrors(refs, generated, REFERENCE_INDEXES.map((f) => readFileSync(f, "utf8")).join("\n"));
  console.log(`${String(ref.total).padStart(7)}  찾아보기 합계 / 상한 ${REFERENCE_BUDGET}`);
  errs.push(...ref.errors);
  const api = estimateTokens(apiMarkdown());
  console.log(`${String(api).padStart(7)}  schema/api.md (이름으로 찾는 표, 상한 ${API_MAX_TOKENS})`);
  if (api > API_MAX_TOKENS) errs.push(`schema/api.md 가 ${api} 토큰이다 (상한 ${API_MAX_TOKENS}). 공개 API 를 줄이거나 주석을 짧게 쓴다.`);
  if (errs.length) {
    console.error(errs.join("\n"));
    process.exit(1);
  }
}
