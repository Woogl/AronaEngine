// 경고: 실패시키지는 않지만 한 번 볼 만한 것 (안 쓰이는 컴포넌트, UI 감사, 스모크의 입력 반응 등).
// 검사마다 dist/warnings/<이름>.txt 에 한 줄씩 남기고, npm run verify 가 시작할 때 비우고 끝에 모아 보여 준다.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const WARNINGS_DIR = fileURLToPath(new URL("../../dist/warnings/", import.meta.url));

/** name 의 경고를 lines 로 바꿔 둔다 (빈 목록이면 지운다). 콘솔에도 찍는다 */
export function warn(name: string, lines: readonly string[]): void {
  const file = join(WARNINGS_DIR, `${name}.txt`);
  if (!lines.length) return void rmSync(file, { force: true });
  mkdirSync(WARNINGS_DIR, { recursive: true });
  writeFileSync(file, lines.map((l) => `${l}\n`).join(""));
  for (const l of lines) console.warn(`경고: ${l}`);
}

/** 남아 있는 경고 전부 (파일 이름 순) */
export function readWarnings(): string[] {
  if (!existsSync(WARNINGS_DIR)) return [];
  return readdirSync(WARNINGS_DIR)
    .filter((f) => f.endsWith(".txt"))
    .sort()
    .flatMap((f) => readFileSync(join(WARNINGS_DIR, f), "utf8").split("\n").filter(Boolean));
}

export function clearWarnings(): void {
  rmSync(WARNINGS_DIR, { recursive: true, force: true });
}
