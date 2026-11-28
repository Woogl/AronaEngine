// 기능 모듈 stomp: 떨어지는 엔티티가 상대를 위에서 밟는다 (옆에서 닿으면 피격 이벤트).
import { core, numCol } from "../../engine/sim/ecs.ts";
import { emits, num, opt, ref, system } from "../../engine/sim/params.ts";
import { forEachCandidate } from "../../engine/sim/spatial.ts";
import { overlaps } from "../../engine/sim/systems.ts";
import type { SystemRegistry } from "../../engine/sim/types.ts";

const stomp = system(
  { a: ref("component"), b: ref("component"), stompEvent: emits(), hitEvent: emits(), bounce: num(), skipIf: opt(ref("numberField")) },
  "a 가 떨어지며 b 위를 밟으면 a 를 튕기고 stompEvent(a,b), 튕겨 오르며 아직 머리와 겹친 동안은 아무 일 없음, 그 밖에 닿으면 hitEvent(a,b). skipIf: a 의 컴포넌트.필드 > 0 이면 hitEvent 없음 (무적)",
  (ctx, p) => {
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
      const head = b.y[j] - b.h[j] / 2;
      if (a.vy[i] > 0 && prevFeet <= head + 6) {
        a.vy[i] = -p.bounce;
        ctx.emit(p.stompEvent, ta.ids[i], tb.ids[j]);
      } else if (a.vy[i] < 0 && prevFeet <= head + 6 + 6) {
        // 밟고 튕겨 오르는 중: 아직 머리와 겹쳐 있어도 피격이 아니다
      } else if (!invincible) ctx.emit(p.hitEvent, ta.ids[i], tb.ids[j]);
    });
  },
);

export const systems: SystemRegistry = { stomp };
