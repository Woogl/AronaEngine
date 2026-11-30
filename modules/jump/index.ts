// 기능 모듈 jump: 땅에 있는 엔티티가 jump 액션으로 뛴다 (코요테 타임·점프 버퍼·가변 높이).
import { core, numCol } from "../../engine/sim/ecs.ts";
import { emits, num, oneOf, opt, ref, stageOf, system, tags } from "../../engine/sim/params.ts";
import { heightProblem } from "../../engine/sim/prefabs.ts";
import type { ComponentDecl, SystemRegistry } from "../../engine/sim/types.ts";

/** 이 모듈 전용 컴포넌트: 코요테 타임·점프 버퍼 (조립이 이 시스템을 쓰는 게임에 넣는다) */
const JUMPER: ComponentDecl = { fields: { coyote: 0, jumpBuf: 0, air: 0 }, doc: "jump 내부 상태: 코요테·버퍼 남은 틱, 쓴 공중 점프 수 (자동으로 붙음)" };

const jump = system(
  {
    tag: tags(),
    jump: num(),
    coyoteTicks: opt(num(), 6),
    bufferTicks: opt(num(), 6),
    jumpCut: opt(num()),
    airJumps: opt(ref("numberField")),
    jumpEvent: opt(emits()),
    skipIf: opt(ref("numberField")),
    axis: opt(oneOf(["y", "z"] as const), "y"),
  },
  "jump 액션으로 위로 jump px/s. 땅(onGround)에 있거나 막 벗어난 지 coyoteTicks 안이면 뛰고, 착지 bufferTicks 전에 누른 것도 기억한다. jumpCut(0~1) 이면 올라가는 중에 떼면 속도에 곱해 낮게 뛴다. airJumps 필드 값만큼 공중에서 더 뛴다. 뛰면 jumpEvent. skipIf 필드 > 0 인 엔티티는 건너뛴다 (뛰지도 낮추지도 않는다, 예: 줄에 매달린 동안). 좌우 이동은 inputMove. axis z 는 3D (height.vz, 땅은 move3d)",
  (ctx, p) => {
    const init = JUMPER.fields;
    for (const t of ctx.tables(p.tag)) {
      const c = core(t);
      // 내부 상태는 전용 컴포넌트 jumper. 없으면 기본값으로 계산하고 붙인다
      const coyoteCol = numCol(t, "jumper.coyote");
      const bufCol = numCol(t, "jumper.jumpBuf");
      const airCol = numCol(t, "jumper.air");
      const allowed = p.airJumps ? numCol(t, p.airJumps) : undefined;
      const pawn = numCol(t, "pawn.player");
      const vz = p.axis === "z" ? numCol(t, "height.vz") : undefined;
      const skip = p.skipIf ? numCol(t, p.skipIf) : undefined;
      if (p.axis === "z" && !vz) continue;
      for (let r = 0; r < t.ids.length; r++) {
        if (skip && skip[r] > 0) continue;
        const who = pawn ? ctx.player(pawn[r]) : ctx;
        const pressed = who.pressed.has("jump"), released = who.released.has("jump");
        const ground = !!c.onGround[r];
        // 코요테 타임(발판을 막 벗어나도 잠깐 점프 가능) + 점프 버퍼(착지 직전 입력 기억)
        let coyote = ground ? p.coyoteTicks : Math.max(0, (coyoteCol ? coyoteCol[r] : Number(init.coyote)) - 1);
        let buf = pressed ? p.bufferTicks : Math.max(0, (bufCol ? bufCol[r] : Number(init.jumpBuf)) - 1);
        let air = ground ? 0 : airCol ? airCol[r] : Number(init.air);
        // 땅 점프가 먼저, 못 뛰는데 공중에서 새로 눌렀고 공중 점프가 남았으면 공중 점프
        const airJump = !(buf > 0 && coyote > 0) && pressed && !ground && allowed !== undefined && air < allowed[r];
        if ((buf > 0 && coyote > 0) || airJump) {
          if (vz) vz[r] = p.jump;
          else c.vy[r] = -p.jump;
          c.onGround[r] = false;
          if (airJump) air += 1;
          coyote = 0;
          buf = 0;
          if (p.jumpEvent) ctx.emit(p.jumpEvent, t.ids[r]);
        }
        // 가변 점프: 올라가는 중에 버튼을 떼면 속도를 줄인다
        if (released && p.jumpCut !== undefined) {
          if (vz) vz[r] = vz[r] > 0 ? vz[r] * p.jumpCut : vz[r];
          else if (c.vy[r] < 0) c.vy[r] *= p.jumpCut;
        }
        if (coyoteCol && bufCol && airCol) {
          coyoteCol[r] = coyote;
          bufCol[r] = buf;
          airCol[r] = air;
        } else ctx.addComponent(t.ids[r], "jumper", { coyote, jumpBuf: buf, air });
      }
    }
  },
  { components: { jumper: JUMPER }, stages: stageOf("steer"), check: (p, def) => (p.axis === "z" ? heightProblem(def, p.tag, "tag") : undefined) },
);

export const systems: SystemRegistry = { jump };
