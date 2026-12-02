// 시뮬레이션 코어: createState(초기 상태)·step(한 틱: 시스템 실행, 명령 버퍼 반영, 씬 전환)·시스템 컨텍스트(ctx).
import { componentFields, makeComponent, splitField } from "./components.ts";
import { cloneState, cloneStore, cloneTouching, compact, core, fieldCol, insertRow, numCol, pushRow, readRow, rowsById, tableFor, viewInit, viewRow, type EcsStore, type RowInit, type Table } from "./ecs.ts";
import { withDefaults } from "./params.ts";
import { DEFAULT_COLLIDER, MAX_CHILD_DEPTH, resolvePrefab } from "./prefabs.ts";
import { followCamera, followed, screenToWorld, visibleSize } from "./camera.ts";
import { findPath, navMesh } from "./nav.ts";
import { flowDir } from "./flow.ts";
import { createRng } from "./rng.ts";
import { streamGone, streamPlan, streamShown, streamStart, streamTick } from "./stream.ts";
import { tileSpawns } from "./tilemap.ts";
import { widgetSpawns } from "./kit.ts";
import type { Component, Ctx, Entity, GameDef, MusicClock, PlayerInput, PostDef, SpawnOverrides, State, Status, System, SystemRef, SystemRegistry, Vars, Vec } from "./types.ts";
import { clamp, len } from "./math.ts";

const sceneCache = new WeakMap<GameDef, Map<string, GameDef>>();

/** 테이블이 컴포넌트를 가졌는가 (배열이면 그중 하나라도) */
const hasAny = (t: Table, c: string | readonly string[]) => (typeof c === "string" ? t.components.includes(c) : c.some((x) => t.components.includes(x)));

/** 씬이 적용된 유효 게임 정의. 시스템·렌더러·봇은 항상 이것을 본다. scenes 가 없으면 def 그대로 */
/** 빌트인 layer 의 비중 (0..1): 켠(start) 뒤 fade 초 동안 startMix 에서 1 로, 끈(stop ≥ 0) 뒤 fade 초 동안 그 값에서 0 으로 (부드러운 곡선) */
export function layerMix(fade: number, start: number, stop: number, startMix: number, tick: number, tickRate: number): number {
  const ease = (ticks: number) => {
    const k = fade > 0 ? clamp(ticks / tickRate / fade, 0, 1) : 1;
    return k * k * (3 - 2 * k);
  };
  return (startMix + (1 - startMix) * ease(tick - start)) * (stop >= 0 ? 1 - ease(tick - stop) : 1);
}

export function sceneDef(def: GameDef, scene: string): GameDef {
  const sc = def.scenes?.[scene];
  if (!sc) return def;
  let m = sceneCache.get(def);
  if (!m) sceneCache.set(def, (m = new Map()));
  let d = m.get(scene);
  if (!d) {
    const { vars, players: _p, onWin: _w, onLose: _l, ...rest } = sc;
    d = { ...def, ...rest, vars: { ...def.vars, ...vars } };
    if (sc.world && !sc.tilemap) delete d.tilemap; // 다른 크기 월드에 이전 타일맵이 남지 않게
    if (sc.world && !sc.terrain) delete d.terrain;
    if (sc.world && !sc.nav) delete d.nav; // 다른 크기 월드에 이전 길 찾기 격자가 남지 않게
    if (sc.world && !sc.stream) delete d.stream;
    m.set(scene, d);
  }
  return d;
}

/** 지금 후처리: 맨 위 씬부터 내려가며 post 를 직접 적은 첫 씬의 것, 없으면 게임의 post (일시정지처럼 올린 씬은 아래 씬의 후처리를 이어 가거나 바꾼다) */
export function scenePost(def: GameDef, state: Pick<State, "scene" | "below">): PostDef | undefined {
  for (const name of [state.scene, ...state.below.map((b) => b.scene).reverse()]) {
    const post = def.scenes?.[name]?.post;
    if (post) return post;
  }
  return def.post;
}

/** 지금 틀 음악: 맨 위 씬부터 내려가며 bgm 을 직접 적은 첫 씬의 것, 없으면 게임의 bgm (올린 씬에 bgm 이 없으면 아래 씬 음악이 이어진다) */
export function sceneBgm(def: GameDef, state: Pick<State, "scene" | "below">): string | undefined {
  for (const name of [state.scene, ...state.below.map((b) => b.scene).reverse()]) {
    const bgm = def.scenes?.[name]?.bgm;
    if (bgm) return bgm;
  }
  return def.bgm;
}

/** 있을 때만 있는 필드(music·stream)를 늘 같은 순서로 맨 뒤에 둔다: 해시는 JSON 글자라 필드 순서도 같아야 한다 (씬을 올렸다 내린 State 와 저장했다 읽은 State 가 같은 해시) */
export function settle(state: State): State {
  const { music, stream } = state;
  delete state.music;
  delete state.stream;
  if (music) state.music = music;
  if (stream) state.stream = stream;
  return state;
}

/** 지금 곡이 바뀌었으면 그 곡의 시작 틱을 지금으로 (같은 곡이면 시계가 이어진다) */
function syncMusic(def: GameDef, state: State) {
  const name = sceneBgm(def, state);
  if (!name) delete state.music;
  else if (state.music?.name !== name) state.music = { name, start: state.tick };
}

