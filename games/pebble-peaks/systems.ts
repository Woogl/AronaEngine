// Pebble Peaks 전용 시스템 (게임 규칙): 조각 줍기와 승리, 타이틀의 도는 카메라.
import { num, ref, system } from "../../engine/sim/params.ts";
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

export const systems: SystemRegistry = { collect, turnCamera };
