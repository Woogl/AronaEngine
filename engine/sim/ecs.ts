// ECS 저장소: 아키타입 테이블 + SoA(열) 배열. State 안에 그대로 들어가며 JSON 직렬화된다.
// - 같은 컴포넌트 조합을 가진 엔티티는 같은 테이블(아키타입)에 모인다.
// - 테이블은 열(column)마다 배열 하나: 코어 열(x, y, vx, ...) + 컴포넌트 필드 열("health.hp").
// - 엔티티 번호는 재사용하지 않는다 (nextId 증가). 번호 → (테이블, 행) 색인은 State 밖에서 만든다.
// - 테이블 안의 행은 항상 엔티티 번호(= 생성) 순서다 (삭제는 안정적 압축, 이동은 정렬 삽입).
//   테이블끼리의 순서는 아키타입이 만들어진 순서다. 번호 순서가 필요하면 rowsById / ctx.rows.
// AI 가 디버깅할 때는 entities()/dumpState() 로 열을 엔티티별 JSON 으로 다시 묶어 본다.
import { componentFields } from "./components.ts";
import { extendsChain, resolvePrefab } from "./prefabs.ts";
import type { Component, Entity, GameDef, PrefabDef, Scalar, State } from "./types.ts";

export type Cell = Scalar | null;

export interface Table {
  /** 정렬된 컴포넌트 이름을 "+" 로 이은 키 ("" = 컴포넌트 없음) */
  key: string;
  components: string[];
  ids: number[];
  /** 열 이름 → 값 배열 (모두 ids 와 같은 길이) */
  cols: Record<string, Cell[]>;
}

export interface EcsStore {
  tables: Table[];
}

/** 모든 엔티티가 가진 코어 열 */
/**
 * 시스템이 받는 열: 값은 읽고 쓸 수 있지만 행을 더하거나 뺄 수 없다 (push·splice·length 바꾸기 없음).
 * 엔티티 생성·삭제·컴포넌트 추가는 ctx.spawn·destroy·addComponent (명령 버퍼)로만 한다. 타입이 이를 막는다.
 */
export interface Column<T> {
  [i: number]: T;
  readonly length: number;
  [Symbol.iterator](): Iterator<T>;
}

/** 시스템이 보는 테이블 (구조는 읽기 전용, 열 값만 쓰기) */
export interface SystemTable {
  readonly key: string;
  readonly components: readonly string[];
  readonly ids: readonly number[];
  readonly cols: { readonly [col: string]: Column<Cell> };
}

export interface CoreCols {
  readonly prefab: Column<string>;
  readonly x: Column<number>;
  readonly y: Column<number>;
  readonly vx: Column<number>;
  readonly vy: Column<number>;
  readonly w: Column<number>; // 충돌 크기 (rect: 너비/높이, circle: w = 지름)
  readonly h: Column<number>;
  readonly shape: Column<"rect" | "circle">;
  readonly color: Column<string>;
  readonly sprite: Column<string | null>;
  readonly facing: Column<number | null>;
  readonly onGround: Column<boolean | null>;
  readonly animStart: Column<number | null>;
  /** animStart 가 세는 그림: 틱이 끝날 때 sprite 와 다르면 엔진이 sprite 로 맞추고, 애니메이션이면 animStart 를 그 틱으로 (그림을 바꾼 시스템이 무엇이든 처음부터 재생) */
  readonly animSprite: Column<string | null>;
}
const CORE_COLS: readonly (keyof CoreCols)[] = ["prefab", "x", "y", "vx", "vy", "w", "h", "shape", "color", "sprite", "facing", "onGround", "animStart", "animSprite"];

/** 테이블의 코어 열 (타입 있는 배열로) */
export const core = (t: SystemTable) => t.cols as unknown as CoreCols;
/** 컴포넌트 필드 열 ("health.hp"). 테이블에 그 컴포넌트가 없으면 undefined */
export const fieldCol = (t: SystemTable, path: string): Column<Cell> | undefined => (Object.hasOwn(t.cols, path) ? t.cols[path] : undefined);
/** 숫자 필드 열 (검증기가 숫자 필드임을 보장한 경로에만 쓴다) */
export const numCol = (t: SystemTable, path: string) => fieldCol(t, path) as Column<number> | undefined;

const archetypeKey = (components: string[]) => [...components].sort().join("+");

/** 한 행의 초기값. 코어 + 컴포넌트 값 */
export interface RowInit {
  prefab: string;
  core: Omit<{ -readonly [K in keyof CoreCols]: CoreCols[K][number] }, "prefab">;
  components: Record<string, Component>;
}

export function tableFor(store: EcsStore, def: GameDef, components: string[]): Table {
  const key = archetypeKey(components);
  let t = store.tables.find((x) => x.key === key);
  if (!t) {
    const comps = key ? key.split("+") : [];
    const cols: Record<string, Cell[]> = {};
    for (const c of CORE_COLS) cols[c] = [];
    for (const c of comps) for (const f of Object.keys(componentFields(def, c) ?? {})) cols[`${c}.${f}`] = [];
    t = { key, components: comps, ids: [], cols };
    store.tables.push(t);
  }
  return t;
}

