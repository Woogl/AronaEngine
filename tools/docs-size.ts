// 에이전트 문서 크기 예산 검사 (`npm run docs:size`, CI 에서 실행). 넘으면 실패한다.
// 대상: 에이전트 규칙 파일 + SYSTEM_DOCS(시스템 카탈로그) + 스키마 요약. 새 AI 세션이 읽어야 하는 최소 문서다.
// 토큰 수는 의존성 없는 근사치다: ASCII 4글자 = 1토큰, 그 밖의 글자(한글 등) 1글자 = 1토큰. 실제 토크나이저보다 약간 넉넉하게(크게) 잡힌다.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { schemaSummary } from "../src/engine/schema.ts";
import { SYSTEM_DOCS } from "../src/engine/systems.ts";

export const BUDGET_TOKENS = 30_000;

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
    { name: "SYSTEM_DOCS", text: Object.entries(SYSTEM_DOCS).map(([k, v]) => `${k}: ${v}`).join("\n") },
    { name: "스키마 요약 (schema/game.schema.md)", text: schemaSummary() },
  ];
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const parts = docParts().map((p) => ({ ...p, tokens: estimateTokens(p.text) }));
  const total = parts.reduce((s, p) => s + p.tokens, 0);
  for (const p of parts) console.log(`${String(p.tokens).padStart(7)}  ${p.name}`);
  console.log(`${String(total).padStart(7)}  합계 / 예산 ${BUDGET_TOKENS} (${Math.round((total / BUDGET_TOKENS) * 100)}%)`);
  if (total > BUDGET_TOKENS) {
    console.error(`문서가 예산을 ${total - BUDGET_TOKENS} 토큰 넘었다. 중복을 줄이거나 덜 중요한 설명을 코드 주석으로 옮긴다.`);
    process.exit(1);
  }
}
