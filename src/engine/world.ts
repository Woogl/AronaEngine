import { createRng } from "./rng.ts";
import { tileSpawns } from "./tilemap.ts";
import { makeComponent } from "./components.ts";
import { withDefaults } from "./params.ts";
import type { Ctx, Entity, GameDef, State, Status, System, SystemRef, SystemRegistry, Vec } from "./types.ts";

const sceneCache = new WeakMap<GameDef, Map<string, GameDef>>();

/** 씬이 적용된 유효 게임 정의. 시스템·렌더러·봇은 항상 이것을 본다. scenes 가 없으면 def 그대로 */
export function sceneDef(def: GameDef, scene: string): GameDef {
  const sc = def.scenes?.[scene];
  if (!sc) return def;
  let m = sceneCache.get(def);
  if (!m) sceneCache.set(def, (m = new Map()));
  let d = m.get(scene);
  if (!d) {
    const { vars, onWin: _w, onLose: _l, ...rest } = sc;
    d = { ...def, ...rest, vars: { ...def.vars, ...vars } };
    if (sc.world && !sc.tilemap) delete d.tilemap; // 다른 크기 월드에 이전 타일맵이 남지 않게
    m.set(scene, d);
  }
  return d;
}

/** saved: 저장된 vars (def.save.vars 에 있는 것만 적용). 리플레이에도 함께 기록된다 */
export function createState(def: GameDef, seed: number, saved: Record<string, number> = {}): State {
  const state: State = {
    tick: 0,
    scene: def.startScene ?? "",
    sceneTick: 0,
    seed,
    rng: seed | 0,
    nextId: 1,
    status: "playing",
    vars: structuredClone(def.vars),
    entities: [],
    events: [],
  };
  for (const k of def.save?.vars ?? []) if (typeof saved[k] === "number") state.vars[k] = saved[k];
  enterScene(def, state, state.scene);
  return state;
}

function enterScene(def: GameDef, state: State, scene: string) {
  const d = sceneDef(def, scene);
  state.scene = scene;
  state.sceneTick = 0;
  state.status = "playing";
  state.entities = [];
  for (const k of Object.keys(state.vars)) if (k.startsWith("__")) delete state.vars[k]; // 시스템 내부 타이머 초기화
  Object.assign(state.vars, def.scenes?.[scene]?.vars);
  for (const init of [...d.initial, ...tileSpawns(d)]) spawnInto(d, state, init.prefab, { pos: { ...init.pos } });
}

function spawnInto(def: GameDef, state: State, prefab: string, overrides: Partial<Pick<Entity, "pos" | "vel" | "facing">> = {}): Entity {
  const p = def.prefabs[prefab];
  if (!p) throw new Error(`Unknown prefab "${prefab}"`);
  const e: Entity = {
    id: state.nextId++,
    prefab,
    components: Object.fromEntries(Object.entries(p.components ?? {}).map(([k, v]) => [k, makeComponent(def, k, v)])),
    pos: { x: 0, y: 0, ...p.pos },
    vel: { x: 0, y: 0, ...p.vel },
    size: { x: 16, y: 16, ...p.size },
    shape: p.shape ?? "rect",
    color: p.color ?? "#fff",
    ...(p.sprite ? { sprite: p.sprite } : {}),
    ...(p.drawSize ? { drawSize: { ...p.drawSize } } : {}),
    ...(p.facing !== undefined ? { facing: p.facing } : {}),
    ...structuredClone(overrides),
  };
  state.entities.push(e);
  return e;
}

/** 입력 토큰 "@x,y" = 포인터 월드 좌표. 나머지는 액션 이름 */
export function parseInput(input: Iterable<string>): { actions: Set<string>; pointer?: Vec } {
  const actions = new Set<string>();
  let pointer: Vec | undefined;
  for (const a of input) {
    if (a.startsWith("@")) {
      const [x, y] = a.slice(1).split(",").map(Number);
      if (Number.isFinite(x) && Number.isFinite(y)) pointer = { x, y };
    } else actions.add(a);
  }
  return { actions, pointer };
}

// 기본값을 채운 파라미터. 정의(with)를 테스트·도구가 고칠 수 있으므로 캐시하지 않는다.
function resolved(sys: System, ref: SystemRef): Record<string, unknown> {
  return withDefaults(sys.shape, ref.with);
}

/** 순수 스텝: (state, input) → 다음 state. 입력 state는 변경하지 않는다. */
export function step(baseDef: GameDef, systems: SystemRegistry, prev: State, input: Iterable<string>): State {
  const state = structuredClone(prev);
  if (state.status !== "playing") return state;
  const def = sceneDef(baseDef, state.scene);
  state.events = [];
  const dead = new Set<number>();
  let next: string | undefined;
  const { actions, pointer } = parseInput(input);
  const get = (id: number) => (dead.has(id) ? undefined : state.entities.find((e) => e.id === id));
  const ctx: Ctx = {
    def,
    state,
    input: actions,
    pointer: baseDef.pointer ? pointer : undefined,
    rng: createRng(state),
    dt: 1 / def.tickRate,
    spawn: (prefab, o) => spawnInto(def, state, prefab, o),
    destroy: (id) => void dead.add(id),
    emit: (type, a, b) => {
      const src = a !== undefined ? get(a) : undefined;
      state.events.push(src ? { tick: state.tick, type, a, b, x: Math.round(src.pos.x), y: Math.round(src.pos.y) } : { tick: state.tick, type, a, b });
    },
    query: (c) => state.entities.filter((e) => Object.hasOwn(e.components, c) && !dead.has(e.id)),
    ensure: (e, c) => (Object.hasOwn(e.components, c) ? e.components[c] : (e.components[c] = makeComponent(def, c))),
    get,
    goto: (scene) => void (next ??= scene),
  };
  for (const ref of def.systems) {
    const sys = systems[ref.use];
    if (!sys) throw new Error(`Unknown system "${ref.use}"`);
    sys.run(ctx, resolved(sys, ref));
    if (dead.size) {
      state.entities = state.entities.filter((e) => !dead.has(e.id));
      dead.clear();
    }
    if (state.status !== "playing" || next) break;
  }
  const sc = baseDef.scenes?.[state.scene];
  const status = state.status as Status; // 시스템이 바꿨을 수 있음
  if (status === "won" && sc?.onWin) next ??= sc.onWin;
  if (status === "lost" && sc?.onLose) next ??= sc.onLose;
  state.tick++;
  state.sceneTick++;
  if (next !== undefined) {
    const events = state.events;
    enterScene(baseDef, state, next);
    state.events = [...events, { tick: state.tick - 1, type: "scene" }];
  }
  return state;
}

/** 상태 해시 (FNV-1a). 결정론 검증·리플레이 비교·버그 리포트에 사용. */
export function hashState(state: State): string {
  const s = JSON.stringify(state);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}
