// 검증 기준 변경 가드 (CI 의 pull_request 에서 실행). AI 가 기준치를 낮춰 통과시키지 못하게 사람의 확인을 요구한다.
//   - baseline.json 의 기존 값이 바뀌거나 지워졌으면 PR 에 `baseline-change` 라벨이 있어야 통과한다 (CI 가 BASELINE_ACK=true 로 알려 준다). 새 키 추가는 괜찮다.
//   - 검사 코드(ci.yml·lint·deps·contract·package.json scripts·이 파일)의 변경은 라벨 대신 독립 리뷰가 "검증 약화 없음" 을 명시적으로 확인한다 (docs/rules/merge.md).
// CI 는 PR 머지 커밋의 첫 부모(HEAD^1 = 정확한 기준)와 비교한다. 로컬: npm run baseline -- --base origin/main
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export const BASELINE_FILE = "baseline.json";
export const LABEL = "baseline-change";

/** 값 하나하나의 경로 → JSON 문자열 (배열은 통째로 한 값) */
function leaves(v: unknown, path: string, out: Map<string, string>): Map<string, string> {
  if (typeof v === "object" && v !== null && !Array.isArray(v)) {
    for (const [k, x] of Object.entries(v)) leaves(x, path ? `${path}.${k}` : k, out);
  } else out.set(path, JSON.stringify(v));
  return out;
}

/** base 에 있던 값 중 head 에서 바뀌거나 사라진 것 */
export function baselineChanges(base: unknown, head: unknown): string[] {
  const h = leaves(head, "", new Map());
  const out: string[] = [];
  for (const [k, v] of leaves(base, "", new Map())) {
    if (!h.has(k)) out.push(`${k}: ${v} → (삭제)`);
    else if (h.get(k) !== v) out.push(`${k}: ${v} → ${h.get(k)}`);
  }
  return out;
}

const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf("--base");
  const ref = i > 0 ? process.argv[i + 1] : undefined;
  if (!ref) {
    console.error("사용법: node tools/baseline.ts --base <git ref>");
    process.exit(2);
  }
  let base: unknown = {};
  let baseText: string | undefined;
  try {
    baseText = git("show", `${ref}:${BASELINE_FILE}`);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (!/does not exist in|exists on disk, but not in/.test(msg)) throw e; // 기준 브랜치에 아직 파일이 없을 때만 빈 기준
  }
  if (baseText !== undefined) base = JSON.parse(baseText);
  const head: unknown = JSON.parse(git("show", `HEAD:${BASELINE_FILE}`));
  const changes = baselineChanges(base, head);
  const problems = changes.map((c) => `기준치 변경 ${c}`);
  if (!problems.length) {
    console.log("검증 기준 변경 없음");
  } else if (process.env.BASELINE_ACK === "true") {
    console.log(`검증 기준 변경 (사람이 \`${LABEL}\` 라벨로 확인함):\n` + problems.map((p) => `  - ${p}`).join("\n"));
  } else {
    console.error(
      `검증 기준이 바뀌었다. 사람이 확인하고 PR 에 \`${LABEL}\` 라벨을 붙여야 통과한다:\n` +
        problems.map((p) => `  - ${p}`).join("\n"),
    );
    process.exit(1);
  }
}
