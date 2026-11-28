// 기능 모듈 motionState: 속도와 onGround 로 엔티티의 움직임 상태(fsm.state: idle·run·jump·fall)와 보는 방향(facing)을 정한다.
import { core } from "../../engine/sim/ecs.ts";
import { bool, num, opt, system, tags } from "../../engine/sim/params.ts";
import type { SystemRegistry } from "../../engine/sim/types.ts";

const motionState = system(
  { tag: tags(), minSpeed: opt(num(), 1), air: opt(bool(), true) },
  "tag 엔티티의 fsm.state 를 움직임에 맞춘다: 공중(onGround 가 false)에서 올라가면 jump·내려가면 fall, 가로 속도가 minSpeed px/s 보다 빠르면 run, 아니면 idle. air: false 면 jump·fall 없이 idle·run 만 (중력 없는 게임). 가로 속도가 minSpeed 보다 빠르면 그쪽으로 facing. 그림은 animate 의 pictures 로 잇는다",
  (ctx, p) => {
    for (const t of ctx.tables(p.tag)) {
      const c = core(t);
      for (let r = 0; r < t.ids.length; r++) {
        const vx = c.vx[r], vy = c.vy[r];
        if (vx > p.minSpeed) c.facing[r] = 1;
        else if (vx < -p.minSpeed) c.facing[r] = -1;
        const airborne = p.air && c.onGround[r] === false;
        ctx.setFsm(t.ids[r], airborne && vy < 0 ? "jump" : airborne && vy > 0 ? "fall" : Math.abs(vx) > p.minSpeed ? "run" : "idle");
      }
    }
  },
);

export const systems: SystemRegistry = { motionState };
