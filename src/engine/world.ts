import { createRng } from "./rng.ts";
import { tileSpawns } from "./tilemap.ts";
import type { Ctx, Entity, GameDef, State, SystemRegistry } from "./types.ts";

export function createState(def: GameDef, seed: number): State {
  const state: State = {
    tick: 0,
    seed,
    rng: seed | 0,
    nextId: 1,
    status: "playing",
    vars: structuredClone(def.vars),
    entities: [],
    events: [],
  };
  for (const init of [...def.initial, ...tileSpawns(def)]) spawnInto(def, state, init.prefab, { pos: { ...init.pos } });
  return state;
}

function spawnInto(def: GameDef, state: State, prefab: string, overrides: Partial<Entity> = {}): Entity {
  const p = def.prefabs[prefab];
  if (!p) throw new Error(`Unknown prefab "${prefab}"`);
  const e: Entity = {
    id: state.nextId++,
    prefab,
    tags: [...(p.tags ?? [])],
    pos: { x: 0, y: 0, ...p.pos },
    vel: { x: 0, y: 0, ...p.vel },
    size: { x: 16, y: 16, ...p.size },
    shape: p.shape ?? "rect",
    color: p.color ?? "#fff",
    ...(p.sprite ? { sprite: p.sprite } : {}),
    data: { ...p.data },
    ...structuredClone(overrides),
  };
  state.entities.push(e);
  return e;
}

/** 순수 스텝: (state, input) → 다음 state. 입력 state는 변경하지 않는다. */
export function step(def: GameDef, systems: SystemRegistry, prev: State, input: Iterable<string>): State {
  const state = structuredClone(prev);
  if (state.status !== "playing") return state;
  state.events = [];
  const dead = new Set<number>();
  const ctx: Ctx = {
    def,
    state,
    input: new Set(input),
    rng: createRng(state),
    dt: 1 / def.tickRate,
    spawn: (prefab, o) => spawnInto(def, state, prefab, o),
    destroy: (id) => void dead.add(id),
    emit: (type, a, b) => void state.events.push({ tick: state.tick, type, a, b }),
    byTag: (tag) => state.entities.filter((e) => e.tags.includes(tag) && !dead.has(e.id)),
    get: (id) => (dead.has(id) ? undefined : state.entities.find((e) => e.id === id)),
  };
  for (const ref of def.systems) {
    const sys = systems[ref.use];
    if (!sys) throw new Error(`Unknown system "${ref.use}"`);
    sys(ctx, ref.with ?? {});
    if (dead.size) {
      state.entities = state.entities.filter((e) => !dead.has(e.id));
      dead.clear();
    }
    if (state.status !== "playing") break;
  }
  state.tick++;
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
