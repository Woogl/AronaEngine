// 기능 모듈 inputMove: 방향 액션(left/right/up/down)으로 엔티티 속도를 정한다.
import { core, numCol } from "../../engine/sim/ecs.ts";
import { num, oneOf, opt, ref, stageOf, system, tags } from "../../engine/sim/params.ts";
import type { SystemRegistry } from "../../engine/sim/types.ts";

const inputMove = system(
  {
    tag: tags(),
    speed: num(),
    axes: opt(oneOf(["xy", "x"]), "xy"),
    accel: opt(num()),
    decel: opt(num()),
    airControl: opt(num(), 1),
  },
  "액션 left/right(axes 가 xy 면 up/down 도)로 tag 엔티티 속도를 speed 로. axes xy 는 ctx.stick 이 있으면 그 방향·세기로 (360도). accel 이 있으면 목표 속도로 서서히 (손 떼면 decel, 기본 accel), 땅에 없으면(onGround 아님) 그 비율에 airControl 을 곱한다. 플랫포머는 axes: x (세로는 중력·jump)",
  (ctx, p) => {
    const both = p.axes === "xy";
    for (const t of ctx.tables(p.tag)) {
      const c = core(t);
      const pawn = numCol(t, "pawn.player");
      for (let r = 0; r < t.ids.length; r++) {
        const who = pawn ? ctx.player(pawn[r]) : ctx;
        const i = who.input;
        // axes xy 는 스틱이 있으면 기울인 방향·세기로 (360도), 없으면 방향 액션 (8방향). axes x (플랫포머) 는 늘 방향 액션: 비스듬히 밀어도 걷는 속도가 줄지 않게
        const st = both ? who.stick : undefined;
        const dx = st ? st.x : (i.has("right") ? 1 : 0) - (i.has("left") ? 1 : 0);
        const dy = st ? st.y : (i.has("down") ? 1 : 0) - (i.has("up") ? 1 : 0);
        const tx = dx * p.speed, ty = dy * p.speed;
        if (!p.accel) {
          c.vx[r] = tx;
          if (both) c.vy[r] = ty;
          continue;
        }
        const k = c.onGround[r] ? 1 : p.airControl;
        const toward = (v: number, target: number, pressed: boolean) => {
          const rate = (pressed ? p.accel! : (p.decel ?? p.accel!)) * k * ctx.dt;
          const dv = target - v;
          return v + (Math.abs(dv) <= rate ? dv : Math.sign(dv) * rate);
        };
        c.vx[r] = toward(c.vx[r], tx, dx !== 0);
        if (both) c.vy[r] = toward(c.vy[r], ty, dy !== 0);
      }
    }
  },
  { stages: stageOf("steer") },
);

export const systems: SystemRegistry = { inputMove };
