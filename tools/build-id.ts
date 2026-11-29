// 빌드 번호: 지금 코드의 커밋(짧은 해시, 커밋 안 한 변경이 있으면 끝에 +). 빌드가 게임 번들에 넣고, 리플레이 재현이 기록한 빌드와 견준다.
import { execFileSync } from "node:child_process";

export function buildId(): string {
  const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  try {
    return git("rev-parse", "--short=10", "HEAD") + (git("status", "--porcelain") ? "+" : "");
  } catch {
    return "unknown"; // git 없이 받은 소스
  }
}