/** 음악 시계 (ctx.music): 곡이 시작된 뒤 지난 초와, bpm 이 있으면 박 수·박자 판정. 틱으로 세므로 결정론적이다 */
export function musicClock(def: GameDef, state: Pick<State, "tick" | "music">): MusicClock | undefined {
  const m = state.music;
  if (!m) return undefined;
  const at = (tick: number) => (tick - m.start) / def.tickRate;
  const seconds = at(state.tick);
  const music = def.music?.[m.name];
  const bpm = music?.bpm;
  if (!bpm) return { name: m.name, seconds, onBeat: () => false };
  const offset = music && "file" in music ? (music.offset ?? 0) : 0;
  const beatAt = (tick: number) => ((at(tick) - offset) * bpm) / 60;
  const beat = beatAt(state.tick);
  return {
    name: m.name,
    seconds,
    beat,
    onBeat: (every = 1) => {
      if (!(every > 0)) throw new Error(`music.onBeat: every 는 양수 박 수 (${every})`);
      if (beat < 0) return false;
      return Math.floor(beat / every) > Math.floor(beatAt(state.tick - 1) / every);
    },
  };
}

/** saved: 저장된 vars (def.save.vars 에 있는 것만 적용). slots: 진행 저장 슬롯 요약 (state.saves 의 처음 값, 없으면 모두 빈 슬롯). 둘 다 리플레이에 함께 기록된다 */
export function createState(def: GameDef, seed: number, saved: Vars = {}, slots: readonly (Vars | null)[] = []): State {
  const state: State = {
    tick: 0,
    scene: def.startScene ?? "",
    sceneTick: 0,
    below: [],
    camera: { x: 0, y: 0, zoom: 1 },
    seed,
    rng: seed | 0,
    nextId: 1,
    status: "playing",
    vars: structuredClone(def.vars),
    players: def.players ? Array.from({ length: def.players.count }, () => ({ vars: structuredClone(def.players?.vars ?? {}) })) : [],
    ecs: { tables: [] },
    events: [],
    held: [],
    touching: {},
    saves: Array.from({ length: def.save?.slots ?? 0 }, (_, i) => (slots[i] ? { ...slots[i] } : null)),
  };
  for (const k of def.save?.vars ?? []) if (Object.hasOwn(saved, k) && typeof saved[k] === typeof def.vars[k]) state.vars[k] = saved[k]; // 같은 타입만 (옛 저장 값이 숫자였던 변수 등은 버린다)
  enterScene(def, state, state.scene);
  syncMusic(def, state);
  return settle(state);
}

function enterScene(def: GameDef, state: State, scene: string) {
  const d = sceneDef(def, scene);
  state.scene = scene;
  state.sceneTick = 0;
  state.status = "playing";
  state.ecs = { tables: [] };
  state.touching = {}; // 이전 씬 엔티티와의 겹침은 잊는다 (새 씬에서 다시 겹치면 진입)
  Object.assign(state.vars, def.scenes?.[scene]?.vars);
  for (const p of state.players) Object.assign(p.vars, def.scenes?.[scene]?.players?.vars);
  const add = (r: RowInit) => {
    const id = state.nextId++;
    pushRow(tableFor(state.ecs, d, Object.keys(r.components)), d, id, r);
    return id;
  };
  if (d.stream) {
    // 월드 스트리밍: 따라갈 엔티티가 놓일 자리 둘레의 칸만 올린다 (나머지는 가까워질 때)
    state.stream = { gone: [] };
    const start = d.camera ? streamStart(d, d.camera.follow) : [];
    const load = (entry: number) => void spawnTree(d, streamRow(d, entry), add);
    if (start.length) streamTick(d, state, start, load, true);
    else streamPlan(d).entries.forEach((_, entry) => load(entry)); // 따라갈 것이 없는 씬 (stream 을 물려받은 메뉴 등) 은 모두 올린다
  } else {
    delete state.stream;
    for (const init of [...d.initial, ...tileSpawns(d)]) spawnTree(d, prefabRow(d, init.prefab, { pos: init.pos, vel: init.vel, facing: init.facing }), add);
  }
  // 위젯: 키트 프리팹에 이 자리의 크기·색·컴포넌트 값을 덮어써 만든다
  for (const w of widgetSpawns(d)) {
    const r = prefabRow(d, w.prefab, { pos: w.pos });
    r.core.w = w.size?.w ?? r.core.w;
    r.core.h = w.size?.h ?? r.core.h;
    if (w.color !== undefined) (r.core.color = w.color), (r.core.sprite = null); // 색을 적은 패널은 그림 없이 그 색 상자 (화면을 덮는 반투명 가림막)
    for (const [c, v] of Object.entries(w.components ?? {})) r.components[c] = { ...makeComponent(d, c), ...r.components[c], ...v };
    add(r);
  }
  followCamera(d, state, true); // 새 씬은 따라갈 대상에 바로 맞춘다
}

/** 행과 그 자식들(프리팹 children, 재귀)을 add 로 넣는다. 부모가 먼저라 부모 번호가 더 작다.
 *  자식의 첫 위치·facing 은 followParent 와 같은 규칙으로 정한다 (첫 프레임에 튀지 않게) */
