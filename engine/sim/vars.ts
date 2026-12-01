// 전역 값(vars)·플레이어별 값 읽기: 엔진·모듈이 숫자 변수를 이름으로 읽는다 (게임 코드는 components.gen.ts 의 vars(ctx.game) 로 타입이 붙은 채 읽고 쓴다).
import type { State, Vars } from "./types.ts";

/** 숫자 변수의 값 (없거나 숫자가 아니면 fallback) */
export function numVar(vars: Vars, name: string, fallback = 0): number {
  const v = vars[name];
  return typeof v === "number" ? v : fallback;
}

/** name 이 든 값: 전역에 있으면 전역, 아니면 n번 플레이어의 (playerVars 시스템) */
export function varsOf(state: Pick<State, "vars" | "players">, name: string, n = 1): Vars {
  return Object.hasOwn(state.vars, name) ? state.vars : (state.players[n - 1]?.vars ?? state.vars);
}
