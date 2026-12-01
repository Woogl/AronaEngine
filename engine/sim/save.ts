// 진행 저장: 판 전체(State)를 슬롯에 담을 저장 데이터로 만들고, 꺼낼 때 지금 게임 정의에 맞춰 State 로 되돌린다. step 을 부른 쪽이 applySaves 로 저장소(SaveStore)에 잇는다.
// - 시뮬레이션(step)은 저장소를 모른다: ctx.save·ctx.load 는 슬롯 요약(state.saves)과 "save"·"load" 이벤트만 남기고, 담고 꺼내는 일은 applySaves 가 한다 (브라우저는 localStorage, 헤드리스·테스트는 memorySaves).
// - 옛 저장: 엔진이 State 모양을 바꾸면 SAVE_FORMAT 을 올리고 SAVE_MIGRATIONS 로 올린다. 게임이 바뀐 것은 읽을 때 지금 정의에 맞춘다 (없어진 컴포넌트·필드·변수는 버리고, 새로 생긴 것은 기본값,
//   없어진 프리팹의 엔티티는 뺀다). 그렇게 맞출 수 없는 변경(씬이 없어짐, 값의 뜻이 바뀜)은 게임이 save.version 을 올려 옛 저장을 빈 슬롯으로 만든다.
import { componentFields } from "./components.ts";
import { insertRow, tableFor, type EcsStore, type RowInit } from "./ecs.ts";
import { resolvePrefab } from "./prefabs.ts";
import { streamPlan } from "./stream.ts";
import { sceneBgm, sceneDef, settle } from "./world.ts";
import type { Camera, Component, GameDef, Scalar, SceneBelow, State, Status, Vars } from "./types.ts";

/** 저장 데이터 형식 버전 = 담긴 State 의 모양. State·SceneBelow·Table 의 모양(types.ts·ecs.ts)을 바꾸는 PR 이 1 올리고 SAVE_MIGRATIONS 에 그 전 버전에서 올리는 함수를 더한다 */
export const SAVE_FORMAT = 2;

/** 진행 저장 슬롯 수 상한 (game.json save.slots) */
export const MAX_SAVE_SLOTS = 9;

/** 담긴 State(JSON 그대로)를 한 버전 올린다. 받은 객체를 고쳐도 된다 */
export type SaveMigration = (state: Record<string, unknown>) => Record<string, unknown>;

/** 버전 N → N+1 로 올리는 함수 (키 = N) */
export const SAVE_MIGRATIONS: Readonly<Record<number, SaveMigration>> = {
  1: (state) => state, // 2: State·SceneBelow 에 stream 이 생겼다 (월드 스트리밍 씬에만 있다. 옛 저장에는 없어서, 그 씬이 이제 스트리밍을 쓰면 fitState 가 빈 슬롯으로 본다)
};

/** SAVE_FORMAT 이 담는 State·SceneBelow 의 필드 이름. 테스트가 실제 State 와 견준다: 달라졌으면 SAVE_FORMAT 을 올리고 마이그레이션을 더한 뒤 여기와 fitState 를 맞춘다 */
export const STATE_KEYS = ["tick", "scene", "sceneTick", "below", "camera", "seed", "rng", "nextId", "status", "vars", "players", "ecs", "events", "held", "touching", "saves", "music", "stream"] as const;
export const BELOW_KEYS = ["scene", "sceneTick", "camera", "ecs", "touching", "held", "stream"] as const;

/** 슬롯 하나에 담기는 것 */
export interface SaveData {
  format: number; // SAVE_FORMAT
  game: string; // 게임 id
  version: number; // 게임의 save.version (기본 1)
  /** 저장한 판. 이번 틱 이벤트·눌린 키·슬롯 요약은 비운다 (불러올 때의 것을 쓴다) */
  state: State;
}

