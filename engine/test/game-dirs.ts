// 게임 폴더가 있는 곳: games/<id>/ (샘플 게임, 엔진의 얼굴), community/<id>/ (다른 사람이 PR 로 올린 커뮤니티 게임), games-local/<id>/ (로컬 전용: 라이선스상 공개할 수 없는 에셋을 쓰는 게임. .gitignore 라 저장소·CI·Pages 에 없고 커밋되면 CI 가 실패한다). 세 곳의 폴더 구조는 같고 id 는 겹치지 않는다.
// 도구(tools/)와 계약 테스트가 게임 id 로 폴더를 찾을 때 이 파일 하나만 쓴다.
import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

/** 게임 폴더를 두는 최상위 폴더 (샘플 → 커뮤니티 → 로컬 전용 순서. 게임 목록도 이 순서로 칸을 나눈다) */
export const GAME_ROOTS = ["games", "community", "games-local"] as const;
export type GameRoot = (typeof GAME_ROOTS)[number];

export interface GameFolder {
  id: string;
  root: GameRoot;
  /** `<root>/<id>` (base 를 주면 그 아래 경로) */
  dir: string;
}

/** 모든 게임 폴더 (game.json 이 있는 폴더만, 최상위 폴더 순서 → id 순). base 는 저장소 루트 (기본: 지금 폴더) */
export function gameFolders(base = ".", roots: readonly GameRoot[] = GAME_ROOTS): GameFolder[] {
  return roots.flatMap((root) => {
    const top = join(base, root);
    if (!existsSync(top)) return [];
    return readdirSync(top)
      .sort()
      .filter((id) => statSync(join(top, id)).isDirectory() && existsSync(join(top, id, "game.json")))
      .map((id) => ({ id, root, dir: base === "." ? `${root}/${id}` : join(top, id) }));
  });
}

/** 게임 id 의 폴더. 없으면 undefined */
export function gameFolder(id: string, base = "."): GameFolder | undefined {
  return gameFolders(base).find((g) => g.id === id);
}
