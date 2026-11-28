// 전역 값(vars) 읽기: 엔진·모듈이 숫자 변수를 이름으로 읽는다 (게임 코드는 components.gen.ts 의 vars(ctx.game) 로 타입이 붙은 채 읽고 쓴다).
import type { Vars } from "./types.ts";

/** 숫자 변수의 값. 없거나 숫자가 아니면 fallback (검증기가 숫자가 필요한 자리에는 숫자 변수만 받는다) */
export function numVar(vars: Vars, name: string, fallback = 0): number {
  const v = vars[name];
  return typeof v === "number" ? v : fallback;
}