function spawnTree(def: GameDef, init: RowInit, add: (r: RowInit) => number, depth = 0): number {
  const id = add(init);
  if (depth >= MAX_CHILD_DEPTH) return id; // validateDef 가 순환·과도한 깊이를 먼저 막는다
  for (const ch of resolvePrefab(def, init.prefab)?.children ?? []) {
    const ox = ch.offset?.x ?? 0, oy = ch.offset?.y ?? 0;
    const flip = ch.flip ?? true;
    const pf = init.core.facing;
    const c = prefabRow(def, ch.prefab, { pos: { x: init.core.x + ox * (flip ? (pf ?? 1) : 1), y: init.core.y + oy } });
    if (flip && pf !== null) c.core.facing = pf;
    c.components.parent = { ...makeComponent(def, "parent"), id, ox, oy, flip };
    spawnTree(def, c, add, depth + 1);
  }
  return id;
}

/** 프리팹 → 행 초기값 */
function prefabRow(def: GameDef, prefab: string, o: SpawnOverrides = {}): RowInit {
  const p = resolvePrefab(def, prefab);
  if (!p) throw new Error(`Unknown prefab "${prefab}"`);
  const pos = { x: 0, y: 0, ...p.pos, ...o.pos };
  const vel = { x: 0, y: 0, ...p.vel, ...o.vel };
  const col = { ...DEFAULT_COLLIDER, ...p.collider };
  return {
    prefab,
    core: {
      x: pos.x,
      y: pos.y,
      vx: vel.x,
      vy: vel.y,
      w: col.w,
      h: col.h,
      shape: col.shape,
      color: p.color ?? "#fff",
      sprite: p.sprite ?? null,
      facing: o.facing ?? p.facing ?? null,
      onGround: null,
      animStart: null,
      animSprite: null, // 이 틱이 끝날 때 sprite 로 맞추며 애니메이션 시계를 태어난 틱부터 센다
    },
    components: Object.fromEntries(Object.entries(p.components ?? {}).map(([k, v]) => [k, makeComponent(def, k, v)])),
  };
}

/** 스트리밍 배치의 entry 번 항목 → 행 초기값 (어느 항목인지 streamed 에 적는다) */
function streamRow(def: GameDef, entry: number): RowInit {
  const init = streamPlan(def).entries[entry];
  const r = prefabRow(def, init.prefab, { pos: init.pos, vel: init.vel, facing: init.facing });
  r.components.streamed = makeComponent(def, "streamed", { entry });
  return r;
}

const farCache = new WeakMap<GameDef, { cells: Map<string, { sig: string; tables: Table[] }>; merged?: { sig: string; tables: Table[] } }>();

/** 그릴 엔티티 저장소: 스트리밍 씬(stream.show)이면 State 의 것에, 올리지 않은 먼 칸의 처음 배치를 그리기용 테이블로 덧붙인다 (State 는 그대로, 번호는 뜻 없음).
 *  칸마다 한 번 만들어 기억하고 (칸 안에서 빠진 항목이 달라지면 그 칸만 다시), 기억한 칸이 지금 그리는 칸의 두 배를 넘으면 그리지 않는 칸을 잊는다.
 *  보이는 칸들의 테이블은 같은 아키타입끼리 하나로 합쳐 둔다 (칸 수백 개 × 아키타입이면 테이블이 천 개를 넘어 그리기 목록이 테이블마다 드는 일에 시간을 쓴다). 보이는 칸 묶음이 바뀔 때만 (칸 키 순서로) 다시 합친다.
 *  둘레의 가운데는 따라가는 엔티티들이고, 없으면 (주인공이 사라진 동안) 카메라가 보는 자리다. def 는 씬이 적용된 정의 */
export function streamFar(def: GameDef, layer: Pick<State, "ecs" | "stream" | "vars" | "camera">): EcsStore {
  if (!def.stream?.show || !layer.stream) return layer.ecs;
  const on = followed(def, layer), cam = layer.camera, view = visibleSize(def, 1);
  const shown = streamShown(def, layer, on.length ? on : [cam.look ?? screenToWorld(def, cam, { x: view.width / 2, y: view.height / 2 })]); // 화면 가운데의 월드 자리 (아이소면 바닥 좌표)
  if (!shown.length) return layer.ecs;
  let cache = farCache.get(def);
  if (!cache) farCache.set(def, (cache = { cells: new Map() }));
  const cells = cache.cells, parts: { key: string; sig: string; tables: Table[] }[] = [];
  for (const { key, entries, whole } of shown) {
    const sig = whole ? "" : entries.join(",");
    let cell = cells.get(key);
    if (!cell || cell.sig !== sig) {
      const store: EcsStore = { tables: [] };
      let id = 1;
      for (const e of entries) spawnTree(def, streamRow(def, e), (r) => (pushRow(tableFor(store, def, Object.keys(r.components)), def, id, r), id++));
      cells.set(key, (cell = { sig, tables: store.tables }));
    }
    parts.push({ key, sig, tables: cell.tables });
  }
  // 칸 키 순서로 잇는다: 보이는 칸들의 거리 순서만 바뀐 때는 다시 합치지 않고, 겹친 그림의 앞뒤(같은 z·깊이면 번호 순)도 흔들리지 않는다
  parts.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const sig = parts.map((p) => `${p.key}:${p.sig}`).join(";");
  if (cache.merged?.sig !== sig) {
    // 같은 아키타입 테이블 끝에 잇는다. 칸 안 번호(1부터)에 앞 칸들의 행 수를 더해 겹치지 않게 하고, 부모 번호(parent.id)도 같이 옮긴다
    const store: EcsStore = { tables: [] };
    let base = 0;
    for (const part of parts) {
      let rows = 0;
      for (const t of part.tables) {
        const into = tableFor(store, def, t.components);
        for (const name of Object.keys(into.cols)) {
          const to = into.cols[name];
          for (const v of t.cols[name]) to.push(name === "parent.id" && typeof v === "number" && v > 0 ? v + base : v);
        }
        for (const id of t.ids) into.ids.push(id + base);
        rows += t.ids.length;
      }
      base += rows;
    }
    cache.merged = { sig, tables: store.tables };
  }
  if (cells.size > shown.length * 2) {
    const live = new Set(shown.map((c) => c.key));
    for (const key of cells.keys()) if (!live.has(key)) cells.delete(key);
  }
  return { tables: [...layer.ecs.tables, ...cache.merged.tables] };
}

