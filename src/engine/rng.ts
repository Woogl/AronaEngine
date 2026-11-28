// 결정론 난수 (mulberry32). 상태가 State.rng 에 있어 스냅샷·리플레이에서 이어진다.
import type { Rng, State } from "./types.ts";

// mulberry32. 상태를 State.rng에 저장하므로 스냅샷에서 이어서 재현된다.
// 게임 코드에서 JS 내장 난수 금지 — 반드시 ctx.rng 사용.
export function createRng(state: State): Rng {
  const next = () => {
    let t = (state.rng = (state.rng + 0x6d2b79f5) | 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (min, max) => min + Math.floor(next() * (max - min + 1)),
    range: (min, max) => min + next() * (max - min),
  };
}
