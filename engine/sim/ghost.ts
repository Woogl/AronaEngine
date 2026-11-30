// 고스트 (game.json ghost): 한 판에서 tag 엔티티가 씬마다 지나간 모습(자리·그림·자세)을 틱 몇 개마다 담고, 다른 판의 그리기 State 에 반투명하게 끼워 넣는다 (보이기만, 시뮬레이션 State 는 그대로).
import { core, fieldCol, numCol, pushRow, readRow, tableFor, type EcsStore, type RowInit, type Table } from "./ecs.ts";
import type { GameDef, State } from "./types.ts";

/** 씬 하나에서 tag 엔티티가 지나간 모습. frames 는 GHOST_EVERY 틱마다 GHOST_STRIDE 개 숫자 (씬 시계 sceneTick 0 부터) */
export interface Ghost {
  scene: string;
  /** 씬 시작부터 finish 이벤트까지 걸린 씬 틱 (작을수록 좋은 기록) */
  ticks: number;
  /** 처음 담은 틱의 엔티티 (컴포넌트 구성·색·크기. 그릴 때 자리·그림·자세만 frames 값으로 바꾼다) */
  row: RowInit;
  /** frames 의 그림 번호 → 그림 이름 */
  sprites: string[];
  frames: number[];
}

/** 모습을 담는 간격 (틱). 사이는 이어서(보간) 그린다 */
export const GHOST_EVERY = 3;
/** 한 모습의 숫자: x, y, vx, facing(없으면 0), 그림 번호(-1 = 그림 없음, -2 = 엔티티 없음), 애니메이션이 시작된 지 지난 틱(-1 = 없음), height.z, look.angle, look.scale, tilt.x·y·z·w */
export const GHOST_STRIDE = 13;
/** 고스트 엔티티의 번호: 게임 엔티티 번호(0 부터)와 겹치지 않고, 같은 z 에서 가장 먼저 그려져 진짜 엔티티 뒤에 깔린다 */
const GHOST_ID = -1;
/** 고스트를 그리는 모습: 반투명 + 하늘색으로 물들이기 */
const GHOST_LOOK = { alpha: 0.55, tint: "#a8f0ff", mix: 0.55 };

const round2 = (n: number) => Math.round(n * 100) / 100;
const round4 = (n: number) => Math.round(n * 10000) / 10000;

/** 지금 판에서 씬 하나를 따라가며 담는 중인 고스트 */
export interface GhostTrack {
  ghost: Ghost;
  /** 마지막으로 담은 씬 틱 (씬을 다시 시작하면 작아진다) */
  last: number;
  /** 마지막으로 본 씬 틱 */
  now: number;
}

/** 이번 틱에 finish 이벤트가 났으면 track 의 기록 (씬 틱). 이벤트가 난 틱에 씬이 바뀌었으면(골에 닿아 결과 씬으로) 그 씬의 마지막 틱 다음 */
export function finishTicks(state: State, track: GhostTrack | undefined, finish: string): number | undefined {
  if (!track || !state.events.some((e) => e.type === finish)) return undefined;
  return state.scene === track.ghost.scene && state.sceneTick > track.now ? state.sceneTick : track.now + 1;
}

/** 이번 틱의 tag 엔티티 모습을 track 에 담는다 (맨 위 씬만, GHOST_EVERY 틱마다). 씬이 바뀌거나 다시 시작했으면 새 track 을 돌려준다 */
export function sampleGhost(state: State, tag: string, track: GhostTrack | undefined): GhostTrack | undefined {
  const t = state.sceneTick;
  // 담던 씬 위에 다른 씬(일시정지 등)을 올린 동안은 그 씬의 시계도 멈춰 있다: 버리지 않고 기다린다
  if (track && track.ghost.scene !== state.scene && state.below.some((b) => b.scene === track?.ghost.scene)) return track;
  if (track && (track.ghost.scene !== state.scene || t < track.last)) track = undefined;
  const found = firstWith(state.ecs, tag);
  if (!track) {
    if (!found) return undefined; // 엔티티가 나오기 전 (타이틀 화면 등)
    track = { ghost: { scene: state.scene, ticks: 0, row: readRow(found.t, found.row), sprites: [], frames: [] }, last: -1, now: t };
  }
  track.now = t;
  if (t === track.last || t % GHOST_EVERY !== 0) return track;
  track.last = t;
  const g = track.ghost, frames = g.frames, at = (t / GHOST_EVERY) * GHOST_STRIDE;
  const pose = found ? poseOf(g, found.t, found.row, t) : hidden();
  // 건너뛴 칸(담기 시작하기 전·씬 시계가 이어 세지 않은 틱)은 바로 앞 모습(처음이면 지금 모습)으로 채운다
  while (frames.length < at) frames.push(...(frames.length ? frames.slice(-GHOST_STRIDE) : pose));
  if (frames.length > at) frames.length = at;
  frames.push(...pose);
  return track;
}