/** 스틱 토큰 "~x,y" 의 1 (끝까지 기울임) */
export const STICK_SCALE = 100;
const STICK_TOKEN = /^~(-?\d+),(-?\d+)$/;
/** 마우스 시점 토큰 "^x,y": 이번 틱에 마우스(포인터 잠금)·터치 끌기로 민 화면 px (정수) */
const LOOK_TOKEN = /^\^(-?\d+),(-?\d+)$/;

const PLAYER_TOKEN = /^([2-9]):(.+)$/;
/** n번 플레이어의 입력 토큰으로: 1번은 그대로, 2번부터는 앞에 "n:" 을 붙인다 (step 에 넣을 한 틱 입력은 모든 플레이어의 토큰을 이어 붙인 것) */
export const asPlayer = (n: number, tokens: readonly string[]): string[] => (n === 1 ? [...tokens] : tokens.map((t) => `${n}:${t}`));

/** 한 틱 입력을 플레이어별로 나눈다 ([0] 이 1번). 토큰: "@x,y" = 포인터 화면 좌표 (step 이 카메라를 더해 월드 좌표로), "~x,y" = 아날로그 스틱 (-100~100 정수, 아래가 +y, 0,0 이나 정수가 아니면 무시), "^x,y" = 마우스 시점 (민 화면 px 정수, 0,0 이나 정수가 아니면 무시), 나머지는 액션 이름.
 *  앞에 "2:" 처럼 번호가 붙으면 그 플레이어의 것이고 (없으면 1번), players 를 넘는 번호는 버린다 */
export function parseInput(input: Iterable<string>, players = 1): { actions: Set<string>; pointer?: Vec; stick?: Vec; mouseLook?: Vec }[] {
  const out: { actions: Set<string>; pointer?: Vec; stick?: Vec; mouseLook?: Vec }[] = Array.from({ length: players }, () => ({ actions: new Set<string>(), pointer: undefined, stick: undefined, mouseLook: undefined }));
  for (const token of input) {
    const m = PLAYER_TOKEN.exec(token);
    const who = out[m ? Number(m[1]) - 1 : 0];
    if (!who) continue;
    const a = m ? m[2] : token;
    if (a.startsWith("@")) {
      const [x, y] = a.slice(1).split(",").map(Number);
      if (Number.isFinite(x) && Number.isFinite(y)) who.pointer = { x, y };
    } else if (a.startsWith("~")) {
      const s = STICK_TOKEN.exec(a);
      const x = s ? Number(s[1]) : 0, y = s ? Number(s[2]) : 0;
      if (x === 0 && y === 0) continue;
      // 길이 1 을 넘지 않게 (정수 토큰이라 리플레이·기계마다 같은 값)
      const mag = len(x, y) / STICK_SCALE;
      const k = mag > 1 ? 1 / mag : 1;
      who.stick = { x: (x / STICK_SCALE) * k, y: (y / STICK_SCALE) * k };
    } else if (a.startsWith("^")) {
      const s = LOOK_TOKEN.exec(a);
      const x = s ? Number(s[1]) : 0, y = s ? Number(s[2]) : 0;
      if (x !== 0 || y !== 0) who.mouseLook = { x, y };
    } else who.actions.add(a);
  }
  return out;
}

// 기본값을 채운 파라미터. 정의(with)를 테스트·도구가 고칠 수 있으므로 캐시하지 않는다.
function resolved(sys: System, ref: SystemRef): Record<string, unknown> {
  return withDefaults(sys.shape, ref.with);
}

/** 한 틱에 번호로 엔티티를 이보다 많이 찾으면 번호 색인을 만든다 (그 전에는 테이블마다 이분 탐색) */
const LOOKUPS_BEFORE_INDEX = 256;