/** 슬롯 저장소 (슬롯은 1부터). read 는 담긴 것 그대로 (없으면 undefined, 깨진 값이어도 된다: 읽는 쪽이 확인한다) */
export interface SaveStore {
  read(slot: number): unknown;
  write(slot: number, data: SaveData): void;
}

/** 메모리 저장소 (헤드리스·테스트). copy 는 지금 담긴 것을 가진 새 저장소 */
export interface MemorySaves extends SaveStore {
  copy(): MemorySaves;
}

export function memorySaves(from: ReadonlyMap<number, SaveData> = new Map()): MemorySaves {
  const slots = new Map(from);
  return { read: (slot) => slots.get(slot), write: (slot, data) => void slots.set(slot, data), copy: () => memorySaves(slots) };
}

const saveVersion = (def: GameDef) => def.save?.version ?? 1;

/** 지금 판을 저장 데이터로 (State 는 바뀌지 않는 값이라 복사하지 않는다) */
export function saveData(def: GameDef, state: State): SaveData {
  return { format: SAVE_FORMAT, game: def.id, version: saveVersion(def), state: { ...state, events: [], held: [], saves: [] } };
}

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isCount = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0;
const isScalar = (v: unknown): v is Scalar => typeof v === "string" || typeof v === "boolean" || isNum(v);
const isStrings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");

/** 저장된 값들 중 지금도 있는 이름·같은 타입인 것만 base 위에 덮는다 */
function fitVars(raw: unknown, base: Vars, types: ReadonlyMap<string, string>): Vars | undefined {
  if (!isRec(raw)) return undefined;
  const out = { ...base };
  for (const [k, v] of Object.entries(raw)) if (isScalar(v) && types.get(k) === typeof v) out[k] = v;
  return out;
}

/** 변수 이름 → 타입 (처음 값의 타입. 씬에만 있는 변수도 센다) */
function varTypes(base: Vars | undefined, scenes: (Vars | undefined)[]): Map<string, string> {
  const types = new Map<string, string>();
  for (const vars of [base, ...scenes]) for (const [k, v] of Object.entries(vars ?? {})) if (!types.has(k)) types.set(k, typeof v);
  return types;
}

function fitCamera(raw: unknown): Camera | undefined {
  if (!isRec(raw) || !isNum(raw.x) || !isNum(raw.y) || !isNum(raw.zoom) || raw.zoom <= 0) return undefined;
  const look = raw.look, room = raw.room;
  if (room !== undefined && !isCount(room)) return undefined;
  const cam: Camera = { x: raw.x, y: raw.y, zoom: raw.zoom, ...(room === undefined ? {} : { room }) };
  // camera.perPlayer: 2번부터의 카메라
  let others: Camera[] | undefined;
  if (raw.players !== undefined) {
    if (!Array.isArray(raw.players)) return undefined;
    others = [];
    for (const o of raw.players as unknown[]) {
      const c = fitCamera(o);
      if (!c) return undefined;
      others.push(c);
    }
  }
  const more = others ? { players: others } : {};
  if (look === undefined) return { ...cam, ...more };
  if (!isRec(look) || !isNum(look.x) || !isNum(look.y) || !isNum(look.z)) return undefined;
  const reach = raw.reach;
  if (reach !== undefined && (!isNum(reach) || reach < 0)) return undefined;
  return { ...cam, look: { x: look.x, y: look.y, z: look.z }, ...(reach === undefined ? {} : { reach }), ...more };
}

function fitTouching(raw: unknown): State["touching"] | undefined {
  if (!isRec(raw)) return undefined;
  const out: State["touching"] = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!Array.isArray(v) || !v.every(isCount)) return undefined;
    out[k] = v.slice();
  }
  return out;
}

