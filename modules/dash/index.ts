// 기능 모듈 dash: 엔티티가 dash 액션으로 바라보는 쪽으로 잠깐 내달린다 (공중 대시는 착지 전 한 번).
import { core, numCol } from "../../engine/sim/ecs.ts";
import { emits, num, opt, ref, stageOf, system, tags } from "../../engine/sim/params.ts";
import type { ComponentDecl, SystemRegistry } from "../../engine/sim/types.ts";

/** 이 모듈 전용 컴포넌트 (조립이 이 시스템을 쓰는 게임에 넣는다) */
const DASH: ComponentDecl = {
  fields: { ticks: 0, cool: 0, air: 0, dir: 0 },
  doc: "dash 내부 상태 (자동으로 붙음): ticks > 0 이면 내달리는 중 (0 으로 두면 끊긴다)",
};

const dash = system(
  {
    tag: tags(),
    action: ref("action"),
    speed: num(),
    dashTicks: num(),
    cooldownTicks: num(),
    ghost: opt(ref("prefab")),
    ghostEveryTicks: opt(num(), 3),
    onlyIf: opt(ref("numberField")),
    skipIf: opt(ref("numberField")),
    event: opt(emits()),
  },
  "action 을 누르면 dashTicks 동안 facing 쪽으로 speed 로 (세로 속도 0, 공중에서는 착지 전 한 번), 끝나고 cooldownTicks 뒤 다시. onlyIf/skipIf 필드 > 0 일 때만/아닐 때만. ghostEveryTicks 마다 ghost 잔상, 시작하면 event. gravity 뒤에 둔다",
  (ctx, p) => {
    for (const t of ctx.tables(p.tag)) {
      const c = core(t);
      const only = p.onlyIf ? numCol(t, p.onlyIf) : undefined;
      const skip = p.skipIf ? numCol(t, p.skipIf) : undefined;
      if (p.onlyIf && !only) continue; // 그 필드가 없는 엔티티는 대시를 못 한다
      const [left, cool, used, dir] = [numCol(t, "dash.ticks"), numCol(t, "dash.cool"), numCol(t, "dash.air"), numCol(t, "dash.dir")];
      for (let r = 0; r < t.ids.length; r++) {
        const id = t.ids[r];
        const pawn = numCol(t, "pawn.player");
        const go = (pawn ? ctx.player(pawn[r]) : ctx).pressed.has(p.action);
        if (!left || !cool || !used || !dir) {
          ctx.addComponent(id, "dash", { ticks: 0, cool: 0, air: 0, dir: 0 }); // 다음 틱부터 쓴다
          continue;
        }
        if (cool[r] > 0) cool[r] -= 1;
        if (c.onGround[r]) used[r] = 0;
        if (go && left[r] === 0 && cool[r] === 0 && !used[r] && !(only && only[r] <= 0) && !(skip && skip[r] > 0)) {
          [left[r], cool[r], dir[r]] = [p.dashTicks, p.dashTicks + p.cooldownTicks, c.facing[r] || 1];
          if (!c.onGround[r]) used[r] = 1;
          if (p.event) ctx.emit(p.event, id);
        }
        if (left[r] === 0) continue;
        if (p.ghost && (p.dashTicks - left[r]) % p.ghostEveryTicks === 0) ctx.spawn(p.ghost, { at: id });
        left[r] -= 1;
        [c.vx[r], c.vy[r]] = [dir[r] * p.speed, 0];
      }
    }
  },
  { components: { dash: DASH }, stages: stageOf("steer") },
);

export const systems: SystemRegistry = { dash };
