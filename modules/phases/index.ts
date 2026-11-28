// 기능 모듈 phases: 수치(변수나 엔티티 필드)가 넘은 구간으로 엔티티의 상태(fsm.state)를 정한다.
import { numCol } from "../../engine/sim/ecs.ts";
import { arr, bool, num, opt, ref, str, system, tags } from "../../engine/sim/params.ts";
import type { SystemRegistry } from "../../engine/sim/types.ts";
import { numVar } from "../../engine/sim/vars.ts";

const phases = system(
  { tag: tags(), var: opt(ref("numberVar")), field: opt(ref("numberField")), states: arr(str()), at: arr(num()), falling: opt(bool(), false) },
  "tag 엔티티마다 값(var 면 그 변수, field 면 엔티티의 그 필드)이 at[i] 에 닿으면 states[i+1], 아니면 states[0] 으로 ctx.setFsm (보스 단계 등). falling 이면 값이 at[i] 이하로 내려갈 때 (남은 체력), 아니면 이상으로 올라갈 때 (쌓인 피해). var·field 중 하나, states 는 at 보다 하나 많게. 값을 바꾸는 시스템 뒤에 둔다",
  (ctx, p) => {
    for (const { t, row } of ctx.rows(p.tag)) {
      const value = p.var !== undefined ? numVar(ctx.game.vars, p.var) : p.field !== undefined ? numCol(t, p.field)?.[row] : undefined;
      if (value === undefined) continue;
      let i = 0;
      while (i < p.at.length && (p.falling ? value <= p.at[i] : value >= p.at[i])) i++;
      ctx.setFsm(t.ids[row], p.states[i]);
    }
  },
  {
    check: (w) => {
      if ((w.var === undefined) === (w.field === undefined)) return "var·field 중 하나만 준다";
      const states = w.states as unknown[], at = w.at as number[];
      if (states.length !== at.length + 1) return `states 는 at 보다 하나 많아야 한다 (states ${states.length}개, at ${at.length}개)`;
      for (let i = 1; i < at.length; i++) if (w.falling === true ? at[i] >= at[i - 1] : at[i] <= at[i - 1]) return `at 은 ${w.falling === true ? "내려가는" : "올라가는"} 순서로`;
      return undefined;
    },
  },
);

export const systems: SystemRegistry = { phases };
