// 기능 모듈 motionState: 속도와 onGround 로 엔티티의 움직임 상태(motion.state: idle·run·jump·fall, 보는 방향 facing)를 정한다.
import { core, fieldCol } from "../../engine/sim/ecs.ts";
import { bool, num, opt, stageOf, system, tags } from "../../engine/sim/params.ts";
import type { ComponentDecl, SystemRegistry } from "../../engine/sim/types.ts";

/** 이 모듈 전용 컴포넌트: 움직임 상태 (조립이 이 시스템을 쓰는 게임에 넣는다. 게임의 fsm 과 따로라 보스 단계 같은 게임 상태와 부딪히지 않는다) */
const MOTION: ComponentDecl = { fields: { state: "" }, doc: "motionState 가 정한 움직임 상태 idle·run·jump·fall (자동으로 붙음, animate 의 state: motion.state 로 그림에 잇는다)" };

const motionState = system(
  { tag: tags(), minSpeed: opt(num(), 1), air: opt(bool(), true) },
  "tag 엔티티의 motion.state 를 움직임에 맞춘다: 공중(onGround 가 false)에서 올라가면 jump·내려가면 fall, 가로 속도가 minSpeed px/s 보다 빠르면 run, 아니면 idle. air: false 면 jump·fall 없이 idle·run 만 (중력 없는 게임). 가로 속도가 minSpeed 보다 빠르면 그쪽으로 facing. 그림은 animate { state: motion.state, pictures } 로 잇는다",
  (ctx, p) => {
    for (const t of ctx.tables(p.tag)) {
      const c = core(t);
      const col = fieldCol(t, "motion.state");
      for (let r = 0; r < t.ids.length; r++) {
        const vx = c.vx[r], vy = c.vy[r];
        if (vx > p.minSpeed) c.facing[r] = 1;
        else if (vx < -p.minSpeed) c.facing[r] = -1;
        const airborne = p.air && c.onGround[r] === false;
        const state = airborne && vy < 0 ? "jump" : airborne && vy > 0 ? "fall" : Math.abs(vx) > p.minSpeed ? "run" : "idle";
        // 내부 상태는 전용 컴포넌트 motion. 없으면 붙인다 (이 시스템이 끝나면 반영되어 다음 시스템이 읽는다)
        if (col) col[r] = state;
        else ctx.addComponent(t.ids[r], "motion", { state });
      }
    }
  },
  { components: { motion: MOTION }, stages: stageOf("sense") },
);

export const systems: SystemRegistry = { motionState };
