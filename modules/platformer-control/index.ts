// 기능 모듈 platformerControl: 플랫포머 캐릭터를 방향 액션과 jump 액션으로 조종한다.
import { core, numCol } from "../../engine/sim/ecs.ts";
import { emits, num, opt, ref, system } from "../../engine/sim/params.ts";
import type { ComponentDecl, SystemRegistry } from "../../engine/sim/types.ts";

/** 이 모듈 전용 컴포넌트: 코요테 타임·점프 버퍼·지난 틱 버튼 (조립이 이 시스템을 쓰는 게임에 넣는다) */
const JUMPER: ComponentDecl = { fields: { coyote: 0, jumpBuf: 0, held: false }, doc: "platformerControl 내부 상태 (자동으로 붙음)" };

const platformerControl = system(
  {
    tag: ref("component"),
    speed: num(),
    jump: num(),
    accel: opt(num()),
    decel: opt(num()),
    airControl: opt(num(), 0.65),
    coyoteTicks: opt(num(), 6),
    bufferTicks: opt(num(), 6),
    jumpCut: opt(num()),
    jumpEvent: opt(emits()),
  },
  "좌우 이동(accel 있으면 가감속, decel 기본 accel)과 점프. 코요테 타임·점프 버퍼 내장, jumpCut(0~1) 이면 일찍 떼면 낮게 점프. 뛰면 jumpEvent",
  (ctx, p) => {
    const i = ctx.input;
    const held = i.has("jump");
    const dir = (i.has("right") ? 1 : 0) - (i.has("left") ? 1 : 0);
    const target = dir * p.speed;
    const init = JUMPER.fields;
    for (const t of ctx.tables(p.tag)) {
      const c = core(t);
      // 내부 상태는 전용 컴포넌트 jumper. 없으면 기본값으로 계산하고 붙인다
      const coyoteCol = numCol(t, "jumper.coyote");
      const bufCol = numCol(t, "jumper.jumpBuf");
      const heldCol = t.cols["jumper.held"] as boolean[] | undefined;
      for (let r = 0; r < t.ids.length; r++) {
        const ground = !!c.onGround[r];
        if (p.accel) {
          // 가속/감속: 목표 속도로 서서히. 공중에서는 airControl 배율
          const rate = (dir ? p.accel : (p.decel ?? p.accel)) * (ground ? 1 : p.airControl) * ctx.dt;
          const dv = target - c.vx[r];
          c.vx[r] += Math.abs(dv) <= rate ? dv : Math.sign(dv) * rate;
        } else c.vx[r] = target;
        // 코요테 타임(발판을 막 벗어나도 잠깐 점프 가능) + 점프 버퍼(착지 직전 입력 기억)
        const wasHeld = heldCol ? heldCol[r] : Boolean(init.held);
        let coyote = ground ? p.coyoteTicks : Math.max(0, (coyoteCol ? coyoteCol[r] : Number(init.coyote)) - 1);
        let buf = held && !wasHeld ? p.bufferTicks : Math.max(0, (bufCol ? bufCol[r] : Number(init.jumpBuf)) - 1);
        if (buf > 0 && coyote > 0) {
          c.vy[r] = -p.jump;
          c.onGround[r] = false;
          coyote = 0;
          buf = 0;
          if (p.jumpEvent) ctx.emit(p.jumpEvent, t.ids[r]);
        }
        // 가변 점프: 올라가는 중에 버튼을 떼면 속도를 줄인다
        if (!held && wasHeld && c.vy[r] < 0 && p.jumpCut !== undefined) c.vy[r] *= p.jumpCut;
        if (coyoteCol && bufCol && heldCol) {
          coyoteCol[r] = coyote;
          bufCol[r] = buf;
          heldCol[r] = held;
        } else ctx.addComponent(t.ids[r], "jumper", { coyote, jumpBuf: buf, held });
      }
    }
  },
  { components: { jumper: JUMPER } },
);

export const systems: SystemRegistry = { platformerControl };
