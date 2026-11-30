// 타임라인: 한 판의 시작 상태·틱별 입력·띄엄띄엄 둔 상태 사본. 어느 틱으로든 되감고(인스펙터), State 의 값을 고친다 (고친 State 가 새 판의 시작).
import { cloneState, core, fieldCol } from "./ecs.ts";
import { step } from "./world.ts";
import type { GameDef, Scalar, State, SystemRegistry } from "./types.ts";
import { clamp } from "./math.ts";

/** 처음에 상태 사본을 두는 간격 (틱) */
const KEY_EVERY = 60;
/** 상태 사본 수 상한. 넘으면 하나 걸러 버리고 간격을 두 배로 한다 (긴 판도 메모리가 늘지 않게) */
const MAX_KEYS = 64;

export interface Timeline {
  /** 판의 시작 상태 */
  start: State;
  /** 틱별 입력 (i번째 = start 에서 i틱 뒤 상태에 준 입력) */
  inputs: string[][];
  /** keys[i] = (i+1)*every 틱 뒤 상태 */
  keys: State[];
  every: number;
}

export const createTimeline = (start: State): Timeline => ({ start, inputs: [], keys: [], every: KEY_EVERY });

/** 한 틱을 적는다: 준 입력과 그 뒤 상태 (step 은 받은 State 를 고치지 않으므로 사본 없이 그대로 둔다) */
export function record(tl: Timeline, input: string[], after: State) {
  tl.inputs.push(input);
  if (tl.inputs.length % tl.every !== 0) return;
  tl.keys.push(after);
  if (tl.keys.length > MAX_KEYS) {
    tl.keys = tl.keys.filter((_, i) => i % 2 === 1);
    tl.every *= 2;
  }
}

/** n 을 이 판의 틱(0 ~ 적힌 틱 수의 정수)으로 묶는다. 숫자가 아니면 오류 */
export function clampTick(tl: Timeline, n: number): number {
  if (!Number.isFinite(n)) throw new Error(`틱은 숫자여야 한다 (받은 값 ${String(n)})`);
  return clamp(Math.floor(n), 0, tl.inputs.length);
}

/** 시작에서 n틱 뒤 상태 (가까운 사본에서 입력을 다시 돌린다). n 은 0 ~ 적힌 틱 수로 묶는다 */
export function stateAt(tl: Timeline, def: GameDef, systems: SystemRegistry, n: number): State {
  const to = clampTick(tl, n);
  const k = Math.floor(to / tl.every);
  let s = k > 0 ? tl.keys[k - 1] : tl.start;
  for (let i = k * tl.every; i < to; i++) s = step(def, systems, s, tl.inputs[i]);
  return s;
}

/** n틱 뒤의 기록을 버린다 (되감은 자리에서 다시 플레이할 때) */
export function truncate(tl: Timeline, n: number) {
  tl.inputs.length = Math.min(tl.inputs.length, n);
  tl.keys.length = Math.min(tl.keys.length, Math.floor(n / tl.every));
}

/** 엔티티의 코어 값 경로 → 코어 열 이름 */
const CORE_PATHS: Record<string, "x" | "y" | "vx" | "vy" | "w" | "h" | "color" | "sprite" | "facing"> = {
  "pos.x": "x", "pos.y": "y", "vel.x": "vx", "vel.y": "vy", "collider.w": "w", "collider.h": "h", color: "color", sprite: "sprite", facing: "facing",
};

const sameType = (was: unknown, value: Scalar) => typeof was === typeof value && (typeof value !== "number" || Number.isFinite(value));

/** 변수 값을 고친 새 State (받은 State 는 그대로). 없는 변수·다른 타입이면 오류 */
export function withVar(state: State, name: string, value: Scalar): State {
  if (!Object.hasOwn(state.vars, name)) throw new Error(`없는 변수 "${name}" (있는 변수: ${Object.keys(state.vars).join(", ")})`);
  if (!sameType(state.vars[name], value)) throw new Error(`변수 "${name}" 는 ${typeof state.vars[name]} 이다 (받은 값 ${JSON.stringify(value)})`);
  const next = cloneState(state);
  next.vars[name] = value;
  return next;
}

/** 엔티티 값 하나를 고친 새 State (받은 State 는 그대로). path 는 코어 값(pos.x·pos.y·vel.x·vel.y·collider.w·collider.h·color·sprite·facing)이나 "컴포넌트.필드" */
export function withField(state: State, id: number, path: string, value: Scalar): State {
  const next = cloneState(state);
  for (const t of next.ecs.tables) {
    const row = t.ids.indexOf(id);
    if (row < 0) continue;
    const col = Object.hasOwn(CORE_PATHS, path) ? core(t)[CORE_PATHS[path]] : fieldCol(t, path);
    if (!col) throw new Error(`엔티티 #${id} 에 "${path}" 가 없다 (코어 값: ${Object.keys(CORE_PATHS).join("·")}, 컴포넌트: ${t.components.join("·") || "없음"})`);
    // 비어 있는(null) 코어 값은 견줄 값이 없으니 열의 타입으로 본다 (sprite 는 글, facing 은 숫자)
    const was = col[row] ?? (path === "sprite" ? "" : 0);
    if (!sameType(was, value)) throw new Error(`엔티티 #${id} 의 "${path}" 는 ${typeof was} 이다 (받은 값 ${JSON.stringify(value)})`);
    if ((path === "collider.w" || path === "collider.h") && (value as number) <= 0) throw new Error(`"${path}" 는 0 보다 커야 한다 (받은 값 ${JSON.stringify(value)})`);
    (col as { [i: number]: Scalar | null })[row] = value;
    return next;
  }
  throw new Error(`없는 엔티티 #${id}`);
}
