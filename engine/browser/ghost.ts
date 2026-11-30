// 최고 기록 고스트 (game.json ghost): 판마다 tag 엔티티의 모습을 씬마다 담고, finish 이벤트까지 가장 빨리 간 판을 씬마다 이 브라우저에 남겨 다음 판에 반투명하게 함께 그린다.
import { asGhost, finishTicks, sampleGhost, withGhost, type Ghost, type GhostTrack } from "../sim/ghost.ts";
import type { GameDef, State } from "../sim/types.ts";
import { framed, gameSaveKeys, store } from "./store.ts";

export interface Ghosts {
  /** 한 틱을 돌린 뒤 부른다: 모습을 담고, finish 이벤트가 났으면 더 빠른 기록일 때 그 씬의 고스트로 남긴다. keep 이 거짓이면 담기만 한다 (공유된 판 보기) */
  tick(state: State, keep: boolean): void;
  /** 새 판 (담던 것을 버린다) */
  clear(): void;
  /** 그리기용 State: 화면에 있는 씬의 고스트를 더한 것 */
  view(state: State): State;
  /** 씬의 남긴 기록 (씬 틱, 없으면 undefined) */
  best(scene: string): number | undefined;
}

export function createGhosts(def: GameDef): Ghosts | undefined {
  const g = def.ghost;
  if (!g) return undefined;
  const keyOf = gameSaveKeys(def.id).ghost;
  const saved = new Map<string, Ghost | null>(); // 씬 → 남긴 고스트 (null = 없음)
  let track: GhostTrack | undefined;
  let done = ""; // finish 가 난 씬 (그 씬을 다시 시작할 때까지 더 담지 않는다)
  const load = (scene: string): Ghost | undefined => {
    if (!saved.has(scene)) {
      let ghost: Ghost | undefined;
      try {
        ghost = asGhost(JSON.parse(store.get(keyOf(scene)) ?? "null"));
      } catch {
        /* 저장 불가 환경·깨진 값은 없는 것으로 */
      }
      saved.set(scene, ghost ?? null);
    }
    return saved.get(scene) ?? undefined;
  };
  return {
    tick(state, keep) {
      if (done && (state.scene !== done || state.sceneTick === 0)) done = "";
      if (done) return;
      // 끝났는지는 담기 전에 본다: 골에 닿은 틱에 결과 씬으로 넘어가면 담던 씬이 이번 틱에 끝난다
      const ticks = finishTicks(state, track, g.finish);
      if (ticks === undefined || !track) return void (track = sampleGhost(state, g.tag, track));
      const ghost = { ...track.ghost, ticks };
      done = ghost.scene;
      track = undefined;
      const old = load(ghost.scene);
      if (!keep || (old && old.ticks <= ghost.ticks)) return;
      saved.set(ghost.scene, ghost);
      if (framed) return; // 격리 틀 안 커뮤니티 게임: 고스트(수십 KB)가 틀이 준 칸을 채워 게임 저장을 밀어내지 않게 이 페이지에서만 쓴다
      try {
        store.set(keyOf(ghost.scene), JSON.stringify(ghost));
      } catch {
        /* 저장 불가 환경·용량 초과: 이 페이지에서만 쓴다 */
      }
    },
    clear() {
      track = undefined;
      done = "";
    },
    view(state) {
      let out = state;
      for (const scene of new Set([state.scene, ...state.below.map((b) => b.scene)])) {
        const ghost = load(scene);
        if (ghost) out = withGhost(def, out, ghost);
      }
      return out;
    },
    best: (scene) => load(scene)?.ticks,
  };
}
