// 옛 게임 id 의 저장 옮기기: 게임 id 를 바꾼 게임(game.json save.from)이 처음 열릴 때 옛 id 의 저장(변수·진행 슬롯·키 설정)을 새 id 로 복사한다.
import type { GameDef } from "../sim/types.ts";

/** localStorage 중 옮기기에 쓰는 부분 (테스트는 가짜 저장소를 넘긴다) */
export type SaveStorage = Pick<Storage, "getItem" | "setItem">;

/** 한 게임의 저장 키 꼬리: 저장 변수(""), 키 설정(":keys"), 진행 슬롯(":slot<n>") */
const suffixes = (def: GameDef) => ["", ":keys", ...Array.from({ length: def.save?.slots ?? 0 }, (_, i) => `:slot${i + 1}`)];

/** save.from 의 옛 id 들(앞쪽이 먼저)에서 새 id 에 아직 없는 저장만 복사한다 (옛 저장은 그대로 둔다. 새 id 에 이미 있으면 건드리지 않는다). 옮긴 키 수 */
export function migrateSaves(def: GameDef, store: SaveStorage): number {
  let moved = 0;
  for (const tail of suffixes(def)) {
    const to = `arona:${def.id}${tail}`;
    if (store.getItem(to) !== null) continue;
    for (const old of def.save?.from ?? []) {
      const value = store.getItem(`arona:${old}${tail}`);
      if (value === null) continue;
      store.setItem(to, value);
      moved++;
      break;
    }
  }
  return moved;
}
