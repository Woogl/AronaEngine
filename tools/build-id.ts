// 빌드 번호: 지금 코드의 커밋(짧은 해시, 추적하는 파일에 커밋 안 한 변경이 있으면 끝에 +). 빌드가 게임 번들에 넣고, 리플레이 재현이 기록한 빌드와 견준다.
import { execFileSync } from "node:child_process";

export function buildId(): string {
  const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  try {
    return git("rev-parse", "--short=10", "HEAD") + (git("status", "--porcelain", "--untracked-files=no") ? "+" : "");
  } catch {
    return "unknown"; // git 없이 받은 소스
  }
}

/** 기록한 빌드가 지금 코드와 같은가. 커밋 안 한 변경이 섞인 빌드(+)·개발 서버(dev)·알 수 없는 빌드는 같다고 하지 않는다 */
export const sameBuild = (recorded: string, now: string) => recorded === now && /^[0-9a-f]+$/.test(now);
