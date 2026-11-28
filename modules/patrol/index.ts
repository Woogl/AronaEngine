// 기능 모듈 patrol: 엔티티가 벽과 낭떠러지에서 돌아서며 좌우로 순찰한다.
import { core } from "../../engine/sim/ecs.ts";
import { bool, num, opt, ref, system, tags } from "../../engine/sim/params.ts";
import { groundAt, isSlopeTop, solidAt } from "../../engine/sim/tilemap.ts";
import type { SystemRegistry } from "../../engine/sim/types.ts";

const patrol = system(
  { tag: tags(), speed: num(), turnAtLedge: opt(bool(), true) },
  "좌우 순찰. 벽이나 (바닥 위일 때) 낭떠러지에서 돌아섬. 경사(slope 타일)는 오르내린다. facing 사용. gravity/moveAndCollide 앞에 둔다",
  (ctx, p) => {
    const def = ctx.def;
    const ts = def.tilemap?.tileSize ?? 1;
    for (const t of ctx.tables(p.tag)) {
      const c = core(t);
      for (let r = 0; r < t.ids.length; r++) {
        let dir = c.facing[r] || -1;
        const reach = c.w[r] / 2 + 1;
        const front = c.x[r] + dir * reach;
        const feet = c.y[r] + c.h[r] / 2;
        // 경사 꼭대기 옆 칸은 경사에서 올라서는 곳이라 벽이 아니다 (moveAndCollide 와 같은 기준)
        const fx = Math.floor(front / ts), fy = Math.floor(c.y[r] / ts);
        const step = isSlopeTop(def, fx, fy) && feet - fy * ts <= reach;
        const wall = (solidAt(def, front, c.y[r]) && !step) || front < 0 || front > def.world.width;
        // 45° 내리막에서는 앞쪽 바닥이 reach 만큼 낮다
        const ledge = p.turnAtLedge && c.onGround[r] === true && !groundAt(def, front, feet + 2 + reach);
        if (wall || ledge) dir = -dir;
        c.facing[r] = dir;
        c.vx[r] = dir * p.speed;
      }
    }
  },
);

export const systems: SystemRegistry = { patrol };
