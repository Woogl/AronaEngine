// 월드 스트리밍: 처음 배치(initial·타일맵 프리팹)를 칸으로 나누고, 따라가는 엔티티 둘레의 칸만 State 에 올리고 멀어진 것은 내린다 (씬 stream).
import { compact, core, numCol, type Table } from "./ecs.ts";
import { resolvePrefab } from "./prefabs.ts";
import { tileSpawns } from "./tilemap.ts";
import type { GameDef, State, Vec } from "./types.ts";

/** 올린 엔티티는 range 보다 칸의 이 비율만큼 더 멀어져야 내린다 (칸 경계를 오갈 때 올렸다 내렸다 하지 않게) */
const KEEP = 0.5;
/** range 는 cell 의 이 배수까지 (틱마다 둘레 칸을 모두 훑으므로) */
export const STREAM_MAX_REACH = 16;
/** show 는 cell 의 이 배수까지 */
export const STREAM_MAX_SHOW = 32;

/** 스트리밍하는 씬의 배치: 항목(번호 = streamed.entry)과 칸마다의 항목 번호 */
export interface StreamPlan {
  entries: GameDef["initial"];
  /** 항목 번호 → 그 항목의 칸 (cx = floor(x / cell)) */
  cx: Int32Array;
  cy: Int32Array;
  /** "cx,cy" → 그 칸의 항목 번호들 (번호 순). 늘 올려 두는 항목은 없다 */
  cells: Map<string, number[]>;
  /** 늘 올려 두는 항목 번호들 (stream.always 컴포넌트를 가진 프리팹, 번호 순) */
  always: number[];
  /** 항목 번호 → 늘 올려 두는가 (1) */
  kept: Uint8Array;
}

const plans = new WeakMap<GameDef, StreamPlan>();

/** 그 정의(씬이 적용된 것)의 스트리밍 배치. 정의마다 한 번 만든다 */
export function streamPlan(def: GameDef): StreamPlan {
  let p = plans.get(def);
  if (p) return p;
  const size = def.stream?.cell ?? 1;
  const entries = [...def.initial, ...tileSpawns(def)];
  const keep = def.stream?.always ?? [];
  p = { entries, cx: new Int32Array(entries.length), cy: new Int32Array(entries.length), cells: new Map(), always: [], kept: new Uint8Array(entries.length) };
  for (let i = 0; i < entries.length; i++) {
    const pos = entries[i].pos;
    const cx = Math.floor(pos.x / size), cy = Math.floor(pos.y / size);
    p.cx[i] = cx;
    p.cy[i] = cy;
    const comps = keep.length ? resolvePrefab(def, entries[i].prefab)?.components : undefined;
    if (comps && keep.some((c) => Object.hasOwn(comps, c))) {
      p.always.push(i);
      p.kept[i] = 1;
      continue;
    }
    const key = `${cx},${cy}`, list = p.cells.get(key);
    if (list) list.push(i);
    else p.cells.set(key, [i]);
  }
  plans.set(def, p);
  return p;
}

/** 점 (x, y) 가 focus 중 가장 가까운 것에서 떨어진 거리 (가로·세로 중 큰 쪽) */
function pointGap(focus: readonly Vec[], x: number, y: number): number {
  let best = Infinity;
  for (const f of focus) best = Math.min(best, Math.max(Math.abs(f.x - x), Math.abs(f.y - y)));
  return best;
}

/** 칸 (cx, cy) 의 네모가 focus 중 가장 가까운 것에서 떨어진 거리 (focus 가 칸 안이면 0) */
function cellGap(focus: readonly Vec[], size: number, cx: number, cy: number): number {
  let best = Infinity;
  for (const f of focus) best = Math.min(best, Math.max(cx * size - f.x, f.x - (cx + 1) * size, cy * size - f.y, f.y - (cy + 1) * size, 0));
  return best;
}

/** 처음 배치 중 comp 컴포넌트를 가진 프리팹의 자리들 (씬에 들어갈 때 아직 엔티티가 없으므로 정의에서 찾는다) */
export function streamStart(def: GameDef, comp: string): Vec[] {
  const out: Vec[] = [];
  for (const e of streamPlan(def).entries) {
    const p = resolvePrefab(def, e.prefab);
    if (p?.components && Object.hasOwn(p.components, comp)) out.push({ x: e.pos.x, y: e.pos.y });
  }
  return out;
}