/** 저장된 스트리밍 기억을 지금 정의(씬이 적용된 것)에 맞춘다. 스트리밍 씬이 아니면 기억 없음 ({}).
 *  맞출 수 없으면 undefined (그대로 이으면 같은 것이 둘 생기거나 빠진다): 저장한 때와 지금 중 한쪽만 스트리밍을 쓰거나, 엔티티의 항목 번호가 지금 배치에서 다른 프리팹을 가리킬 때.
 *  같은 프리팹끼리 번호가 밀린 것까지는 알 수 없다 (배치를 바꾸면 게임이 save.version 을 올린다) */
function fitStream(def: GameDef, raw: unknown, ecs: EcsStore): { stream?: State["stream"] } | undefined {
  const tagged = ecs.tables.some((t) => Object.hasOwn(t.cols, "streamed.entry"));
  if (!def.stream) return raw === undefined && !tagged ? {} : undefined; // 스트리밍을 쓰던 때의 저장: 올라와 있던 것만 담겨 있어 이을 수 없다
  if (!isRec(raw) || !Array.isArray(raw.gone)) return undefined;
  const entries = streamPlan(def).entries;
  for (const t of ecs.tables) {
    const entry = t.cols["streamed.entry"], prefab = t.cols.prefab;
    if (entry) for (let r = 0; r < t.ids.length; r++) if (entries[Number(entry[r])]?.prefab !== prefab[r]) return undefined;
  }
  return { stream: { gone: [...new Set(raw.gone.filter((e): e is number => isCount(e) && e < entries.length))].sort((a, b) => a - b) } };
}

/** 저장된 테이블들을 지금 정의의 열로 다시 짠다. ids 에는 남은 엔티티 번호를 더한다 */
function fitStore(def: GameDef, raw: unknown, ids: Set<number>): EcsStore | undefined {
  if (!isRec(raw) || !Array.isArray(raw.tables)) return undefined;
  const store: EcsStore = { tables: [] };
  for (const t of raw.tables as unknown[]) {
    if (!isRec(t) || !isStrings(t.components) || new Set(t.components).size !== t.components.length || !Array.isArray(t.ids) || !isRec(t.cols)) return undefined;
    const cols = t.cols;
    const n = t.ids.length;
    if (!Object.values(cols).every((c) => Array.isArray(c) && c.length === n)) return undefined;
    const cell = (col: string, r: number): unknown => (Object.hasOwn(cols, col) ? (cols[col] as unknown[])[r] : undefined);
    const comps = t.components.filter((c) => componentFields(def, c) !== undefined); // 없어진 컴포넌트는 뗀다
    let last = 0; // 행은 번호 순이어야 한다 (step 의 번호 찾기가 기댄다)
    for (let r = 0; r < n; r++) {
      const id: unknown = t.ids[r];
      if (!isCount(id) || id <= last || ids.has(id)) return undefined;
      last = id;
      const prefab = cell("prefab", r);
      if (typeof prefab !== "string") return undefined;
      const p = resolvePrefab(def, prefab);
      if (!p) continue; // 없어진 프리팹의 엔티티는 뺀다
      const [x, y, vx, vy, w, h, shape, color] = ["x", "y", "vx", "vy", "w", "h", "shape", "color"].map((k) => cell(k, r));
      const [sprite, facing, onGround, animStart, animSprite] = ["sprite", "facing", "onGround", "animStart", "animSprite"].map((k) => cell(k, r) ?? null);
      if (!isNum(x) || !isNum(y) || !isNum(vx) || !isNum(vy) || !isNum(w) || !isNum(h) || w < 0 || h < 0) return undefined;
      if ((shape !== "rect" && shape !== "circle") || typeof color !== "string") return undefined;
      if ((sprite !== null && typeof sprite !== "string") || (facing !== null && !isNum(facing)) || (onGround !== null && typeof onGround !== "boolean") || (animStart !== null && !isNum(animStart)) || (animSprite !== null && typeof animSprite !== "string")) return undefined;
      const drawn = sprite === null || Object.hasOwn(def.sprites ?? {}, sprite) || Object.hasOwn(def.animations ?? {}, sprite);
      const components: Record<string, Component> = {};
      for (const c of comps) {
        const fields = componentFields(def, c) ?? {};
        const vals: Component = {};
        for (const f of Object.keys(fields)) {
          const v = cell(`${c}.${f}`, r);
          if (isScalar(v) && typeof v === typeof fields[f]) vals[f] = v; // 새 필드·타입이 바뀐 필드는 기본값
        }
        components[c] = vals;
      }
      // 없어진 그림은 프리팹의 그림으로
      const pic = drawn ? sprite : (p.sprite ?? null);
      // animSprite 열이 없는 옛 저장·없어진 그림은 지금 그림으로 (불러온 뒤 애니메이션을 다시 시작하지 않게)
      const init: RowInit = { prefab, core: { x, y, vx, vy, w, h, shape, color, sprite: pic, facing, onGround, animStart, animSprite: drawn && Object.hasOwn(cols, "animSprite") ? animSprite : pic }, components };
      insertRow(tableFor(store, def, comps), def, id, init); // 컴포넌트가 떼여 두 테이블이 합쳐져도 번호 순
      ids.add(id);
    }
  }
  store.tables = store.tables.filter((t) => t.ids.length > 0);
  return store;
}

