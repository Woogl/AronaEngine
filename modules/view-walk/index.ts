// 기능 모듈 viewWalk: 엔티티가 시점 각도(yaw 변수) 기준으로 앞뒤·옆으로 걷는다.
import { core } from "../../engine/sim/ecs.ts";
import { cosSin } from "../../engine/sim/math.ts";
import { num, ref, stageOf, system, tags } from "../../engine/sim/params.ts";
import type { SystemRegistry } from "../../engine/sim/types.ts";
import { numVar } from "../../engine/sim/vars.ts";

const viewWalk = system(
  { tag: tags(), yaw: ref("numberVar"), speed: num(), accel: num() },
  "tag 엔티티를 yaw 변수(도, 바닥 평면에서 보는 쪽) 기준으로 걷게 한다: up 앞·down 뒤·left·right 옆걸음 (스틱이면 그 세기로, 대각선도 speed 를 넘지 않는다). 속도는 초당 accel 배로 목표에 다가가고, 손을 떼면 1px/초 아래에서 멈춘다. 벽·땅은 move3d 가 맡는다",
  (ctx, p) => {
    const [cy, sy] = cosSin(numVar(ctx.game.vars, p.yaw));
    let fwd = (ctx.input.has("up") ? 1 : 0) - (ctx.input.has("down") ? 1 : 0);
    let side = (ctx.input.has("right") ? 1 : 0) - (ctx.input.has("left") ? 1 : 0);
    if (ctx.stick) [fwd, side] = [-ctx.stick.y, ctx.stick.x];
    const len = Math.sqrt(fwd * fwd + side * side);
    if (len > 1) [fwd, side] = [fwd / len, side / len];
    const tx = (cy * fwd - sy * side) * p.speed, ty = (sy * fwd + cy * side) * p.speed;
    const k = Math.min(1, p.accel * ctx.dt);
    for (const t of ctx.tables(p.tag)) {
      const c = core(t);
      for (let r = 0; r < t.ids.length; r++) {
        [c.vx[r], c.vy[r]] = [c.vx[r] + (tx - c.vx[r]) * k, c.vy[r] + (ty - c.vy[r]) * k];
        if (!tx && !ty && Math.abs(c.vx[r]) + Math.abs(c.vy[r]) < 1) [c.vx[r], c.vy[r]] = [0, 0]; // 손을 떼면 끝내 멈춘다 (한없이 미끄러지지 않게)
      }
    }
  },
  { stages: stageOf("steer") },
);

export const systems: SystemRegistry = { viewWalk };
