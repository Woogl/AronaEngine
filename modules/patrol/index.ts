// 기능 모듈 patrol: 엔티티가 벽과 낭떠러지에서 돌아서며 좌우로 순찰한다.
import { core } from "../../engine/sim/ecs.ts";
import { bool, num, opt, ref, stageOf, system, tags } from "../../engine/sim/params.ts";
import { groundAt, slopeStep, solidAt, STAND_EPS, tileAt } from "../../engine/sim/tilemap.ts";
import type { SystemRegistry } from "../../engine/sim/types.ts";

/** 앞쪽 검사 지점: 몸 가장자리에서 LOOK_AHEAD px 앞, 발밑 LEDGE_DEPTH px 아래가 비면 낭떠러지 */
const LOOK_AHEAD = 1;
const LEDGE_DEPTH = 2;

const patrol = system(
  { tag: tags(), speed: num(), turnAtLedge: opt(bool(), true) },
  "좌우 순찰. 벽이나 (바닥 위일 때) 낭떠러지에서 돌아섬. 경사(slope 타일)는 오르내린다. facing 사용",
  (ctx, p) => {
    const def = ctx.def;
    const ts = def.tilemap?.tileSize ?? 1;
    for (const t of ctx.tables(p.tag)) {
      const c = core(t);
      for (let r = 0; r < t.ids.length; r++) {
        let dir = c.facing[r] || -1;
        const reach = c.w[r] / 2 + LOOK_AHEAD;
        const front = c.x[r] + dir * reach;
        const feet = c.y[r] + c.h[r] / 2;
        // 경사 꼭대기 옆 칸은 경사에서 올라서는 곳이라 벽이 아니다 (moveAndCollide 와 같은 slopeStep)
        const step = slopeStep(def, Math.floor(front / ts), Math.floor(c.y[r] / ts), feet, reach); // 앞을 보는 지점이 몸 가장자리보다 LOOK_AHEAD 앞이다
        const wall = (solidAt(def, front, c.y[r]) && !step) || front < 0 || front > def.world.width;
        // 낭떠러지: 발밑이 비었고, 45° 내리막(앞쪽 경사 표면이 reach 만큼 낮다)도 아니면
        const below = feet + LEDGE_DEPTH;
        const slopeAt = (x: number, y: number) => !!tileAt(def, Math.floor(x / ts), Math.floor(y / ts)).slope;
        const onSlope = slopeAt(c.x[r], feet - STAND_EPS) || slopeAt(c.x[r], feet + STAND_EPS);
        const downhill = (onSlope || slopeAt(front, below + reach)) && groundAt(def, front, below + reach);
        const ledge = p.turnAtLedge && c.onGround[r] === true && !groundAt(def, front, below) && !downhill;
        if (wall || ledge) dir = -dir;
        c.facing[r] = dir;
        c.vx[r] = dir * p.speed;
      }
    }
  },
  { stages: stageOf("steer") },
);

export const systems: SystemRegistry = { patrol };
