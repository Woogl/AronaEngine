// 게임 폴더 위치: 공개 게임 games/ 와 로컬 전용 게임 games-local/ (.gitignore. 라이선스상 공개 저장소·Pages 에 올릴 수 없는 에셋을 쓰는 게임). 개발 서버·빌드·썸네일·조립·sim 이 둘 다 읽는다
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

/** 게임을 찾는 뿌리 폴더 (앞이 먼저). games-local 은 저장소에 없고, 커밋되면 CI 가 실패한다 */
export const GAME_ROOTS = ["games", "games-local"];

/** 있는 뿌리 폴더만 */
export const gameRoots = (): string[] => GAME_ROOTS.filter((r) => existsSync(r));

/** 게임 id 의 폴더 ("games/<id>" 또는 "games-local/<id>"). 어디에도 없으면 games/<id> */
export function gameDir(id: string): string {
  return gameRoots().map((r) => `${r}/${id}`).find((d) => existsSync(join(d, "game.json"))) ?? `games/${id}`;
}

/** file 이 있는 게임 id (뿌리 순서, 뿌리 안에서는 이름 순) */
export function gameIds(file = "game.json"): string[] {
  return gameRoots().flatMap((r) => readdirSync(r).sort().filter((g) => existsSync(join(r, g, file))));
}
