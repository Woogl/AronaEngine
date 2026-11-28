// 헤드리스 러너: 브라우저 없이 게임을 끝까지 돌린다. AI의 자동 플레이테스트/회귀 테스트의 핵심.
import { createState, hashState, sceneDef, step } from "./world.ts";
import type { GameDef, GameEvent, State, SystemRegistry } from "./types.ts";

/** 봇 정책: 현재 상태를 보고 이번 틱에 누를 액션들을 반환. 반드시 결정론적이어야 한다. def 는 현재 씬이 적용된 정의 */
export type Policy = (state: State, def: GameDef) => string[];

export interface Replay {
  game: string;
  seed: number;
  inputs: string[][]; // 틱별 액션 ("@x,y" 는 포인터 위치)
  saved?: Record<string, number>; // 시작 시 저장 데이터 (def.save)
}

export interface RunResult {
  status: State["status"];
  ticks: number;
  vars: Record<string, number>;
  hash: string;
  events: GameEvent[];
  replay: Replay;
  final: State;
}

export function runHeadless(
  def: GameDef,
  systems: SystemRegistry,
  opts: { seed: number; maxTicks: number; policy?: Policy; inputs?: string[][]; saved?: Record<string, number> },
): RunResult {
  let state = createState(def, opts.seed, opts.saved);
  const events: GameEvent[] = [];
  const inputs: string[][] = [];
  const result = (s: State) => def.scenes?.[s.scene]?.result; // 결과 화면 씬에 들어가면 판 종료
  while (state.status === "playing" && !result(state) && state.tick < opts.maxTicks) {
    const input = opts.inputs ? (opts.inputs[state.tick] ?? []) : (opts.policy?.(state, sceneDef(def, state.scene)) ?? []);
    inputs.push(input);
    state = step(def, systems, state, input);
    events.push(...state.events);
  }
  return {
    status: result(state) ?? state.status,
    ticks: state.tick,
    vars: state.vars,
    hash: hashState(state),
    events,
    replay: { game: def.id, seed: opts.seed, inputs, ...(opts.saved ? { saved: opts.saved } : {}) },
    final: state,
  };
}
