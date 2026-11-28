// 검증 기준 변경 가드 (CI 의 pull_request 에서 실행). AI 가 기준을 낮춰 통과시키지 못하게 사람의 확인을 요구한다.
//   - baseline.json 의 기존 값이 바뀌거나 지워졌다 (새 키 추가는 괜찮다)
//   - 가드 자체(GUARDED 파일)가 바뀌었다. 단 package.json 이 검사를 더하기만 했으면 통과 (packageOnlyAdds)
// 이 중 하나라도 있으면 PR 에 `baseline-change` 라벨이 있어야 통과한다 (CI 가 BASELINE_ACK=true 로 알려 준다).
// CI 는 PR 머지 커밋의 첫 부모(HEAD^1 = 정확한 기준)와 비교한다. 로컬: npm run baseline -- --base origin/main
// 한계: pull_request 는 PR 쪽 ci.yml·이 파일을 실행하므로 가드를 지우는 PR 은 스스로 통과할 수 있다. 그래서 가드 파일 변경도 라벨을 요구하고, 리뷰어가 따로 확인하며, 머지는 사람이 승인한다.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export const BASELINE_FILE = "baseline.json";
/** 검증 자체를 정하는 파일. 바뀌면 사람 확인 (테스트 파일의 단언 변경은 리뷰어가 본다: AGENTS.md) */
export const GUARDED = [BASELINE_FILE, "tools/baseline.ts", ".github/workflows/ci.yml", "engine/test/contract.ts", "tools/lint.ts", "tools/deps.ts", "package.json"];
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

type Pkg = { scripts?: Record<string, string> } & Record<string, unknown>;
const LIFECYCLE = /^(pre|post)|^(install|prepare|prepublish|prepack|publish|start|stop|restart|dependencies|version|shrinkwrap)$/;

/** package.json 이 검사를 더하기만 했는가: scripts 밖은 그대로, 기존 스크립트는 그대로(check 는 기존 단계를 같은 순서로 다 포함),
 *  새 스크립트는 npm 이 자동 실행하는 이름(pre*·post*·install 등)이 아니고, check 에 더한 단계는 이번에 새로 만든 스크립트의
 *  `npm run <이름>` 뿐 (기존 스크립트를 끼워 넣어 뒤 단계를 무력화하지 못하게). 그러면 라벨 없이 통과.
 *  새 스크립트의 내용은 보지 않는다: 그건 리뷰어가 본다 (AGENTS.md) */
export function packageOnlyAdds(base: Pkg, head: Pkg): boolean {
  const keys = new Set([...Object.keys(base), ...Object.keys(head)]);
  for (const k of keys) if (k !== "scripts" && JSON.stringify(base[k]) !== JSON.stringify(head[k])) return false;
  const bs = base.scripts ?? {};
  const hs = head.scripts ?? {};
  for (const [name, cmd] of Object.entries(bs)) if (name !== "check" && hs[name] !== cmd) return false;
  if (Object.keys(hs).some((n) => !Object.hasOwn(bs, n) && LIFECYCLE.test(n))) return false;
  if (bs.check === undefined) return hs.check === undefined;
  if (typeof hs.check !== "string") return false;
  const steps = (s: string) => s.split("&&").map((x) => x.trim());
  const want = steps(bs.check);
  let i = 0;
  for (const step of steps(hs.check)) {
    if (i < want.length && step === want[i]) i++;
    else {
      const m = /^npm run ([\w:-]+)( -- [\w:. -]+)?$/.exec(step);
      if (!m || Object.hasOwn(bs, m[1]) || !Object.hasOwn(hs, m[1])) return false;
    }
  }
  return i === want.length;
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
  // 읽을 수 없으면(삭제·잘못된 JSON) 검사를 더하기만 한 것으로 보지 않는다 → 라벨 필요
  const onlyAdds = (f: string) => {
    try {
      return packageOnlyAdds(JSON.parse(git("show", `${ref}:${f}`)), JSON.parse(git("show", `HEAD:${f}`)));
    } catch {
      return false;
    }
  };
  const touched = git("diff", "--name-only", ref, "HEAD", "--", ...GUARDED.filter((f) => f !== BASELINE_FILE))
    .split("\n")
    .filter(Boolean)
    .filter((f) => f !== "package.json" || !onlyAdds(f));
  const problems = [...changes.map((c) => `기준치 변경 ${c}`), ...touched.map((f) => `가드 파일 변경 ${f}`)];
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
