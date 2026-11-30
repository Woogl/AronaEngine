// 기능 모듈 crash: 두 몸이 닿은 이벤트에서 빠르게 달리던 엔티티만 골라 부딪힘 이벤트를 낸다.
import { emits, num, ref, system } from "../../engine/sim/params.ts";
import type { SystemRegistry } from "../../engine/sim/types.ts";

const crash = system({ on: ref("event"), tag: ref("component"), speed: num(), event: emits() }, "on 이벤트(두 몸이 닿았다)에 tag 엔티티가 끼어 있고 그 속력이 speed 를 넘으면 event(a=tag 엔티티)를 틱마다 한 번", (ctx, p) => {
  for (const { a, b } of ctx.events(p.on)) {
    for (const id of [a, b]) {
      const e = ctx.get(id);
      if (!e || !Object.hasOwn(e.components, p.tag) || e.vel.x * e.vel.x + e.vel.y * e.vel.y < p.speed * p.speed) continue;
      ctx.emit(p.event, id);
      return;
    }
  }
});

export const systems: SystemRegistry = { crash };
