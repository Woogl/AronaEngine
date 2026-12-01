// 월드 QA (`npm run sim -- <game> --qa`): 봇이 오래 도는 동안 틱마다 상태를 보며 문제를 자리와 함께 모은다.
//   stuck: 지켜보는 엔티티(카메라 follow, 없으면 player)가 stuckSeconds 동안 cell 만큼도 못 움직였다 (봇이 끼었거나 길이 막혔다)
//   outside: 엔티티 위치가 숫자가 아니거나 월드 밖 (cell 여유)
//   slow: 한 틱(봇 포함)이 budgetMs 를 넘었다 (가장 느린 몇 틱)
//   coverage: 월드를 cell 칸으로 나눠 지켜보는 엔티티가 지나간 칸의 몫과 지도 (# 지나감, . 안 감)
//   sim 층은 시계를 볼 수 없으므로(결정론) 틱 시간은 도구 쪽에서 잰다.
import { performance } from "node:perf_hooks";
import { entities, entitiesWith } from "../engine/sim/ecs.ts";
import { len } from "../engine/sim/math.ts";
import { sceneDef } from "../engine/sim/world.ts";
import type { GameDef, State } from "../engine/sim/types.ts";

export interface QaFinding {
  kind: "stuck" | "outside" | "slow";
  /** 처음 본 틱 */
  tick: number;
  x: number;
  y: number;
  /** 사람이 읽는 한 줄 */
  note: string;
}

export interface QaReport {
  findings: QaFinding[];
  /** 지나간 칸 / 전체 칸 (0..1) */
  coverage: number;
  /** cell 칸 지도 한 줄씩 (# 지나감, . 안 감) */
  map: string[];
  /** 한 틱 평균·가장 긴 ms */
  msPerTick: number;
  worstMs: number;
}

export interface QaOptions {
  /** 칸 크기 (px): 움직였는지·지나간 칸을 이 크기로 본다 */
  cell: number;
  /** 이만큼 (초) 한 칸도 못 움직이면 stuck */
  stuckSeconds: number;
  /** 이보다 긴 틱 (ms) 은 slow */
  budgetMs: number;
  /** slow 는 가장 느린 것 이만큼만 */
  slowest: number;
  /** 처음 이만큼 (초) 은 slow 를 보지 않는다 (JIT 데우기) */
  warmupSeconds: number;
}

export const QA_DEFAULTS: QaOptions = { cell: 240, stuckSeconds: 30, budgetMs: 8, slowest: 5, warmupSeconds: 2 };

/** 지켜볼 엔티티: 지금 씬 카메라 follow 의 첫째 (3D 카메라가 따라가는 것), 없으면 player */
const watched = (state: State, def: GameDef) => entitiesWith(state, sceneDef(def, state.scene).camera?.follow ?? "player")[0];

/** QA 지켜보기를 만든다: 틱마다 onTick(state) (runHeadless 의 onTick), 끝나면 report(). 틱 시간은 onTick 사이 간격이라 봇 시간도 든다 */
export function qaWatch(def: GameDef, options: Partial<QaOptions> = {}) {
  const o = { ...QA_DEFAULTS, ...options };
  const cols = Math.ceil(def.world.width / o.cell), rows = Math.ceil(def.world.height / o.cell);
  const seen = new Uint8Array(cols * rows);
  const findings: QaFinding[] = [];
  const slow: { ms: number; finding: QaFinding }[] = [];
  const outside = new Set<number>();
  let anchor: { x: number; y: number; tick: number } | undefined, reported = false, t0 = 0, total = 0, ticks = 0, worst = 0;
  return {
    onTick(state: State) {
      const now = performance.now(), ms = t0 ? now - t0 : 0;
      if (t0) [total, ticks, worst] = [total + ms, ticks + 1, Math.max(worst, ms)];
      t0 = now;
      const me = watched(state, def);
      if (ms > o.budgetMs && me && state.tick > o.warmupSeconds * def.tickRate) slow.push({ ms, finding: { kind: "slow", tick: state.tick, x: me.pos.x, y: me.pos.y, note: `틱 ${ms.toFixed(1)}ms` } });
      for (const e of entities(state)) {
        const bad = !Number.isFinite(e.pos.x) || !Number.isFinite(e.pos.y) || e.pos.x < -o.cell || e.pos.y < -o.cell || e.pos.x > def.world.width + o.cell || e.pos.y > def.world.height + o.cell;
        if (bad && !outside.has(e.id)) {
          outside.add(e.id);
          findings.push({ kind: "outside", tick: state.tick, x: e.pos.x, y: e.pos.y, note: `엔티티 ${e.id} (${e.prefab ?? "?"}) 가 월드 밖` });
        }
      }
      // 지켜보는 엔티티가 없거나 틱이 되돌아가면 (진행 불러오기) 기준을 버린다
      if (!me || (anchor && state.tick < anchor.tick)) anchor = undefined;
      if (!me) return;
      const cx = Math.floor(me.pos.x / o.cell), cy = Math.floor(me.pos.y / o.cell);
      if (cx >= 0 && cy >= 0 && cx < cols && cy < rows) seen[cy * cols + cx] = 1;
      // 한 칸 넘게 움직이면 기준을 옮긴다. 기준에서 stuckSeconds 넘게 머물면 그 자리를 한 번 낸다
      if (!anchor || len(me.pos.x - anchor.x, me.pos.y - anchor.y) > o.cell) [anchor, reported] = [{ x: me.pos.x, y: me.pos.y, tick: state.tick }, false];
      else if (!reported && state.tick - anchor.tick > o.stuckSeconds * def.tickRate) {
        reported = true;
        findings.push({ kind: "stuck", tick: anchor.tick, x: anchor.x, y: anchor.y, note: `${o.stuckSeconds}초 넘게 칸 (${cx}, ${cy}) 근처에서 못 움직였다` });
      }
    },
    report(): QaReport {
      const map = Array.from({ length: rows }, (_, y) => Array.from({ length: cols }, (_, x) => (seen[y * cols + x] ? "#" : ".")).join(""));
      const slowest = slow.sort((a, b) => b.ms - a.ms).slice(0, o.slowest).map((s) => s.finding);
      return { findings: [...findings, ...slowest], coverage: seen.reduce((a, v) => a + v, 0) / seen.length, map, msPerTick: ticks ? total / ticks : 0, worstMs: worst };
    },
  };
}
