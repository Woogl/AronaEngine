// 옛 게임 id 의 저장 옮기기: 게임 id 를 바꾼 게임(game.json save.from)이 열릴 때 새 id 에 아직 없는 저장(변수·진행 슬롯·키 설정)을 옛 id 에서 복사한다.
// 커뮤니티 게임의 격리 틀은 그 게임 칸만 넘겨주므로 옛 id 의 저장을 읽지 못한다 (샘플 게임용).
import type { GameDef } from "../sim/types.ts";
import { gameSaveKeys, type KeyValueStore } from "./store.ts";

/** 한 게임의 저장 키들 (저장 변수·키 설정·진행 슬롯) */
const saveKeys = (id: string, slots: number) => {
  const k = gameSaveKeys(id);
  return [k.vars, k.keys, ...Array.from({ length: slots }, (_, i) => k.slot(i + 1))];
};

/** save.from 의 옛 id 들(앞쪽이 먼저)에서 새 id 에 아직 없는 저장만 복사한다 (옛 저장은 그대로 둔다). 옮긴 키 수 */
export function migrateSaves(def: GameDef, store: Pick<KeyValueStore, "get" | "set">): number {
  const slots = def.save?.slots ?? 0;
  const to = saveKeys(def.id, slots);
  let moved = 0;
  to.forEach((key, i) => {
    if (store.get(key) !== null) return;
    for (const old of def.save?.from ?? []) {
      const value = store.get(saveKeys(old, slots)[i]);
      if (value === null) continue;
      store.set(key, value);
      moved++;
      return;
    }
  });
  return moved;
}
