// 기능 모듈 followPointer: 엔티티가 포인터(마우스/터치) 쪽으로 움직인다.
import { core, numCol } from "../../engine/sim/ecs.ts";
import { num, opt, ref, stageOf, system, tags } from "../../engine/sim/params.ts";
import type { ComponentDecl, SystemRegistry } from "../../engine/sim/types.ts";
import { len } from "../../engine/sim/math.ts";

/** 이 모듈 전용 컴포넌트: action 없이 따라갈 때 지난 틱 포인터와 따라가는 중인지 (조립이 이 시스템을 쓰는 게임에 넣는다) */
const CHASER: ComponentDecl = {
  fields: { x: 0, y: 0, seen: 0, on: 0 },
  doc: "followPointer 내부 상태: 지난 틱 포인터 자리(seen 이 1 일 때), 포인터가 움직여 따라가는 중이면 on 1 (자동으로 붙음)",
};

const followPointer = system(
  { tag: tags(), speed: num(), action: opt(ref("action")), deadZone: opt(num(), 4) },
  "포인터(마우스/터치) 쪽으로 speed 로 이동. action 이 있으면 누르는 동안만, 없으면 포인터가 움직이면(누르지 않아도) 그 자리에 닿을 때까지 따라간다 (닿은 뒤 포인터가 가만히 있으면 앞 이동 시스템(inputMove 등)의 속도를 덮지 않는다). game.json 에 pointer: true 필요",
  (ctx, p) => {
    for (const t of ctx.tables(p.tag)) {
      const c = core(t);
      const pawn = numCol(t, "pawn.player");
      const lx = numCol(t, "chaser.x"), ly = numCol(t, "chaser.y");
      const seen = numCol(t, "chaser.seen"), on = numCol(t, "chaser.on");
      for (let r = 0; r < t.ids.length; r++) {
        const who = pawn ? ctx.player(pawn[r]) : ctx;
        const pt = who.pointer;
        let chase: boolean;
        if (p.action) chase = !!pt && who.input.has(p.action);
        else {
          // 누르지 않고 따라가기: 포인터가 지난 틱과 다른 자리면 따라가기 시작, 닿으면 멈춘다
          const was = { x: lx ? lx[r] : 0, y: ly ? ly[r] : 0, seen: seen ? seen[r] : 0, on: on ? on[r] : 0 };
          const moved = !!pt && (!was.seen || pt.x !== was.x || pt.y !== was.y);
          chase = !!pt && (moved || !!was.on);
          const next = { x: pt ? pt.x : 0, y: pt ? pt.y : 0, seen: pt ? 1 : 0, on: chase ? 1 : 0 };
          if (pt && chase) {
            // 이번 틱에 닿으면(남은 거리가 한 틱 이동 안) 다음 틱부터는 멈춘다: 그 뒤 속도는 앞 이동 시스템(inputMove 등)이 정한다
            const dx = pt.x - c.x[r], dy = pt.y - c.y[r];
            const reach = Math.max(p.deadZone, p.speed * ctx.dt);
            if (dx * dx + dy * dy <= reach * reach) next.on = 0;
          }
          if (lx && ly && seen && on) (lx[r] = next.x), (ly[r] = next.y), (seen[r] = next.seen), (on[r] = next.on);
          else ctx.addComponent(t.ids[r], "chaser", next);
        }
        if (!chase || !pt) continue;
        const dx = pt.x - c.x[r], dy = pt.y - c.y[r];
        const d = len(dx, dy);
        const k = d > p.deadZone ? Math.min(p.speed, d / ctx.dt) / d : 0;
        c.vx[r] = dx * k;
        c.vy[r] = dy * k;
      }
    }
  },
  { pointer: true, components: { chaser: CHASER }, stages: stageOf("steer") },
);

export const systems: SystemRegistry = { followPointer };
