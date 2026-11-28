// 기능 모듈 hurt: 맞은 엔티티가 잠깐 무적이 되며 깜빡이고 튕겨 나고 피격 이벤트를 낸다.
import { core, numCol } from "../../engine/sim/ecs.ts";
import { emits, num, opt, ref, system } from "../../engine/sim/params.ts";
import type { ComponentDecl, SystemRegistry } from "../../engine/sim/types.ts";

/** 이 모듈 전용 컴포넌트: 남은 무적 틱 (조립이 이 시스템을 쓰는 게임에 넣는다) */
const HURTABLE: ComponentDecl = { fields: { ticks: 0 }, doc: "hurt 내부 상태: 남은 무적 틱. 무적인지는 hurt 만 정한다 (자동으로 붙음)" };

const hurt = system(
  { on: ref("event"), invulnTicks: num(), knockback: opt(num()), event: emits() },
  "이번 틱의 on 이벤트(a=맞은 엔티티, b=맞힌 것)마다, a 가 무적이 아니면 invulnTicks 동안 무적(hurtable.ticks)·같은 시간 깜빡임(blink.ticks, countdown 으로 줄인다)·knockback 이 있으면 위로 튕기고 event(a,b). 한 엔티티는 한 틱에 한 번. 게임마다 한 번만 둔다 (남은 무적 틱을 실행마다 줄이므로 on 이 여럿이면 overlap 이벤트 이름을 하나로 모은다). 무적인지는 이 시스템만 정한다 (overlap·stomp 는 무적이어도 이벤트를 낸다). 목숨·삭제 같은 반응은 게임 규칙이 event 를 보고 한다",
  (ctx, p) => {
    // 남은 무적 시간을 줄인다 (맞은 틱에서 invulnTicks 틱 뒤에 다시 맞는다)
    for (const t of ctx.tables("hurtable")) {
      const left = numCol(t, "hurtable.ticks");
      if (left) for (let r = 0; r < t.ids.length; r++) if (left[r] > 0) left[r] -= 1;
    }
    const events = ctx.state.events;
    const n = events.length; // 이 시스템이 내는 이벤트는 보지 않는다
    const done: number[] = [];
    for (let i = 0; i < n; i++) {
      const ev = events[i];
      if (ev.type !== p.on || ev.a === undefined || done.includes(ev.a)) continue;
      const l = ctx.locate(ev.a);
      if (!l) continue;
      const left = numCol(l.t, "hurtable.ticks");
      if (left && left[l.row] > 0) continue;
      done.push(ev.a);
      if (left) left[l.row] = p.invulnTicks;
      else ctx.addComponent(ev.a, "hurtable", { ticks: p.invulnTicks });
      ctx.setField(ev.a, "blink.ticks", p.invulnTicks);
      if (p.knockback !== undefined) {
        const c = core(l.t);
        c.vy[l.row] = -p.knockback;
        c.onGround[l.row] = false;
      }
      ctx.emit(p.event, ev.a, ev.b);
    }
  },
  { components: { hurtable: HURTABLE } },
);

export const systems: SystemRegistry = { hurt };
