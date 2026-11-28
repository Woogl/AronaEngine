// Dodge 전용 시스템. 빌트인으로 표현하기 어려운 로직만 여기에 TS로 작성한다.
import { builtinSystems } from "../../src/engine/systems.ts";
import type { System, SystemRegistry } from "../../src/engine/types.ts";

const magnet: System = (ctx, p: { tag: string; target: string; radius: number; strength: number }) => {
  const target = ctx.byTag(p.target)[0];
  if (!target) return;
  for (const e of ctx.byTag(p.tag)) {
    const dx = target.pos.x - e.pos.x;
    const dy = target.pos.y - e.pos.y;
    const d = Math.hypot(dx, dy);
    e.vel.x = d < p.radius && d > 0 ? (dx / d) * p.strength : 0;
  }
};

const loseWhenZero: System = (ctx, p: { var: string }) => {
  if ((ctx.state.vars[p.var] ?? 0) <= 0) ctx.state.status = "lost";
};

export const systems: SystemRegistry = { ...builtinSystems, magnet, loseWhenZero };