function poseOf(g: Ghost, tb: Table, r: number, t: number): number[] {
  const c = core(tb), sprite = c.sprite[r];
  let si = -1;
  if (sprite !== null) {
    si = g.sprites.indexOf(sprite);
    if (si < 0) si = g.sprites.push(sprite) - 1;
  }
  const n = (path: string, d: number) => numCol(tb, path)?.[r] ?? d;
  const anim = c.animStart[r];
  return [round2(c.x[r]), round2(c.y[r]), round2(c.vx[r]), c.facing[r] ?? 0, si, anim === null ? -1 : t - anim, round2(n("height.z", 0)), round2(n("look.angle", 0)), round4(n("look.scale", 1)), round4(n("tilt.x", 0)), round4(n("tilt.y", 0)), round4(n("tilt.z", 0)), round4(n("tilt.w", 1))];
}

const hidden = () => [0, 0, 0, 0, -2, -1, 0, 0, 1, 0, 0, 0, 1];

function firstWith(ecs: EcsStore, tag: string): { t: Table; row: number } | undefined {
  let best: { t: Table; row: number } | undefined;
  for (const t of ecs.tables) if (t.components.includes(tag) && t.ids.length && (!best || t.ids[0] < best.t.ids[best.row])) best = { t, row: 0 };
  return best;
}

/** 그리기용 State: ghost 의 씬이 화면에 있으면(맨 위든 아래 깔린 씬이든) 그 씬 시계의 고스트 모습을 엔티티 하나로 더한다. 없거나 기록이 끝났으면 state 그대로 */
export function withGhost(def: GameDef, state: State, ghost: Ghost): State {
  if (state.scene === ghost.scene) {
    const ecs = ghostStore(def, state.ecs, ghost, state.sceneTick);
    return ecs ? { ...state, ecs } : state;
  }
  const i = state.below.findIndex((b) => b.scene === ghost.scene);
  if (i < 0) return state;
  const ecs = ghostStore(def, state.below[i].ecs, ghost, state.below[i].sceneTick);
  return ecs ? { ...state, below: state.below.map((b, j) => (j === i ? { ...b, ecs } : b)) } : state;
}

function ghostStore(def: GameDef, ecs: EcsStore, ghost: Ghost, tick: number): EcsStore | undefined {
  const f = ghost.frames, S = GHOST_STRIDE, count = Math.floor(f.length / S);
  const pos = tick / GHOST_EVERY, i = Math.floor(pos);
  if (i >= count || f[i * S + 4] === -2) return undefined;
  const j = Math.min(i + 1, count - 1), k = f[j * S + 4] === -2 ? 0 : pos - i;
  const a = (n: number) => f[i * S + n], mix = (n: number) => a(n) + (f[j * S + n] - a(n)) * k;
  const si = a(4), age = a(5);
  const row = ghost.row;
  // 그림에 쓰이지 않거나 고스트에 맞지 않는 것(빛·버튼·글자·화면 고정)은 빼고 그린다
  const { glow: _g, button: _b, label: _l, screen: _s, ...kept } = row.components;
  const components: RowInit["components"] = { ...kept, look: { ...row.components.look, angle: mix(7), scale: mix(8), ...GHOST_LOOK } };
  if (components.height) components.height = { ...components.height, z: mix(6) };
  if (components.tilt) {
    // 쿼터니언: 이어서 섞은 뒤 길이를 1 로 (가까운 쪽으로 돌도록 부호를 맞춘다)
    const q0 = [a(9), a(10), a(11), a(12)], q1 = [f[j * S + 9], f[j * S + 10], f[j * S + 11], f[j * S + 12]];
    const sign = q0[0] * q1[0] + q0[1] * q1[1] + q0[2] * q1[2] + q0[3] * q1[3] < 0 ? -1 : 1;
    const q = q0.map((v, n) => v + (sign * q1[n] - v) * k), len = Math.sqrt(q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3]) || 1;
    components.tilt = { x: q[0] / len, y: q[1] / len, z: q[2] / len, w: q[3] / len };
  }
  const sprite = si >= 0 ? (ghost.sprites[si] ?? null) : null;
  const init: RowInit = {
    prefab: row.prefab,
    core: { ...row.core, x: mix(0), y: mix(1), vx: a(2), vy: 0, facing: a(3) === 0 ? null : a(3), sprite, animSprite: sprite, animStart: age < 0 ? null : tick - (age + (tick - i * GHOST_EVERY)) },
    components,
  };
  const store: EcsStore = { tables: [] };
  const t = tableFor(store, def, [...new Set([...Object.keys(components)])]);
  pushRow(t, def, GHOST_ID, init);
  // 고스트는 깜빡임(blink)·번쩍임(flash) 없이 늘 같은 모습
  for (const path of ["blink.ticks", "flash.ticks"]) {
    const col = fieldCol(t, path);
    if (col) col[0] = 0;
  }
  return { tables: [...ecs.tables, t] };
}

/** 읽어 온 JSON 이 Ghost 꼴이면 돌려준다 (아니면 undefined) */
export function asGhost(v: unknown): Ghost | undefined {
  if (typeof v !== "object" || v === null) return undefined;
  const { scene, ticks, row, sprites, frames } = v as Record<string, unknown>;
  const okRow = typeof row === "object" && row !== null && typeof (row as RowInit).prefab === "string" && typeof (row as RowInit).core === "object" && typeof (row as RowInit).components === "object";
  const ok = typeof scene === "string" && typeof ticks === "number" && okRow && Array.isArray(sprites) && sprites.every((s) => typeof s === "string") && Array.isArray(frames) && frames.every((n) => typeof n === "number") && frames.length % GHOST_STRIDE === 0;
  return ok ? (v as Ghost) : undefined;
}