/** 이 테이블에서 엔티티 id 의 행 (없으면 -1). 행은 늘 번호 순이라 이분 탐색한다 */
function rowOf(t: Table, id: number): number {
  let lo = 0, hi = t.ids.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (t.ids[mid] < id) lo = mid + 1;
    else hi = mid;
  }
  return t.ids[lo] === id ? lo : -1;
}

/** 순수 스텝: (state, input) → 다음 state. 입력 state는 변경하지 않는다. */
export function step(baseDef: GameDef, systems: SystemRegistry, prev: State, input: Iterable<string>): State {
  const state = cloneState(prev); // 입력 State 는 그대로 둔다 (열 배열 복사라 빠르다)
  if (state.status !== "playing") return state;
  const def = sceneDef(baseDef, state.scene);
  state.events = state.events.filter((e) => e.tick === state.tick); // 지난 틱 이벤트는 비운다. 이번 틱 것으로 미리 적힌 이벤트(진행 저장을 불러온 판의 "loaded")만 남아 시스템이 읽는다
  let next: { kind: "goto" | "push"; scene: string } | { kind: "pop" } | undefined; // 씬 명령 (이번 틱에 먼저 부른 하나)
  const saving = new Set<number>(); // 진행 저장할 슬롯
  let loading: number | undefined; // 불러올 슬롯 (이번 틱에 먼저 부른 하나)
  const slotOf = (name: string, slot: number) => {
    if (!Number.isInteger(slot) || slot < 1 || slot > state.saves.length) throw new Error(`${name}: 없는 슬롯 ${slot} (game.json save.slots 는 ${state.saves.length})`);
    return slot;
  };
  // 플레이어별 입력 + 누구든 누른 것(합친 입력). 지난 틱에 누른 것(held)은 "2:jump" 꼴로 함께 있다
  const count = baseDef.players?.count ?? 1;
  const heldBy = parseInput(state.held, count).map((p) => p.actions);
  const each: PlayerInput[] = parseInput(input, count).map((p, i) => ({
    input: p.actions,
    pressed: new Set([...p.actions].filter((a) => !heldBy[i].has(a))),
    released: new Set([...heldBy[i]].filter((a) => !p.actions.has(a))),
    pointer: def.pointer && p.pointer ? screenToWorld(def, state.camera, p.pointer) : undefined, // 화면 좌표 → 월드 (이번 틱 시작의 카메라, iso 면 바닥 좌표)
    stick: p.stick,
    mouseLook: def.mouseLook ? p.mouseLook : undefined,
  }));
  const merged = <K extends "input" | "pressed" | "released">(k: K) => (count === 1 ? each[0][k] : new Set(each.flatMap((p) => [...p[k]])));
  const store = state.ecs;

  // 번호 → 위치 색인 (State 밖, 이 스텝 동안 유지)
  // 찾는 일이 적은 틱은 색인을 만들지 않고 테이블마다 이분 탐색한다 (행은 번호 순). 많이 찾으면 그때 한 번 만든다:
  // 엔티티가 수만 개일 때 틱마다 Map 을 채우는 것이 틱 시간의 큰 몫이었다. 테이블 구조가 바뀌면 버리고 다시 만든다
  let index: Map<number, { t: Table; row: number }> | undefined;
  let lookups = 0;
  const find = (id: number): { t: Table; row: number } | undefined => {
    if (!index && ++lookups > LOOKUPS_BEFORE_INDEX) {
      index = new Map();
      for (const t of store.tables) for (let row = 0; row < t.ids.length; row++) index.set(t.ids[row], { t, row });
    }
    if (index) return index.get(id);
    for (const t of store.tables) {
      const row = rowOf(t, id);
      if (row >= 0) return { t, row };
    }
    return undefined;
  };

  // 명령 버퍼: 시스템 하나가 끝날 때마다 적용한다 (순회 중에 테이블 구조가 바뀌지 않게)
  const dead = new Set<number>(); // 삭제 대기
  const pending = new Map<number, RowInit>(); // 생성 대기 (번호 순)
  const adds = new Map<number, Record<string, Component>>(); // 컴포넌트 추가 대기

  const alive = (id: number) => !dead.has(id) && (pending.has(id) || find(id) !== undefined);
  const locate = (id: number) => (dead.has(id) ? undefined : find(id));
  const get = (id: number): Entity | undefined => {
    if (dead.has(id)) return undefined;
    const at = find(id);
    if (at) return viewRow(at.t, at.row);
    const p = pending.get(id);
    return p && viewInit(id, p);
  };
  const addComponent = (id: number, c: string, values: Component = {}) => {
    if (!alive(id)) return;
    const p = pending.get(id);
    if (p) {
      p.components[c] = { ...makeComponent(def, c), ...p.components[c], ...values };
      return;
    }
    const prev = adds.get(id) ?? {};
    prev[c] = { ...prev[c], ...values };
    adds.set(id, prev);
  };

  const flush = () => {
    // 1) 생성: 테이블 끝에 붙인다
    for (const [id, init] of pending) {
      if (dead.has(id)) continue;
      const t = tableFor(store, def, Object.keys(init.components));
      const row = pushRow(t, def, id, init);
      index?.set(id, { t, row });
    }
    pending.clear();
    // 2) 컴포넌트 추가: 같은 테이블이면 값만, 아니면 옛 테이블에서 빼고 새 테이블에 번호 순서로 넣는다
    const moved: [number, Table, RowInit][] = [];
    for (const [id, comps] of adds) {
      const at = find(id);
      if (!at || dead.has(id)) continue;
      const row = readRow(at.t, at.row);
      for (const [c, v] of Object.entries(comps)) row.components[c] = { ...makeComponent(def, c), ...row.components[c], ...v };
      const t = tableFor(store, def, Object.keys(row.components));
      if (t === at.t) {
        for (const [c, v] of Object.entries(comps)) for (const [f, x] of Object.entries(v)) fieldCol(t, `${c}.${f}`)![at.row] = x;
      } else moved.push([id, t, row]);
    }
    adds.clear();
    // 3) 삭제 (+ 이동하는 엔티티의 옛 행): 테이블마다 한 번에 압축, 순서 유지
    const gone = new Set([...dead, ...moved.map(([id]) => id)]);
    if (state.stream && dead.size) state.stream = { gone: streamGone(state.stream.gone, store.tables, dead) }; // 게임이 지운 스트리밍 항목은 그 칸을 다시 올려도 만들지 않는다
    if (gone.size) {
      for (const t of store.tables) {
        if (!t.ids.some((id) => gone.has(id))) continue;
        compact(t, gone);
      }
      index = undefined;
      dead.clear();
    }
    for (const [id, t, row] of moved) {
      insertRow(t, def, id, row);
      index = undefined;
    }
  };

  // spawn 의 at: 그 엔티티 자리·방향을 기본으로 (pos·facing 을 주면 그것이 이긴다)
  const withAt = (o: SpawnOverrides | undefined): SpawnOverrides | undefined => {
    if (o?.at === undefined) return o;
    const src = get(o.at);
    if (!src) throw new Error(`spawn: at 엔티티 ${o.at} 가 없다 (지우기 전에 부른다)`);
    return { ...o, pos: { ...src.pos, ...o.pos }, facing: o.facing ?? src.facing };
  };

  const ctx: Ctx = {
    def,
    game: state,
    input: merged("input"),
    pressed: merged("pressed"),
    released: merged("released"),
    pointer: each.find((p) => p.pointer)?.pointer,
    stick: each.find((p) => p.stick)?.stick,
    mouseLook: each.find((p) => p.mouseLook)?.mouseLook,
    player: (n) => {
      if (!Number.isInteger(n) || n < 1 || n > count) throw new Error(`player: 없는 플레이어 ${n} (game.json players.count 는 ${count})`);
      return each[n - 1];
    },
    rng: createRng(state),
    dt: 1 / def.tickRate,
    music: musicClock(baseDef, state),
    spawn: (prefab, o) =>
      spawnTree(def, prefabRow(def, prefab, withAt(o)), (r) => {
        const id = state.nextId++;
        pending.set(id, r);
        return id;
      }),
    destroy: (id) => {
      if (!alive(id)) return;
      dead.add(id);
      // 자식(parent.id 가 이 번호)도 함께: 다음 틱까지 남아 한 번 더 움직이거나 쏘지 않게. 손자는 재귀로
      for (const t of store.tables) {
        const pid = numCol(t, "parent.id");
        if (pid) for (let r = 0; r < t.ids.length; r++) if (pid[r] === id) ctx.destroy(t.ids[r]);
      }
      for (const [kid, init] of pending) if (init.components.parent?.id === id) ctx.destroy(kid);
    },
    emit: (type, a = 0, b = 0) => {
      if (type === "save" || type === "load" || type === "loaded") throw new Error(`emit: "${type}" 는 진행 저장이 쓰는 이벤트라 낼 수 없다 (저장·불러오기는 ctx.save·ctx.load)`);
      const at = locate(a);
      const p = !at && !dead.has(a) ? pending.get(a)?.core : undefined;
      const src = at ? { x: core(at.t).x[at.row], y: core(at.t).y[at.row] } : p;
      state.events.push(src ? { tick: state.tick, type, a, b, x: Math.round(src.x), y: Math.round(src.y) } : { tick: state.tick, type, a, b });
    },
    events: (...types) => state.events.filter((e) => types.includes(e.type)),
    rows: (...comps) => rowsById(store.tables.filter((t) => t.ids.length > 0 && comps.every((c) => hasAny(t, c)))),
    tables: (...comps) => store.tables.filter((t) => t.ids.length > 0 && comps.every((c) => hasAny(t, c))),
    locate,
    get,
    path: (from, to) => findPath(navMesh(def), from, to),
    flow: (from, to) => flowDir(navMesh(def), from, to),
    alive,
    setField: (id, path, value) => {
      const [comp, field] = splitField(path);
      const fields = componentFields(def, comp);
      if (!fields || !Object.hasOwn(fields, field)) throw new Error(`setField: 없는 컴포넌트 필드 "${path}"`);
      const at = locate(id);
      const col = at && fieldCol(at.t, path);
      if (at && col) col[at.row] = value;
      else addComponent(id, comp, { [field]: value });
    },
    addComponent,
    setFsm: (id, to) => {
      const e = get(id);
      const queued = adds.get(id)?.fsm; // 이 시스템에서 처음 붙여 아직 대기 중인 fsm
      const now = queued && Object.hasOwn(queued, "state") ? queued.state : Object.hasOwn(e?.components ?? {}, "fsm") ? e?.components.fsm.state : undefined;
      if (!e || now === to) return;
      ctx.setField(id, "fsm.state", to);
      ctx.setField(id, "fsm.ticks", 0);
      ctx.emit("fsm", id);
    },
    goto: (scene) => void (next ??= { kind: "goto", scene }),
    push: (scene) => {
      if (!baseDef.scenes || !Object.hasOwn(baseDef.scenes, scene)) throw new Error(`push: 없는 씬 "${scene}"`);
      if (scene === state.scene || state.below.some((b) => b.scene === scene)) throw new Error(`push: 씬 "${scene}" 은 이미 열려 있다`);
      next ??= { kind: "push", scene };
    },
    pop: () => {
      if (!state.below.length) throw new Error(`pop: 씬 "${state.scene}" 아래에 깔린 씬이 없다 (ctx.push 로 올린 씬에서만 내린다)`);
      next ??= { kind: "pop" };
    },
    save: (slot) => void saving.add(slotOf("save", slot)),
    load: (slot) => {
      if (!state.saves[slotOf("load", slot) - 1]) throw new Error(`load: 슬롯 ${slot} 은 비어 있다 (ctx.game.saves[${slot - 1}] 이 null 이 아닌지 먼저 본다)`);
      loading ??= slot;
    },
  };
  for (const ref of def.systems) {
    const sys = Object.hasOwn(systems, ref.use) ? systems[ref.use] : undefined;
    if (!sys) throw new Error(`Unknown system "${ref.use}"`);
    sys.run(ctx, resolved(sys, ref));
    flush();
    // 열 길이가 행 수와 같아야 한다 (타입을 우회한 구조 변경을 바로 잡아낸다: 명령 버퍼로만 생성·삭제)
    for (const t of store.tables) for (const k in t.cols) if (t.cols[k].length !== t.ids.length) throw new Error(`시스템 ${ref.use} 가 테이블 ${t.key} 의 열 ${k} 길이를 직접 바꿨다 (생성·삭제는 ctx.spawn·destroy 로)`);
    if (state.status !== "playing" || next) break;
  }
  // 애니메이션 시계: 이번 틱에 그림이 바뀐 엔티티(새로 태어난 것 포함)는 이 틱부터 처음부터 재생한다. 틱 끝의 그림만 보므로 한 틱 안에서 두 시스템이 차례로 덮어써도 (animate 뒤의 자세 시스템) 매 틱 다시 시작하지 않는다
  const anims = def.animations ?? {};
  for (const t of store.tables) {
    const c = core(t);
    const fadeFrom = fieldCol(t, "crossfade.prev"), fadeStart = numCol(t, "crossfade.prevStart");
    for (let r = 0; r < t.ids.length; r++) {
      const sp = c.sprite[r];
      if (sp === c.animSprite[r]) continue;
      // crossfade: 앞 그림이 애니메이션이었으면 그 이름과 시작 틱을 남긴다 (그리기가 앞 자세에서 섞는다)
      if (fadeFrom && fadeStart) {
        const prev = c.animSprite[r];
        fadeFrom[r] = prev !== null && Object.hasOwn(anims, prev) ? prev : "";
        fadeStart[r] = c.animStart[r] ?? 0;
      }
      c.animSprite[r] = sp;
      if (sp !== null && Object.hasOwn(anims, sp)) c.animStart[r] = state.sceneTick;
    }
    // layer: 겹친 애니메이션을 켜거나 바꾸면 이 틱부터 다시 재생하고, 끄면 끈 틱을 남겼다가 fade 초 뒤에 지운다
    const want = fieldCol(t, "layer.sprite"), shown = fieldCol(t, "layer.shown"), start = numCol(t, "layer.start"), stop = numCol(t, "layer.stop"), fade = numCol(t, "layer.fade"), startMix = numCol(t, "layer.startMix");
    if (want && shown && start && stop && fade && startMix)
      for (let r = 0; r < t.ids.length; r++) {
        if (want[r] !== "" && (want[r] !== shown[r] || stop[r] >= 0)) {
          // 섞는 중(켜지거나 꺼지는 중)에 바꾸면 그때의 비중에서 이어 섞는다 (툭 끊기지 않게)
          startMix[r] = shown[r] === "" ? 0 : layerMix(fade[r], start[r], stop[r], startMix[r], state.sceneTick, def.tickRate);
          (shown[r] = want[r]), (start[r] = state.sceneTick), (stop[r] = -1);
        }
        else if (want[r] === "" && shown[r] !== "" && stop[r] < 0) stop[r] = state.sceneTick;
        else if (want[r] === "" && shown[r] !== "" && state.sceneTick - stop[r] >= fade[r] * def.tickRate) (shown[r] = ""), (stop[r] = -1);
      }
    // 상태 머신·트윈 시계: 이번 틱을 지냈다 (바꾼 틱이 끝나면 1)
    for (const field of ["fsm.ticks", "tween.ticks"]) {
      const ticks = numCol(t, field);
      if (ticks) for (let r = 0; r < ticks.length; r++) ticks[r] += 1;
    }
  }
  store.tables = store.tables.filter((t) => t.ids.length > 0); // 빈 아키타입은 버린다 (해시·덤프를 작게)
  followCamera(def, state, state.sceneTick === 0); // 화면이 이번 틱 결과를 따라간다 (다음 틱의 화면 밖 판정·포인터가 이 값을 쓴다). 씬 첫 틱은 바로 맞춘다 (시스템이 그 틱에 옮긴 시작 위치에)
  // 월드 스트리밍: 이번 틱 결과의 자리로 멀어진 것을 내리고 가까워진 칸을 올린다 (시스템 밖이라 저장소를 바로 고친다)
  if (def.stream)
    streamTick(def, state, followed(def, state), (entry) =>
      spawnTree(def, streamRow(def, entry), (r) => {
        const id = state.nextId++;
        pushRow(tableFor(store, def, Object.keys(r.components)), def, id, r);
        return id;
      }),
    );
  const sc = baseDef.scenes?.[state.scene];
  const status = state.status as Status; // 시스템이 바꿨을 수 있음
  if (status !== "playing" && next?.kind !== "goto") next = undefined; // 승패가 난 틱의 올리기·내리기는 버린다 (승패가 먼저다)
  // 승패에 따른 씬 전환은 맨 아래 씬(올린 씬이 없을 때)에서만 본다
  if (!state.below.length && status === "won" && sc?.onWin) next ??= { kind: "goto", scene: sc.onWin };
  if (!state.below.length && status === "lost" && sc?.onLose) next ??= { kind: "goto", scene: sc.onLose };
  state.held = each.flatMap((p, i) => asPlayer(i + 1, [...p.input])).sort(); // 씬이 바뀌어도 이어진다 (누른 채 넘어온 키는 새로 눌린 게 아니다)
  state.tick++;
  state.sceneTick++;
  if (next?.kind === "goto") {
    const events = state.events;
    state.below = [];
    enterScene(baseDef, state, next.scene);
    state.events = [...events, { tick: state.tick - 1, type: "scene", a: 0, b: 0 }];
  } else if (next?.kind === "push") {
    const events = state.events;
    state.below.push({ scene: state.scene, sceneTick: state.sceneTick, camera: state.camera, ecs: state.ecs, touching: state.touching, held: state.held, ...(state.stream ? { stream: state.stream } : {}) });
    enterScene(baseDef, state, next.scene);
    state.events = events;
  } else if (next?.kind === "pop") {
    const b = state.below.pop()!;
    state.scene = b.scene;
    state.sceneTick = b.sceneTick;
    state.camera = { ...b.camera };
    state.touching = cloneTouching(b.touching);
    state.held = [...new Set([...b.held, ...state.held])].sort(); // 멈춘 동안 뗀 키는 다음 틱에 released 가 나고, 누른 채 돌아온 키는 새로 눌린 게 아니다
    if (b.stream) state.stream = b.stream;
    else delete state.stream;
    state.ecs = cloneStore(b.ecs); // 멈춘 씬은 이전 State 들과 함께 쓰던 것이라, 다음 틱이 고치기 전에 복사한다
  }
  if (next) syncMusic(baseDef, state);
  // 진행 저장: 씬 전환까지 끝난 이 상태가 저장될 판이다. 여기서는 슬롯 요약과 이벤트만 남기고, 실제로 담고 꺼내는 일은 step 을 부른 쪽이 applySaves(save.ts)로 한다
  for (const slot of [...saving].sort((a, b) => a - b)) {
    state.saves[slot - 1] = { ...state.vars };
    state.events.push({ tick: state.tick - 1, type: "save", a: slot, b: 0 });
  }
  if (loading !== undefined) state.events.push({ tick: state.tick - 1, type: "load", a: loading, b: 0 });
  return settle(state);
}

