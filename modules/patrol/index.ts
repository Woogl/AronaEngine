// 기능 모듈 patrol: 엔티티가 벽과 낭떠러지에서 돌아서며 좌우로 순찰한다.
import { core } from "../../engine/sim/ecs.ts";
import { bool, num, opt, ref, system } from "../../engine/sim/params.ts";
import { solidAt } from "../../engine/sim/tilemap.ts";
import type { SystemRegistry } from "../../engine/sim/types.ts";

const patrol = system(
  { tag: ref("component"), speed: num(), turnAtLedge: opt(bool(), true) },
  "좌우 순찰. 벽이나 (바닥 위일 때) 낭떠러지에서 돌아섬. facing 사용. gravity/moveAndCollide 앞에 둔다",
  (ctx, p) => {
    const def = ctx.def;
    for (const t of ctx.tables(p.tag)) {
      const c = core(t);
      for (let r = 0; r < t.ids.length; r++) {
        let dir = c.facing[r] || -1;
        const front = c.x[r] + dir * (c.w[r] / 2 + 1);
        const feet = c.y[r] + c.h[r] / 2;
        const wall = solidAt(def, front, c.y[r]) || front < 0 || front > def.world.width;
        const ledge = p.turnAtLedge && c.onGround[r] === true && !solidAt(def, front, feet + 2);
        if (wall || ledge) dir = -dir;
        c.facing[r] = dir;
        c.vx[r] = dir * p.speed;
      }
    }
  },
);

export const systems: SystemRegistry = { patrol };