/** JSON 으로 읽은 State 를 지금 정의에 맞춘 State 로 (맞출 수 없으면 undefined). events·held·saves 는 비운다 */
function fitState(def: GameDef, raw: Rec): State | undefined {
  const sceneOk = (n: unknown): n is string => typeof n === "string" && (def.scenes ? Object.hasOwn(def.scenes, n) : n === "");
  const scenes = Object.values(def.scenes ?? {});
  if (!sceneOk(raw.scene) || !isCount(raw.tick) || !isCount(raw.sceneTick) || !isNum(raw.seed) || !Number.isInteger(raw.rng) || !isCount(raw.nextId)) return undefined;
  if (raw.status !== "playing" && raw.status !== "won" && raw.status !== "lost") return undefined;
  const vars = fitVars(raw.vars, def.vars, varTypes(def.vars, scenes.map((s) => s.vars)));
  const camera = fitCamera(raw.camera), touching = fitTouching(raw.touching);
  if (!vars || !camera || !touching || !Array.isArray(raw.players) || !Array.isArray(raw.below)) return undefined;
  // 플레이어 수가 달라졌으면 맞출 수 없다
  if (raw.players.length !== (def.players?.count ?? 0)) return undefined;
  const playerTypes = varTypes(def.players?.vars, scenes.map((s) => s.players?.vars));
  const players: State["players"] = [];
  for (const p of raw.players as unknown[]) {
    const v = isRec(p) ? fitVars(p.vars, def.players?.vars ?? {}, playerTypes) : undefined;
    if (!v) return undefined;
    players.push({ vars: v });
  }
  const below: SceneBelow[] = [];
  const ids = new Set<number>();
  const open = new Set<string>([raw.scene]);
  for (const b of raw.below as unknown[]) {
    if (!isRec(b) || !sceneOk(b.scene) || open.has(b.scene) || !isCount(b.sceneTick) || !isStrings(b.held)) return undefined;
    const cam = fitCamera(b.camera), touch = fitTouching(b.touching), ecs = fitStore(sceneDef(def, b.scene), b.ecs, ids);
    const mem = ecs && fitStream(sceneDef(def, b.scene), b.stream, ecs);
    if (!cam || !touch || !ecs || !mem) return undefined;
    open.add(b.scene);
    below.push({ scene: b.scene, sceneTick: b.sceneTick, camera: cam, ecs, touching: touch, held: [...b.held], ...mem });
  }
  const ecs = fitStore(sceneDef(def, raw.scene), raw.ecs, ids);
  if (!ecs || [...ids].some((id) => id >= (raw.nextId as number))) return undefined;
  const mem = fitStream(sceneDef(def, raw.scene), raw.stream, ecs);
  if (!mem) return undefined;
  const status: Status = raw.status;
  const state: State = { tick: raw.tick, scene: raw.scene, sceneTick: raw.sceneTick, below, camera, seed: raw.seed, rng: raw.rng as number, nextId: raw.nextId, status, vars, players, ecs, events: [], held: [], touching, saves: [], ...mem };
  // 음악 시계: 지금 정의의 곡과 같으면 저장된 시작 틱을 잇고, 곡이 바뀌었으면 불러온 틱부터 다시 센다
  const bgm = sceneBgm(def, state);
  if (bgm) {
    const m = raw.music;
    const kept = isRec(m) && m.name === bgm && isCount(m.start) && m.start <= raw.tick;
    state.music = { name: bgm, start: kept ? (m.start as number) : raw.tick };
  }
  return settle(state);
}

