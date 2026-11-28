// 기능 모듈 hurt: 맞은 엔티티가 잠깐 무적(깜빡임)이 되며 튕겨 나고 피격 이벤트를 낸다.
import { core, numCol } from "../../engine/sim/ecs.ts";
import { emits, num, opt, ref, system } from "../../engine/sim/params.ts";
import type { SystemRegistry } from "../../engine/sim/types.ts";

const hurt = system(
  { on: ref("event"), blinkTicks: num(), knockback: opt(num()), event: emits() },
  "이번 틱의 on 이벤트(a=맞은 엔티티, b=맞힌 것)마다, a 가 무적(blink.ticks > 0)이 아니면 blink.ticks=blinkTicks·knockback 이 있으면 위로 튕기고 event(a,b). 한 엔티티는 한 틱에 한 번. 목숨·삭제 같은 반응은 게임 규칙이 event 를 보고 한다. blink.ticks 는 countdown 으로 줄인다",
  (ctx, p) => {
    const events = ctx.state.events;
    const n = events.length; // 이 시스템이 내는 이벤트는 보지 않는다
    const done: number[] = [];
    for (let i = 0; i < n; i++) {
      const ev = events[i];
      if (ev.type !== p.on || ev.a === undefined || done.includes(ev.a)) continue;
      const l = ctx.locate(ev.a);
      if (!l) continue;
      const blink = numCol(l.t, "blink.ticks");
      if (blink && blink[l.row] > 0) continue;
      done.push(ev.a);
      if (blink) blink[l.row] = p.blinkTicks;
      else ctx.setField(ev.a, "blink.ticks", p.blinkTicks);
      if (p.knockback !== undefined) {
        const c = core(l.t);
        c.vy[l.row] = -p.knockback;
        c.onGround[l.row] = false;
      }
      ctx.emit(p.event, ev.a, ev.b);
    }
  },
);

export const systems: SystemRegistry = { hurt };