/** 행 추가. 새 행 번호를 돌려준다 */
export function pushRow(t: Table, def: GameDef, id: number, init: RowInit): number {
  t.ids.push(id);
  const c = t.cols;
  c.prefab.push(init.prefab);
  for (const k of CORE_COLS) if (k !== "prefab") c[k].push(init.core[k]);
  for (const comp of t.components) {
    const vals = { ...componentFields(def, comp), ...init.components[comp] };
    for (const f of Object.keys(componentFields(def, comp) ?? {})) c[`${comp}.${f}`].push(vals[f] ?? null);
  }
  return t.ids.length - 1;
}

/** 번호 순서를 지키며 행을 끼워 넣는다 (다른 테이블에서 옮겨 온 엔티티용). 새 행 번호를 돌려준다 */
export function insertRow(t: Table, def: GameDef, id: number, init: RowInit): number {
  let lo = 0, hi = t.ids.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (t.ids[mid] < id) lo = mid + 1;
    else hi = mid;
  }
  const end = pushRow(t, def, id, init);
  if (lo === end) return end;
  // 끝에 붙인 값을 lo 자리로 옮긴다 (모든 열을 같은 방식으로)
  t.ids.splice(lo, 0, t.ids.pop()!);
  for (const col of Object.values(t.cols)) col.splice(lo, 0, col.pop()!);
  return lo;
}

/** 여러 테이블의 행을 엔티티 번호(생성) 순서로. 순서가 결과를 바꾸는 시스템(충돌 쌍, 첫 번째 대상)용 */
export function rowsById(tables: Table[]): { t: Table; row: number }[] {
  const out: { t: Table; row: number }[] = [];
  for (const t of tables) for (let row = 0; row < t.ids.length; row++) out.push({ t, row });
  if (tables.length > 1) out.sort((a, b) => a.t.ids[a.row] - b.t.ids[b.row]);
  return out;
}

/** 행 하나의 모든 값을 RowInit 으로 읽는다 (테이블 이동용) */
export function readRow(t: Table, row: number): RowInit {
  const c = core(t);
  const components: Record<string, Component> = {};
  for (const comp of t.components) components[comp] = {};
  for (const [col, arr] of Object.entries(t.cols)) {
    const dot = col.indexOf(".");
    if (dot < 0) continue;
    const v = arr[row];
    if (v !== null) components[col.slice(0, dot)][col.slice(dot + 1)] = v;
  }
  return {
    prefab: c.prefab[row],
    core: { x: c.x[row], y: c.y[row], vx: c.vx[row], vy: c.vy[row], w: c.w[row], h: c.h[row], shape: c.shape[row], color: c.color[row], sprite: c.sprite[row], facing: c.facing[row], onGround: c.onGround[row], animStart: c.animStart[row], animSprite: c.animSprite[row] },
    components,
  };
}

/** dead 에 든 id 의 행을 지운다 (남은 행의 순서 유지). 지운 행 수를 돌려준다 */
export function compact(t: Table, dead: ReadonlySet<number>): number {
  let w = 0;
  const n = t.ids.length;
  const cols = Object.values(t.cols);
  for (let r = 0; r < n; r++) {
    if (dead.has(t.ids[r])) continue;
    if (w !== r) {
      t.ids[w] = t.ids[r];
      for (const a of cols) a[w] = a[r];
    }
    w++;
  }
  t.ids.length = w;
  for (const a of cols) a.length = w;
  return n - w;
}

/** 읽기 쉬운 엔티티 객체 (복사본). 디버깅·봇·테스트용 (그리기는 열을 바로 읽는다: draw.ts) */
export const viewRow = (t: Table, row: number): Entity => viewInit(t.ids[row], readRow(t, row));

/** 행 초기값 → 읽기 쉬운 엔티티 객체 */
export function viewInit(id: number, r: RowInit): Entity {
  const k = r.core;
  return {
    id,
    prefab: r.prefab,
    components: structuredClone(r.components),
    pos: { x: k.x, y: k.y },
    vel: { x: k.vx, y: k.vy },
    collider: { shape: k.shape, w: k.w, h: k.h },
    color: k.color,
    ...(k.sprite !== null ? { sprite: k.sprite } : {}),
    ...(k.facing !== null ? { facing: k.facing } : {}),
    ...(k.onGround !== null ? { onGround: k.onGround } : {}),
    ...(k.animStart !== null ? { animStart: k.animStart } : {}),
  };
}

/** 모든 엔티티를 생성 순서(id)대로 읽기 쉬운 객체로 */
export function entities(state: Pick<State, "ecs">): Entity[] {
  const out: Entity[] = [];
  for (const t of state.ecs.tables) for (let r = 0; r < t.ids.length; r++) out.push(viewRow(t, r));
  return out.sort((a, b) => a.id - b.id);
}

