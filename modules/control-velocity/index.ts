// 기능 모듈 controlVelocity: 방향 액션(left/right/up/down)으로 엔티티 속도를 정한다.
import { core } from "../../engine/sim/ecs.ts";
import { num, ref, system } from "../../engine/sim/params.ts";
import type { SystemRegistry } from "../../engine/sim/types.ts";

const controlVelocity = system({ tag: ref("component"), speed: num() }, "액션 left/right/up/down 으로 tag 엔티티 속도 설정", (ctx, p) => {
  const i = ctx.input;
  const vx = ((i.has("right") ? 1 : 0) - (i.has("left") ? 1 : 0)) * p.speed;
  const vy = ((i.has("down") ? 1 : 0) - (i.has("up") ? 1 : 0)) * p.speed;
  for (const t of ctx.tables(p.tag)) {
    const c = core(t);
    for (let r = 0; r < t.ids.length; r++) {
      c.vx[r] = vx;
      c.vy[r] = vy;
    }
  }
});

export const systems: SystemRegistry = { controlVelocity };