/** 저장소에서 읽은 값 → 지금 정의에 맞춘 State. 다른 게임·다른 save.version·모르는 형식·깨진 값이면 undefined (빈 슬롯으로 본다) */
export function readSave(def: GameDef, data: unknown, migrations: Readonly<Record<number, SaveMigration>> = SAVE_MIGRATIONS, target = SAVE_FORMAT): State | undefined {
  if (!isRec(data) || data.game !== def.id || data.version !== saveVersion(def) || !isCount(data.format) || data.format > target || !isRec(data.state)) return undefined;
  let raw = data.state;
  for (let v = data.format; v < target; v++) {
    const up = Object.hasOwn(migrations, v) ? migrations[v] : undefined;
    if (!up) return undefined;
    raw = up(raw);
  }
  return fitState(def, raw);
}

/** 슬롯 요약 (state.saves 의 한 칸): 저장된 판의 vars, 빈 슬롯·읽을 수 없는 저장이면 null. 판을 시작할 때 createState 의 slots 로 넘긴다 */
export const saveInfo = (def: GameDef, data: unknown): Vars | null => readSave(def, data)?.vars ?? null;

/** 저장된 판에서 이어 갈 State: save.vars 변수·슬롯 요약·눌린 키는 지금(now) 것을 쓰고, 첫 틱의 시스템이 읽을 "loaded" 이벤트(a=slot)를 미리 적는다. 읽을 수 없으면 undefined */
export function loadState(def: GameDef, data: unknown, now: State, slot: number): State | undefined {
  const state = readSave(def, data);
  if (!state) return undefined;
  for (const k of def.save?.vars ?? []) if (Object.hasOwn(now.vars, k)) state.vars[k] = now.vars[k];
  state.saves = now.saves.map((v) => (v ? { ...v } : null));
  state.events = [{ tick: state.tick, type: "loaded", a: slot, b: 0 }];
  state.held = [...now.held]; // 불러오려고 누른 키가 불러온 판에서 새로 눌린 것이 되지 않게
  return state;
}

/** step 이 돌려준 State 의 진행 저장 명령을 저장소에 잇는다 (틱이 실제로 나아간 step 뒤에 한 번 부른다).
 *  "save" 는 이 State 를 슬롯에 담고, "load" 는 슬롯의 판에서 이어 갈 새 State 를 돌려준다 (읽을 수 없는 슬롯이면 그 슬롯 요약만 비운 State). 불러오지 않았으면 받은 State 그대로 */
export function applySaves(def: GameDef, state: State, store: SaveStore): State {
  let load = 0;
  for (const e of state.events) {
    if (e.a < 1 || e.a > state.saves.length) continue;
    if (e.type === "save") store.write(e.a, saveData(def, state));
    else if (e.type === "load") load = e.a;
  }
  if (!load) return state;
  return loadState(def, store.read(load), state, load) ?? { ...state, saves: state.saves.map((v, i) => (i === load - 1 ? null : v)) };
}
