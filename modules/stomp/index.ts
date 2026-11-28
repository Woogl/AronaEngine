// 기능 모듈 stomp: 떨어지는 엔티티가 상대를 위에서 밟는다 (옆에서 닿으면 피격 이벤트).
import { core, numCol } from "../../engine/sim/ecs.ts";
import { emits, num, opt, ref, system } from "../../engine/sim/params.ts";
import { forEachCandidate } from "../../engine/sim/spatial.ts";
import { overlaps } from "../../engine/sim/systems.ts";
import type { ComponentDecl, SystemRegistry } from "../../engine/sim/types.ts";

/** 이 모듈 전용 컴포넌트: 밟은 뒤 남은 유예 틱 (조립이 이 시스템을 쓰는 게임에 넣는다) */
const STOMPER: ComponentDecl = { fields: { grace: 0 }, doc: "stomp 내부 상태: 밟고 튕겨 오른 뒤 hitEvent 를 내지 않는 남은 틱 (자동으로 붙음)" };

const stomp = system(
  { a: ref("component"), b: ref("component"), stompEvent: emits(), hitEvent: emits(), bounce: num(), graceTicks: opt(num(), 8), skipIf: opt(ref("numberField")) },
  "a 가 떨어지며 b 위를 밟으면 a 를 튕기고 stompEvent(a,b), 아니면 hitEvent(a,b). 밟은 뒤 graceTicks 틱 동안은 (튕겨 오르며 아직 겹쳐도) hitEvent 없음. skipIf: a 의 컴포넌트.필드 > 0 이면 hitEvent 없음 (무적)",
  (ctx, p) => {
    // 밟은 뒤 유예 시간을 줄인다
    for (const t of ctx.tables(p.a, "stomper")) {
      const grace = numCol(t, "stomper.grace");
      if (grace) for (let r = 0; r < t.ids.length; r++) if (grace[r] > 0) grace[r] -= 1;
    }
    // 첫 번째로 밟힌 상대만 밟기가 되므로 엔티티 번호 순서로 짝을 맞춘다
    const bs = ctx.rows(p.b);
    forEachCandidate(ctx.rows(p.a), bs, ({ t: ta, row: i }, k) => {
      const a = core(ta);
      const invincible = p.skipIf !== undefined && (numCol(ta, p.skipIf)?.[i] ?? 0) > 0;
      const { t: tb, row: j } = bs[k];
      const b = core(tb);
      if (!overlaps(a, i, b, j)) return;
      // 떨어지는 중이고 지난 틱의 발 위치가 상대 머리 근처보다 위였으면 밟기 (빠르게 떨어져도 놓치지 않게)
      const prevFeet = a.y[i] + a.h[i] / 2 - a.vy[i] * ctx.dt;
      if (a.vy[i] > 0 && prevFeet <= b.y[j] - b.h[j] / 2 + 6) {
        a.vy[i] = -p.bounce;
        const grace = numCol(ta, "stomper.grace");
        if (grace) grace[i] = p.graceTicks;
        else ctx.addComponent(ta.ids[i], "stomper", { grace: p.graceTicks });
        ctx.emit(p.stompEvent, ta.ids[i], tb.ids[j]);
      } else if (!invincible && !((numCol(ta, "stomper.grace")?.[i] ?? 0) > 0)) ctx.emit(p.hitEvent, ta.ids[i], tb.ids[j]);
    });
  },
  { components: { stomper: STOMPER } },
);

export const systems: SystemRegistry = { stomp };