/** focus 에서 reach 안에 걸친 (항목이 있는) 칸들, 가까운 것부터 (같으면 cy·cx 순) */
function nearCells(plan: StreamPlan, focus: readonly Vec[], size: number, reach: number): { gap: number; cx: number; cy: number; key: string }[] {
  const near: { gap: number; cx: number; cy: number; key: string }[] = [];
  const seen = new Set<string>();
  for (const f of focus) {
    // 한 칸 넉넉히 훑고 거리로 거른다 (변이 딱 reach 에 닿은 칸도 양쪽이 같게)
    for (let cy = Math.floor((f.y - reach) / size) - 1; cy <= Math.floor((f.y + reach) / size); cy++)
      for (let cx = Math.floor((f.x - reach) / size) - 1; cx <= Math.floor((f.x + reach) / size); cx++) {
        const key = `${cx},${cy}`;
        if (seen.has(key) || !plan.cells.has(key)) continue;
        seen.add(key);
        const gap = cellGap(focus, size, cx, cy);
        if (gap <= reach) near.push({ gap, cx, cy, key });
      }
  }
  return near.sort((a, b) => a.gap - b.gap || a.cy - b.cy || a.cx - b.cx);
}

/**
 * 한 틱의 스트리밍 (틱 끝, 카메라를 옮긴 뒤). focus 는 따라가는 엔티티들의 자리 (없으면 아무것도 하지 않는다).
 * - 내리기: 지금 자리와 제 칸이 둘 다 focus 에서 range + 칸의 절반보다 멀어진 엔티티 (와 그 자식들) 를 State 에서 뺀다. stream.always 항목은 내리지 않는다.
 * - 올리기: range 안의 칸에서, 살아 있지 않고 게임이 없애지도 않은 (state.stream.gone) 항목을 spawn 으로 만든다. 한 틱에 가장 가까운 칸 하나만 (all 이면 모두: 씬에 들어갈 때).
 * State 만 보고 정하므로 같은 State 면 늘 같은 결과다 (결정론).
 */
export function streamTick(def: GameDef, state: Pick<State, "ecs" | "stream">, focus: readonly Vec[], spawn: (entry: number) => void, all = false) {
  const sd = def.stream;
  if (!sd || !state.stream || focus.length === 0) return;
  const plan = streamPlan(def), size = sd.cell, keep = sd.range + size * KEEP;
  const tables = state.ecs.tables;
  // 내리기
  const out = new Set<number>();
  const here = new Uint8Array(plan.entries.length); // 1 = 살아 있다, 2 = 게임이 없앴다 (내리는 것은 표시하지 않는다)
  for (const t of tables) {
    const entry = numCol(t, "streamed.entry");
    if (!entry) continue;
    const c = core(t);
    for (let r = 0; r < t.ids.length; r++) {
      const e = entry[r];
      if (!plan.kept[e] && pointGap(focus, c.x[r], c.y[r]) > keep && cellGap(focus, size, plan.cx[e], plan.cy[e]) > keep) out.add(t.ids[r]);
      else here[e] = 1;
    }
  }
  if (out.size) {
    for (let grew = true; grew; ) {
      grew = false;
      for (const t of tables) {
        const pid = numCol(t, "parent.id");
        if (pid) for (let r = 0; r < t.ids.length; r++) if (out.has(pid[r]) && !out.has(t.ids[r])) (out.add(t.ids[r]), (grew = true));
      }
    }
    for (const t of tables) if (t.ids.some((id) => out.has(id))) compact(t, out);
    state.ecs.tables = tables.filter((t) => t.ids.length > 0); // 빈 아키타입은 버린다 (step 과 같게)
  }
  // 올리기
  for (const e of state.stream.gone) here[e] = 2;
  for (const e of plan.always) if (!here[e]) spawn(e);
  const near = nearCells(plan, focus, size, sd.range);
  for (const { key } of near) {
    let made = false;
    for (const e of plan.cells.get(key) ?? []) {
      if (here[e]) continue;
      spawn(e);
      made = true;
    }
    if (made && !all) return;
  }
}

/** 그리기만 하는 먼 것 (stream.show): focus 에서 show 안에 걸친 칸마다, State 에 없고 게임이 없애지도 않은 항목 번호들. 그릴 것이 없는 칸은 뺀다.
 *  whole 은 그 칸의 항목 전부인가 (먼 칸은 대개 그렇다) */
