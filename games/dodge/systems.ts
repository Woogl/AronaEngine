// Dodge 전용 시스템. 빌트인으로 표현하기 어려운 로직만 여기에 TS로 작성한다.
import { num, ref, system } from "../../src/engine/params.ts";
import { builtinSystems } from "../../src/engine/systems.ts";
import type { SystemRegistry } from "../../src/engine/types.ts";

const magnet = system(
  { tag: ref("component"), target: ref("component"), radius: num(), strength: num() },
  "tag 엔티티가 radius 안의 target 쪽으로 x 방향만 끌려옴 (보석 자석)",
  (ctx, p) => {
    const target = ctx.query(p.target)[0];
    if (!target) return;
    for (const e of ctx.query(p.tag)) {
      const dx = target.pos.x - e.pos.x;
      const dy = target.pos.y - e.pos.y;
      const d = Math.hypot(dx, dy);
      e.vel.x = d < p.radius && d > 0 ? (dx / d) * p.strength : 0;
    }
  },
);

export const systems: SystemRegistry = { ...builtinSystems, magnet };
