// 플레이 기록(리플레이 파일): 사람이 한 판들의 입력을 같은 입력이 이어지는 구간으로 줄여 담는다. 브라우저가 기록하고 `npm run sim -- <game> --replay` 가 재현한다.
import { createState, step } from "./world.ts";
import type { GameDef, State, SystemRegistry, Vars } from "./types.ts";

/** 한 판. runs 는 [이어진 틱 수, ...그 틱들의 액션] 묶음 (틱별 입력 배열을 줄인 것) */
export interface PlayRound {
  build: string; // 기록한 빌드(커밋). 다른 빌드에서는 같은 결과가 나오지 않을 수 있다
  seed: number;
  saved?: Vars; // 시작 시 저장 데이터 (def.save)
  slots?: (Vars | null)[]; // 시작 시 진행 저장 슬롯 요약 (state.saves, 모두 빈 슬롯이면 없다)
  /** 값을 고친 판(인스펙터·__engine.setVar·setField)과 진행 저장을 불러온 판의 시작 상태. 있으면 seed·saved 대신 여기서 시작한다 */
  start?: State;
  runs: [number, ...string[]][];
  hash: string; // 기록을 남길 때의 State 해시 (재현 확인)
}

/** 리플레이 파일 하나: 한 게임의 판들 (오래된 판부터, 마지막이 가장 최근) */
export interface PlayLog {
  game: string;
  rounds: PlayRound[];
}

/** 브라우저 localStorage 에 게임의 PlayLog 를 두는 키 = 이 머리말 + 게임 id (engine/browser/browser.ts 가 쌓고, __engine.exportReplay() 로 꺼낸다) */
export const PLAY_LOG_PREFIX = "arona-plays:";

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** 틱별 입력 → 구간 묶음 */
export function packInputs(inputs: readonly (readonly string[])[]): PlayRound["runs"] {
  const runs: PlayRound["runs"] = [];
  for (const actions of inputs) {
    const last = runs.at(-1);
    if (last && same(last.slice(1) as string[], actions)) last[0]++;
    else runs.push([1, ...actions]);
  }
  return runs;
}

/** 구간 묶음 → 틱별 입력 */
export function unpackRuns(runs: PlayRound["runs"]): string[][] {
  const inputs: string[][] = [];
  for (const [n, ...actions] of runs) for (let i = 0; i < n; i++) inputs.push([...actions]);
  return inputs;
}

/** 시작 상태(start)를 가진 판을 이만큼만 남긴다 (State 하나가 수십만 글자일 수 있어 글자 수 상한과 따로 센다) */
const MAX_EDITED_ROUNDS = 2;

/** 새 판을 더한 기록. 글자 수가 maxChars 를 넘으면 오래된 판부터 버린다 (새 판 하나는 남긴다).
 *  값을 고친 판의 시작 상태(start)는 글자 수에 넣지 않는다 (큰 State 하나가 그 앞의 판들을 밀어내지 않게): 대신 그런 판은 최근 MAX_EDITED_ROUNDS 개만 남긴다 */
export function addRound(log: PlayLog, round: PlayRound, maxChars: number): PlayLog {
  let rounds = [...log.rounds, round];
  const edited = rounds.filter((r) => r.start).slice(-MAX_EDITED_ROUNDS);
  rounds = rounds.filter((r) => !r.start || edited.includes(r));
  const size = () => JSON.stringify(rounds.map((r) => ({ ...r, start: undefined }))).length;
  while (rounds.length > 1 && size() > maxChars) rounds.shift();
  return { game: log.game, rounds };
}

/** State 의 큰 뼈대가 있는지만 본다 (리플레이의 start) */
const isState = (v: unknown) => {
  if (typeof v !== "object" || v === null) return false;
  const { tick, scene, vars, ecs, below } = v as Record<string, unknown>;
  return typeof tick === "number" && typeof scene === "string" && typeof vars === "object" && vars !== null && typeof ecs === "object" && ecs !== null && Array.isArray(below);
};

/** 읽어 온 JSON 이 PlayLog 꼴이면 돌려준다 (아니면 undefined) */
export function asPlayLog(v: unknown): PlayLog | undefined {
  if (typeof v !== "object" || v === null) return undefined;
  const { game, rounds } = v as { game?: unknown; rounds?: unknown };
  if (typeof game !== "string" || !Array.isArray(rounds)) return undefined;
  const ok = rounds.every((r: unknown) => {
    if (typeof r !== "object" || r === null) return false;
    const { build, seed, runs, hash, start, slots } = r as Record<string, unknown>;
    return (start === undefined || isState(start)) && (slots === undefined || (Array.isArray(slots) && slots.every((v: unknown) => typeof v === "object" && !Array.isArray(v)))) && typeof build === "string" && typeof seed === "number" && typeof hash === "string" && Array.isArray(runs) &&
      runs.every((u: unknown) => Array.isArray(u) && Number.isInteger(u[0]) && u[0] > 0 && u.slice(1).every((a: unknown) => typeof a === "string"));
  });
  return ok ? { game, rounds: rounds as PlayRound[] } : undefined;
}

/** 기록한 판을 브라우저와 똑같이 다시 돌린 끝 상태 (판이 끝난(won·lost) 뒤의 입력은 브라우저처럼 버린다) */
export function replayRound(def: GameDef, systems: SystemRegistry, round: PlayRound): State {
  // 진행 저장이 생기기 전에 기록한 시작 상태에는 saves 가 없다
  let state = round.start ? { ...round.start, saves: round.start.saves ?? [] } : createState(def, round.seed, round.saved, round.slots); // step 은 받은 State 를 고치지 않는다
  for (const input of unpackRuns(round.runs)) {
    if (state.status !== "playing") break;
    state = step(def, systems, state, input);
  }
  return state;
}
