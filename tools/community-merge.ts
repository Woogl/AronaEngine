// 커뮤니티 게임 PR 자동 머지 (`node tools/community-merge.ts`, .github/workflows/community-merge.yml 이 PR 의 CI 가 끝날 때 main 의 이 파일로 돌린다).
// PR 코드는 받지도 실행하지도 않는다: 바뀐 파일 목록과 PR 의 game.json 은 GitHub API 로 데이터로만 읽는다.
// 머지하는 조건 (하나라도 어긋나면 머지하지 않고 까닭을 남긴다. 그 PR 은 관리자가 직접 본다):
//   - 그 PR 의 최신 커밋에서 CI 가 성공했다 (커뮤니티 검사·크기·출처·봇 플레이·스모크 포함)
//   - 바뀐 파일이 모두 games/community/<id>/ 하나 안이다 (엔진·검사·워크플로·다른 게임을 건드리지 않는다)
//   - 새 게임이면 game.json author 가 PR 을 연 사람의 GitHub 아이디다. 있던 게임이면 main 의 author 가 PR 을 연 사람이고 author 를 바꾸지 않는다
// 머지한 뒤에는 CI 를 main 에서 다시 돌린다 (워크플로 토큰으로 머지한 push 는 CI 를 깨우지 않는다. workflow_dispatch 만 깨운다) → 그 CI 가 배포한다.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** PR 에서 바뀐 파일 하나 (GitHub API pulls/{n}/files 의 모양) */
export interface ChangedFile {
  filename: string;
  status: string;
  previous_filename?: string;
}

export interface MergeInput {
  /** PR 을 연 사람의 GitHub 아이디 */
  login: string;
  files: ChangedFile[];
  /** PR 이 바꾼 파일 수 (pulls/{n} 의 changed_files). 목록 API 는 MAX_LISTED_FILES 개까지만 주므로 목록이 전부인지 이것으로 본다 */
  changedFiles: number;
  /** main 에 있는 그 게임의 author (새 게임이면 undefined) */
  baseAuthor: string | undefined;
  /** PR 의 game.json author (게임을 지우는 PR 이면 undefined) */
  headAuthor: string | undefined;
  /** main 에 그 게임 폴더가 있는가 */
  existed: boolean;
}

/** GitHub 의 PR 파일 목록 API 가 주는 최대 개수 (넘는 PR 은 목록 밖 파일을 볼 수 없어 자동 머지하지 않는다) */
export const MAX_LISTED_FILES = 3000;

const same = (a: string | undefined, b: string) => typeof a === "string" && a.toLowerCase() === b.toLowerCase();

/** 자동 머지해도 되는가: 된다면 { id }, 아니면 { reason } */
export function mergeDecision(input: MergeInput): { id: string } | { reason: string } {
  const paths = input.files.flatMap((f) => [f.filename, ...(f.previous_filename ? [f.previous_filename] : [])]);
  if (!input.files.length) return { reason: "바뀐 파일이 없다" };
  if (input.files.length !== input.changedFiles || input.changedFiles >= MAX_LISTED_FILES) return { reason: `파일 목록이 전부가 아니다 (목록 ${input.files.length}개, PR ${input.changedFiles}개)` };
  const ids = new Set(paths.map((p) => /^games\/community\/([a-z0-9][a-z0-9-]*)\/.+/.exec(p)?.[1] ?? ""));
  if (ids.has("") || ids.size !== 1) return { reason: `커뮤니티 게임 폴더 하나(games/community/<id>/)만 고친 PR 이 아니다: ${paths.filter((p) => !p.startsWith("games/community/")).slice(0, 5).join(", ") || [...ids].join(", ")}` };
  const id = [...ids][0];
  if (!input.existed) {
    if (!same(input.headAuthor, input.login)) return { reason: `새 게임의 game.json author("${input.headAuthor ?? ""}")가 PR 을 연 사람의 GitHub 아이디(${input.login})가 아니다` };
    return { id };
  }
  if (!same(input.baseAuthor, input.login)) return { reason: `${id} 는 ${input.baseAuthor ?? "(author 없음)"} 의 게임이다 (PR 을 연 사람: ${input.login})` };
  if (input.headAuthor !== undefined && input.headAuthor !== input.baseAuthor) return { reason: `game.json author 를 바꾼다 (${input.baseAuthor} → ${input.headAuthor})` };
  return { id };
}

const gh = (...args: string[]) => execFileSync("gh", args, { encoding: "utf8" });
const json = <T>(...args: string[]): T => JSON.parse(gh("api", ...args)) as T;
const authorOf = (text: string): string | undefined => {
  try {
    const a = (JSON.parse(text) as { author?: unknown }).author;
    return typeof a === "string" ? a : undefined;
  } catch {
    return undefined;
  }
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const repo = process.env.GITHUB_REPOSITORY ?? "";
  const sha = process.env.RUN_HEAD_SHA ?? "";
  // 포크 PR 은 workflow_run 에 PR 번호가 오지 않아 열린 PR 중 머리 커밋이 같은 것을 찾는다
  const pulls = json<{ number: number; draft: boolean; head: { sha: string }; base: { ref: string }; user: { login: string } }[][]>(`repos/${repo}/pulls?state=open&per_page=100`, "--paginate", "--slurp").flat();
  const pr = pulls.find((p) => p.head.sha === sha);
  const say = (line: string) => console.log(line);
  if (!pr) say(`커밋 ${sha} 를 머리로 한 열린 PR 이 없다 (그 뒤 새 커밋이 올라왔거나 닫혔다)`);
  else if (pr.draft || pr.base.ref !== "main") say(`#${pr.number}: 초안이거나 main 으로 가는 PR 이 아니다`);
  else {
    const files = json<ChangedFile[][]>(`repos/${repo}/pulls/${pr.number}/files?per_page=100`, "--paginate", "--slurp").flat();
    const changed = json<{ changed_files: number }>(`repos/${repo}/pulls/${pr.number}`).changed_files;
    const id = /^games\/community\/([a-z0-9][a-z0-9-]*)\//.exec(files[0]?.filename ?? "")?.[1];
    const basePath = `games/community/${id}/game.json`;
    const existed = id !== undefined && existsSync(`games/community/${id}`);
    let headAuthor: string | undefined;
    if (id !== undefined) {
      try {
        headAuthor = authorOf(gh("api", "-H", "Accept: application/vnd.github.raw", `repos/${repo}/contents/${basePath}?ref=${sha}`));
      } catch {
        headAuthor = undefined; // PR 이 game.json 을 지웠다
      }
    }
    const baseAuthor = existed && existsSync(basePath) ? authorOf(readFileSync(basePath, "utf8")) : undefined;
    const d = mergeDecision({ login: pr.user.login, files, changedFiles: changed, baseAuthor, headAuthor, existed });
    if ("reason" in d) say(`#${pr.number} 자동 머지 안 함 (관리자가 본다): ${d.reason}`);
    else {
      // sha: 검사한 커밋 그대로일 때만 머지된다 (그 사이 새 커밋이 오면 GitHub 가 거절한다)
      gh("api", "-X", "PUT", `repos/${repo}/pulls/${pr.number}/merge`, "-f", `sha=${sha}`, "-f", "merge_method=merge");
      gh("workflow", "run", "ci.yml", "--repo", repo, "--ref", "main");
      say(`#${pr.number} (games/community/${d.id}) 자동 머지 + main CI(배포) 시작`);
    }
  }
}