/** 상태에서 처음 나오는 NaN·Infinity 의 경로 (없으면 undefined). JSON 은 이것을 null 로 바꿔 버리므로 상태에 있으면 안 된다 */
function nonFinitePath(v: unknown, path: string): string | undefined {
  if (typeof v === "number") return Number.isFinite(v) ? undefined : path;
  if (typeof v !== "object" || v === null) return undefined;
  for (const [k, x] of Object.entries(v)) {
    const found = nonFinitePath(x, Array.isArray(v) ? `${path}[${k}]` : `${path}.${k}`);
    if (found) return found;
  }
  return undefined;
}

/** 상태 해시 (FNV-1a). 결정론 검증·리플레이 비교·버그 리포트에 사용.
 *  상태에 NaN·Infinity 가 있으면 오류: 대개 없는 값을 읽어 계산한 것이다 (예: ctx.game.tickRate → ctx.def.tickRate). 해시가 조용히 null 로 넘어가지 않게 막는다 */
export function hashState(state: State): string {
  let bad = false;
  const s = JSON.stringify(state, (_k, v: unknown) => {
    if (typeof v === "number" && !Number.isFinite(v)) bad = true;
    return v;
  });
  if (bad) throw new Error(`상태에 숫자가 아닌 값(NaN·Infinity)이 있다: ${nonFinitePath(state, "state")}. 없는 값을 읽어 계산했는지 본다 (npm run sim·node --test 는 타입을 검사하지 않으니 npm run typecheck)`);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}
