// 기능 모듈 followPointer: 엔티티가 포인터(마우스/터치) 쪽으로 움직인다.
import { core, numCol } from "../../engine/sim/ecs.ts";
import { num, opt, ref, stageOf, system, tags } from "../../engine/sim/params.ts";
import type { SystemRegistry } from "../../engine/sim/types.ts";

const followPointer = system(
  { tag: tags(), speed: num(), action: opt(ref("action")), deadZone: opt(num(), 4) },
  "포인터(마우스/터치) 쪽으로 speed 로 이동. action 이 있으면 누르는 동안만. game.json 에 pointer: true 필요",
  (ctx, p) => {
    for (const t of ctx.tables(p.tag)) {
      const c = core(t);
      const pawn = numCol(t, "pawn.player");
      for (let r = 0; r < t.ids.length; r++) {
        const who = pawn ? ctx.player(pawn[r]) : ctx;
        const pt = who.pointer;
        if (!pt || (p.action && !who.input.has(p.action))) continue;
        const dx = pt.x - c.x[r], dy = pt.y - c.y[r];
        const d = Math.sqrt(dx * dx + dy * dy);
        const k = d > p.deadZone ? Math.min(p.speed, d / ctx.dt) / d : 0;
        c.vx[r] = dx * k;
        c.vy[r] = dy * k;
      }
    }
  },
  { pointer: true, stages: stageOf("steer") },
);

export const systems: SystemRegistry = { followPointer };