/** 이 컴포넌트를 가진 엔티티들 (id 순). 봇·테스트용 */
export function entitiesWith(state: Pick<State, "ecs">, component: string): Entity[] {
  const out: Entity[] = [];
  // 그 컴포넌트가 있는 테이블만 읽는다 (엔티티가 많은 월드에서 봇이 매 틱 불러도 싸게)
  for (const t of state.ecs.tables) if (t.components.includes(component)) for (let r = 0; r < t.ids.length; r++) out.push(viewRow(t, r));
  return out.sort((a, b) => a.id - b.id);
}

export const entityCount = (state: Pick<State, "ecs">) => state.ecs.tables.reduce((n, t) => n + t.ids.length, 0);

/** AI 디버깅용 덤프: 저장소 대신 엔티티별 JSON. __engine.dump(), npm run sim -- --dump */
export function dumpState(state: State, def?: GameDef) {
  return {
    tick: state.tick,
    scene: state.scene,
    below: state.below.map((b) => b.scene), // 아래에 깔려 멈춘 씬 (맨 아래부터). entities 는 현재 씬 것만
    status: state.status,
    vars: state.vars,
    players: state.players.map((p) => p.vars), // 플레이어별 값 ([0] 이 1번)
    touching: state.touching, // overlap 진입·이탈이 기억하는 지난 틱 겹친 쌍
    archetypes: state.ecs.tables.map((t) => ({ components: t.components, count: t.ids.length })),
    entities: entities(state),
    // extends 를 쓰는 프리팹은 상속이 풀린 최종 값 (어디서 이어받았는지 from 과 함께)
    ...(def ? { prefabs: resolvedPrefabs(def) } : {}),
  };
}

function resolvedPrefabs(def: GameDef) {
  const out: Record<string, { from: string[] } & PrefabDef> = {};
  for (const name of Object.keys(def.prefabs ?? {})) {
    if (def.prefabs[name].extends === undefined) continue;
    const { chain } = extendsChain(def, name);
    const p = resolvePrefab(def, name);
    if (p) out[name] = { from: chain.slice(1), ...p };
  }
  return out;
}

/** 읽기 쉬운 엔티티 객체를 저장소에 넣는다 (테스트·도구용. 시뮬레이션은 ctx.spawn 을 쓴다) */
export function insertEntity(state: Pick<State, "ecs" | "nextId">, def: GameDef, e: Entity) {
  const init: RowInit = {
    prefab: e.prefab,
    core: {
      x: e.pos.x,
      y: e.pos.y,
      vx: e.vel.x,
      vy: e.vel.y,
      w: e.collider.w,
      h: e.collider.h,
      shape: e.collider.shape,
      color: e.color,
      sprite: e.sprite ?? null,
      facing: e.facing ?? null,
      onGround: e.onGround ?? null,
      animStart: e.animStart ?? null,
      animSprite: e.sprite ?? null, // 넣은 그림은 animStart 그대로 (다음 틱 끝에 다시 시작하지 않게)
    },
    components: structuredClone(e.components),
  };
  insertRow(tableFor(state.ecs, def, Object.keys(e.components)), def, e.id, init); // 행은 늘 번호 순 (step 의 번호 찾기가 기댄다)
  state.nextId = Math.max(state.nextId, e.id + 1);
}

/**
 * State 복사 (step 이 입력 State 를 바꾸지 않게). structuredClone 보다 훨씬 빠르다: 열은 숫자·문자열 배열이라 slice 로 충분하다.
 * State 의 모양(types.ts)이 바뀌면 여기도 맞춘다 (ecs.test.ts 가 structuredClone 과 결과를 비교한다).
 */
export function cloneState(s: State): State {
  return {
    ...s,
    vars: { ...s.vars },
    players: s.players.map((p) => ({ vars: { ...p.vars } })),
    camera: { ...s.camera },
    events: s.events.map((e) => ({ ...e })),
    touching: cloneTouching(s.touching),
    ecs: cloneStore(s.ecs),
    saves: s.saves.map((v) => (v ? { ...v } : null)),
    below: s.below.slice(), // 멈춘 씬은 내릴 때까지 아무도 고치지 않으므로 함께 쓴다 (step 은 꺼낼 때 복사한다)
  };
}

export const cloneTouching = (t: State["touching"]): State["touching"] => Object.fromEntries(Object.entries(t).map(([k, v]) => [k, v.slice()]));

export function cloneStore(ecs: EcsStore): EcsStore {
  return {
    tables: ecs.tables.map((t) => {
      const cols: Record<string, Cell[]> = {};
      for (const k in t.cols) cols[k] = t.cols[k].slice();
      return { key: t.key, components: t.components.slice(), ids: t.ids.slice(), cols };
    }),
  };
}
