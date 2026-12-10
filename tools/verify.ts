// 바꾼 뒤 확인 한 번에 (`npm run verify [-- <게임 id>…]`): games/ 의 JSON 서식 맞추기 → npm run check(검사·테스트·빌드) → 바뀐 게임마다 브라우저 스모크 → 경고와 열어 볼 스크린샷 목록.
// 경고(engine/test/warnings.ts)는 실패가 아니다: 시작할 때 비우고 끝에 모아 보인다.
// 바뀐 게임 = main 과 갈라진 뒤 커밋했거나 아직 커밋하지 않은 파일이 든 게임 폴더. id 를 주면 그 게임만. 썸네일·모든 게임 스모크·브라우저 간 해시는 PR CI 가 본다.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { GAME_ROOTS, gameFolders } from "../engine/test/game-dirs.ts";
import { clearWarnings, readWarnings } from "../engine/test/warnings.ts";

/** 바뀐 파일 경로들에서 게임 id 를 뽑는다 (games/<분류>/<id>/…, 지금 있는 게임만, 목록 순서) */
export function changedGames(paths: readonly string[], ids: readonly string[]): string[] {
  const found = new Set<string>();
  for (const p of paths) {
    const root = GAME_ROOTS.find((r) => p.startsWith(`${r}/`));
    if (root) found.add(p.slice(root.length + 1).split("/")[0]);
  }
  return ids.filter((id) => found.has(id));
}

function git(args: string[]): string[] {
  try {
    return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).split("\n").filter(Boolean);
  } catch {
    return [];
  }
}

function run(cmd: string, args: string[]): boolean {
  return spawnSync(cmd, args, { stdio: "inherit", shell: process.platform === "win32" }).status === 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const ids = gameFolders().map((g) => g.id);
  const asked = process.argv.slice(2).filter((a) => !a.startsWith("-"));
  for (const id of asked) if (!ids.includes(id)) throw new Error(`없는 게임 id "${id}" (있는 게임: ${ids.join(", ")})`);
  const base = git(["merge-base", "HEAD", "origin/main"])[0];
  if (!base && !asked.length) {
    console.error("\nverify 실패: origin/main 과 갈라진 곳을 못 찾아 바뀐 게임을 고를 수 없다. git fetch origin main 뒤 다시 하거나, 볼 게임을 npm run verify -- <id> 로 준다");
    process.exit(1);
  }
  clearWarnings();
  const showWarnings = () => {
    const w = readWarnings();
    if (w.length) console.log(`\n경고 ${w.length}개 (실패 아님. 읽어 보고 일부러 그런 것이면 둔다):\n  ${w.join("\n  ")}`);
  };
  if (!run("npm", ["run", "format"])) {
    console.error("\nverify 실패: games/ 의 JSON 서식을 맞추지 못했다 (위 오류: JSON 문법을 고친다)");
    process.exit(1);
  }
  if (!run("npm", ["run", "check"])) {
    showWarnings();
    console.error("\nverify 실패: 위 check 오류 메시지를 보고 고친 뒤 다시 npm run verify");
    process.exit(1);
  }
  const paths = [...(base ? git(["diff", "--name-only", base]) : []), ...git(["ls-files", "--others", "--exclude-standard"])];
  const games = asked.length ? asked : changedGames(paths, ids);
  if (!games.length) console.log("\n바뀐 게임이 없어 브라우저 스모크는 건너뛴다. 게임 하나를 보려면 npm run verify -- <id>");
  const failed = games.filter((id) => !run("node", ["tools/browser-smoke.mjs", id]));
  showWarnings();
  const shots = games.flatMap((id) => [`dist/${id}-smoke.png`, `dist/${id}-touch.png`]).filter((f) => existsSync(f));
  if (shots.length) console.log(`\n스크린샷을 직접 열어 본다:\n  ${shots.join("\n  ")}`);
  if (failed.length) {
    console.error(`\nverify 실패: 스모크가 실패한 게임 ${failed.join(", ")} (위 오류를 보고 고친다)`);
    process.exit(1);
  }
  console.log("\nverify 통과");
}
