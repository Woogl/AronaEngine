// Pebble Peaks 전용 시스템 (게임 규칙): 조각 줍기와 승리, 섬에서 떨어지면 되돌아오기, 타이틀의 도는 카메라.
import { core, fieldCol, numCol } from "../../engine/sim/ecs.ts";
import { emits, num, ref, system, tags } from "../../engine/sim/params.ts";
import type { SystemRegistry } from "../../engine/sim/types.ts";
import { V, vars } from "./components.gen.ts";

const collect = system({ on: ref("event") }, "on 이벤트(a=플레이어, b=조각)마다 조각을 지우고 score+1, total 개를 모으면 승리", (ctx, p) => {
  const v = vars(ctx.game);
  for (const { b } of ctx.events(p.on)) {
    if (!ctx.alive(b)) continue;
    ctx.destroy(b);
    v[V.score] += 1;
  }
  if (v[V.score] >= v[V.total]) ctx.game.status = "won";
});

const turnCamera = system({ var: ref("numberVar"), speed: num() }, "var(카메라 yaw 를 담은 변수)를 초당 speed 도씩 돌린다", (ctx, p) => {
  ctx.game.vars[p.var] = (Number(ctx.game.vars[p.var]) + p.speed * ctx.dt) % 360;
});

const fallBack = system({ tag: tags(), below: num(), x: num(), y: num(), z: num(), event: emits() }, "tag 엔티티가 높이 below 아래로 떨어지면 (x, y) 의 높이 z 로 되돌리고 event", (ctx, p) => {
  for (const t of ctx.tables(p.tag)) {
    const c = core(t), z = numCol(t, "height.z"), vz = numCol(t, "height.vz");
    if (!z || !vz) continue;
    for (let r = 0; r < t.ids.length; r++) {
      if (z[r] >= p.below) continue;
      [c.x[r], c.y[r], c.vx[r], c.vy[r], z[r], vz[r]] = [p.x, p.y, 0, 0, p.z, 0];
      ctx.emit(p.event, t.ids[r]);
    }
  }
});

const pace = system({ tag: tags(), walk: num(), run: num() }, "tag 엔티티의 pace.state 를 걸음에 맞춘다: 땅 위 빠르기가 run 이상이거나 공중이면 run, walk 이상이면 walk, 아니면 idle (animate 가 그림에 잇는다)", (ctx, p) => {
  for (const t of ctx.tables(p.tag)) {
    const c = core(t), state = fieldCol(t, "pace.state");
    if (!state) continue;
    for (let r = 0; r < t.ids.length; r++) {
      const speed2 = c.vx[r] * c.vx[r] + c.vy[r] * c.vy[r];
      state[r] = c.onGround[r] === false || speed2 >= p.run * p.run ? "run" : speed2 >= p.walk * p.walk ? "walk" : "idle";
    }
  }
});

export const systems: SystemRegistry = { collect, fallBack, pace, turnCamera };