export function streamShown(def: GameDef, state: Pick<State, "ecs" | "stream">, focus: readonly Vec[]): { key: string; entries: readonly number[]; whole: boolean }[] {
  const sd = def.stream;
  if (!sd?.show || !state.stream || focus.length === 0) return [];
  const plan = streamPlan(def);
  const here = new Uint8Array(plan.entries.length);
  for (const t of state.ecs.tables) {
    const entry = numCol(t, "streamed.entry");
    if (entry) for (let r = 0; r < entry.length; r++) here[entry[r]] = 1;
  }
  for (const e of state.stream.gone) here[e] = 1;
  const out: { key: string; entries: readonly number[]; whole: boolean }[] = [];
  for (const { key } of nearCells(plan, focus, sd.cell, sd.show)) {
    const all = plan.cells.get(key) ?? [];
    const entries = all.every((e) => !here[e]) ? all : all.filter((e) => !here[e]);
    if (entries.length) out.push({ key, entries, whole: entries === all });
  }
  return out;
}

/** 이 틱에 게임이 지운(ctx.destroy) 엔티티 중 스트리밍 항목인 것을 gone 에 더한 새 목록 (번호 순). 없으면 받은 목록 그대로 */
export function streamGone(gone: readonly number[], tables: readonly Table[], dead: ReadonlySet<number>): readonly number[] {
  const more: number[] = [];
  for (const t of tables) {
    const entry = numCol(t, "streamed.entry");
    if (entry) for (let r = 0; r < t.ids.length; r++) if (dead.has(t.ids[r])) more.push(entry[r]);
  }
  return more.length ? [...gone, ...more].sort((a, b) => a - b) : gone;
}

/** game.json stream 의 오류 (게임·씬마다). sceneOf 는 씬이 적용된 정의 */
export function streamErrors(def: GameDef, sceneOf: (name: string) => GameDef): string[] {
  const errs: string[] = [];
  for (const [where, d] of [["", def], ...Object.keys(def.scenes ?? {}).map((n): [string, GameDef] => [`scenes.${n}.`, sceneOf(n)])] as [string, GameDef][]) {
    const s = d.stream;
    if (!s || (where === "" && def.scenes)) continue; // 씬이 있는 게임의 맨 위 정의는 실행되지 않는다 (물려받은 씬에서 본다)
    const pos = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v > 0;
    if (!pos(s.cell)) errs.push(`${where}stream.cell: 칸 크기(px) 양수`);
    if (!pos(s.range)) errs.push(`${where}stream.range: 양수 (px)`);
    if (pos(s.cell) && pos(s.range) && s.range / s.cell > STREAM_MAX_REACH) errs.push(`${where}stream: range 가 cell 의 ${STREAM_MAX_REACH}배를 넘는다 (cell 을 키운다: 틱마다 둘레 칸을 모두 훑는다)`);
    if (s.show !== undefined && !(pos(s.show) && pos(s.range) && s.show > s.range)) errs.push(`${where}stream.show: range(${s.range}) 보다 큰 수 (px)`);
    if (pos(s.cell) && pos(s.show) && (s.show ?? 0) / s.cell > STREAM_MAX_SHOW) errs.push(`${where}stream: show 가 cell 의 ${STREAM_MAX_SHOW}배를 넘는다 (cell 을 키운다: 프레임마다 그 칸들을 훑는다)`);
    if (s.always !== undefined && !(Array.isArray(s.always) && s.always.every((c) => typeof c === "string"))) errs.push(`${where}stream.always: 컴포넌트 이름 배열`);
    for (const c of Array.isArray(s.always) ? s.always : []) {
      const used = Object.keys(d.prefabs ?? {}).some((pf) => {
        try {
          return Object.hasOwn(resolvePrefab(d, pf)?.components ?? {}, c);
        } catch {
          return true; // extends 순환은 검증기가 따로 거부한다
        }
      });
      if (typeof c === "string" && !used) errs.push(`${where}stream.always: "${c}" 컴포넌트를 가진 프리팹이 없다`);
    }
    if (!d.camera) errs.push(`${where}stream: camera.follow 가 있어야 한다 (따라가는 엔티티 둘레를 올린다)`);
  }
  for (const [name, p] of Object.entries(def.prefabs ?? {})) if (p.components && Object.hasOwn(p.components, "streamed")) errs.push(`prefabs.${name}.components.streamed: 엔진이 붙이는 컴포넌트라 프리팹에 적지 않는다`);
  return errs;
}
