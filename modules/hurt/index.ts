// 기능 모듈 hurt: 맞은 엔티티가 잠깐 무적이 되며 깜빡이고 피격 이벤트를 낸다.
import { numCol } from "../../engine/sim/ecs.ts";
import { emits, num, ref, system } from "../../engine/sim/params.ts";
import type { ComponentDecl, SystemRegistry } from "../../engine/sim/types.ts";

/** 이 모듈 전용 컴포넌트: 남은 무적 틱 (조립이 이 시스템을 쓰는 게임에 넣는다) */
const HURTABLE: ComponentDecl = { fields: { ticks: 0 }, doc: "남은 무적 틱 (자동)" };

const hurt = system(
  { on: ref("event"), invulnTicks: num(), event: emits() },
  "on 이벤트(a=맞은 것, b=맞힌 것)마다 a 가 무적이 아니면 invulnTicks 동안 무적·깜빡임(blink.ticks, countdown 으로 줄인다)·event(a,b) (밀려나기는 knockback 의 on 에 event 를). 한 엔티티는 한 틱에 한 번, 게임마다 한 줄 (on 이 여럿이면 overlap 이벤트 이름을 하나로). overlap·stomp 는 무적이어도 이벤트를 내니 목숨 같은 반응은 event 를 본다",
  (ctx, p) => {
    // 남은 무적 시간을 줄인다 (맞은 틱에서 invulnTicks 틱 뒤에 다시 맞는다)
    for (const t of ctx.tables("hurtable")) {
      const left = numCol(t, "hurtable.ticks");
      if (left) for (let r = 0; r < t.ids.length; r++) if (left[r] > 0) left[r] -= 1;
    }
    const done: number[] = [];
    for (const ev of ctx.events(p.on)) {
      if (done.includes(ev.a)) continue;
      const l = ctx.locate(ev.a);
      if (!l) continue;
      const left = numCol(l.t, "hurtable.ticks");
      if (left && left[l.row] > 0) continue;
      done.push(ev.a);
      if (left) left[l.row] = p.invulnTicks;
      else ctx.addComponent(ev.a, "hurtable", { ticks: p.invulnTicks });
      ctx.setField(ev.a, "blink.ticks", p.invulnTicks);
      ctx.emit(p.event, ev.a, ev.b);
    }
  },
  { components: { hurtable: HURTABLE } },
);

export const systems: SystemRegistry = { hurt };
