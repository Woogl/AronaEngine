// 프로파일러 (`npm run sim -- <game> --profile`): 시스템마다 걸린 시간을 재도록 시스템 목록을 감싸고, 한 틱의 시간이 어디에 쓰이는지 표로 낸다.
//   sim 층은 시계를 볼 수 없으므로(결정론) 재는 일은 도구 쪽에서 한다: 감싼 시스템은 같은 일을 하고 시간만 더 잰다 (결과·해시는 그대로).
import { performance } from "node:perf_hooks";
import { buildFrame } from "../engine/sim/draw.ts";
import { entityCount } from "../engine/sim/ecs.ts";
import type { GameDef, State, SystemRegistry } from "../engine/sim/types.ts";

export interface ProfileRow {
  /** 시스템 이름, 또는 "(엔진)"·"(그리기 목록)" */
  name: string;
  /** 틱(프레임)당 평균 ms */
  ms: number;
  /** 한 틱 시간에서 차지하는 몫 % (그리기 목록은 틱 밖이라 틱 시간에 견준 값) */
  share: number;
  /** 틱당 불린 횟수 */
  calls: number;
}

/** 시스템 목록을 감싼다: systems 는 step 에 그대로 넘기고, 다 돌린 뒤 rows(돌린 틱 수, 걸린 전체 ms, 마지막 상태)로 표를 받는다 */
export function profiled(def: GameDef, registry: SystemRegistry) {
  const spent = new Map<string, { ms: number; calls: number }>();
  const systems: SystemRegistry = {};
  for (const [name, sys] of Object.entries(registry)) {
    const at = { ms: 0, calls: 0 };
    spent.set(name, at);
    systems[name] = {
      ...sys,
      run: (ctx, p) => {
        const t0 = performance.now();
        sys.run(ctx, p);
        at.ms += performance.now() - t0;
        at.calls++;
      },
    };
  }
  return {
    systems,
    rows(ticks: number, totalMs: number, final: State): { entities: number; msPerTick: number; rows: ProfileRow[] } {
      const n = Math.max(1, ticks), perTick = totalMs / n;
      const share = (ms: number) => +((ms / Math.max(perTick, 1e-9)) * 100).toFixed(1);
      const rows: ProfileRow[] = [...spent].filter(([, v]) => v.calls > 0).map(([name, v]) => ({ name, ms: v.ms / n, share: share(v.ms / n), calls: +(v.calls / n).toFixed(2) }));
      const inSystems = rows.reduce((s, r) => s + r.ms, 0);
      // 시스템 밖에서 쓴 시간: State 복사, 명령 버퍼 적용, 카메라·타이머, 봇, 저장
      rows.push({ name: "(엔진·봇)", ms: Math.max(0, perTick - inSystems), share: share(Math.max(0, perTick - inSystems)), calls: 1 });
      rows.sort((a, b) => b.ms - a.ms);
      // 그리기 목록은 틱이 아니라 프레임마다 만든다: 마지막 상태로 따로 잰다
      for (let i = 0; i < 3; i++) buildFrame(def, final);
      const t0 = performance.now();
      for (let i = 0; i < FRAME_SAMPLES; i++) buildFrame(def, final);
      const frameMs = (performance.now() - t0) / FRAME_SAMPLES;
      rows.push({ name: "(그리기 목록)", ms: frameMs, share: share(frameMs), calls: 1 });
      for (const r of rows) r.ms = +r.ms.toFixed(4);
      return { entities: entityCount(final), msPerTick: +perTick.toFixed(4), rows };
    },
  };
}

/** 그리기 목록 시간을 재는 횟수 */
const FRAME_SAMPLES = 20;
