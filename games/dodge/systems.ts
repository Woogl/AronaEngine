// Dodge 전용 시스템. 빌트인으로 표현하기 어려운 로직만 여기에 TS로 작성한다.
import { core } from "../../src/engine/ecs.ts";
import { num, ref, system } from "../../src/engine/params.ts";
import { builtinSystems } from "../../src/engine/systems.ts";
import type { SystemRegistry } from "../../src/engine/types.ts";

const magnet = system(
  { tag: ref("component"), target: ref("component"), radius: num(), strength: num() },
  "tag 엔티티가 radius 안의 target 쪽으로 x 방향만 끌려옴 (보석 자석)",
  (ctx, p) => {
    // target 컴포넌트를 가진 첫 엔티티 (생성 순서)
    const tt = ctx.tables(p.target).filter((t) => t.ids.length).sort((a, b) => a.ids[0] - b.ids[0])[0];
    if (!tt) return;
    const tx = core(tt).x[0], ty = core(tt).y[0];
    for (const t of ctx.tables(p.tag)) {
      const c = core(t);
      for (let r = 0; r < t.ids.length; r++) {
        const dx = tx - c.x[r];
        const dy = ty - c.y[r];
        const d = Math.hypot(dx, dy);
        c.vx[r] = d < p.radius && d > 0 ? (dx / d) * p.strength : 0;
      }
    }
  },
);

export const systems: SystemRegistry = { ...builtinSystems, magnet };
