// 헤드리스 러너: 브라우저 없이 게임을 끝까지 돌린다. AI의 자동 플레이테스트/회귀 테스트의 핵심.
import { findPath, navMesh } from "./nav.ts";
import { applySaves, memorySaves } from "./save.ts";
import { createState, hashState, sceneDef, step } from "./world.ts";
import type { GameDef, GameEvent, State, SystemRegistry, Vars, Vec } from "./types.ts";

/** 봇 정책: 현재 상태를 보고 이번 틱에 누를 액션들을 반환. 반드시 결정론적이어야 한다. def 는 현재 씬이 적용된 정의 */
export type Policy = (state: State, def: GameDef) => string[];

/** 봇용 길 찾기: 시스템의 ctx.path 와 같은 길 (def 는 Policy 가 받은 정의, 그 씬의 nav 로) */
export const botPath = (def: GameDef, from: Vec, to: Vec): Vec[] => findPath(navMesh(def), from, to);

export interface Replay {
  seed: number;
  inputs: string[][]; // 틱별 액션 ("@x,y" 는 포인터 위치, "~x,y" 는 아날로그 스틱)
  saved?: Vars; // 시작 시 저장 데이터 (def.save)
}

export interface RunResult {
  status: State["status"];
  ticks: number;
  vars: Vars;
  hash: string;
  events: GameEvent[];
  replay: Replay;
  final: State;
}

export function runHeadless(
  def: GameDef,
  systems: SystemRegistry,
  opts: { seed: number; maxTicks: number; policy?: Policy; inputs?: string[][]; saved?: Vars; onTick?: (state: State) => void },
): RunResult {
  let state = createState(def, opts.seed, opts.saved);
  const events: GameEvent[] = [];
  const inputs: string[][] = [];
  const saves = memorySaves(); // 진행 저장은 이 판 안에서만 남는다 (같은 입력이면 같은 결과)
  const result = (s: State) => def.scenes?.[s.scene]?.result; // 결과 화면 씬에 들어가면 판 종료
  // 돌린 틱 수는 입력 수로 센다 (진행 저장을 불러오면 state.tick 이 저장한 때로 돌아간다)
  while (state.status === "playing" && !result(state) && inputs.length < opts.maxTicks) {
    const input = opts.inputs ? (opts.inputs[inputs.length] ?? []) : (opts.policy?.(state, sceneDef(def, state.scene)) ?? []);
    inputs.push(input);
    state = step(def, systems, state, input);
    events.push(...state.events);
    state = applySaves(def, state, saves);
    opts.onTick?.(state);
  }
  return {
    status: result(state) ?? state.status,
    ticks: inputs.length,
    vars: state.vars,
    hash: hashState(state),
    events,
    replay: { seed: opts.seed, inputs, ...(opts.saved ? { saved: opts.saved } : {}) },
    final: state,
  };
}
