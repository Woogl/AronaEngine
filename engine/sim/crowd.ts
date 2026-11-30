// 무리 장치: separate (겹친 엔티티들을 서로 밀어내 수천 유닛이 한 점에 뭉치지 않게 한다). 둘레 찾기는 spatial.ts 의 nearGrid.
import { bool, num, opt, ref, stageOf, system, tags } from "./params.ts";
import { core, numCol } from "./ecs.ts";
import { canWalk, walkPoint } from "./flow.ts";
import { navMesh } from "./nav.ts";
import { forEachNear, nearGrid } from "./spatial.ts";
import type { SystemRegistry } from "./types.ts";

export const crowdSystems: SystemRegistry = {
  separate: system(
    { tag: tags(), strength: opt(num(), 1), mass: opt(ref("numberField")), walk: opt(bool(), false) },
    "무리 흩기: tag 엔티티끼리 몸(collider.w 를 지름으로 본 원)이 겹치면 겹친 만큼 서로 밀어낸다 (막지는 않는다: 빽빽하면 조금씩 겹친 채 흐르고, 한 틱에 제 반지름까지만 밀린다). strength 는 한 틱에 푸는 비율 (0~1), mass 는 무게 필드 (무거운 쪽이 덜 밀린다, 없으면 모두 같다), walk 면 tag 엔티티를 game.json nav 의 걸을 수 있는 칸 안에 둔다 (못 걷는 칸으로 밀려나지 않고, 걸어 들어섰으면 가장 가까운 걸을 수 있는 칸으로 되돌린다: 벽을 따라 미끄러진다)",
    (ctx, p) => {
      const tables = ctx.tables(p.tag);
      let widest = 0;
      for (const t of tables) for (let r = 0, w = core(t).w; r < t.ids.length; r++) if (w[r] > widest && Number.isFinite(w[r])) widest = w[r];
      if (!(widest > 0)) return;
      const g = nearGrid(tables, widest);
      const n = g.order.length, ax = new Float64Array(n), ay = new Float64Array(n);
      const massOf = new Map(tables.map((t) => [t, p.mass ? numCol(t, p.mass) : undefined]));
      for (let i = 0; i < n; i++) {
        const t = g.tables[i], row = g.rowOf[i], ri = core(t).w[row] / 2, mi = massOf.get(t)?.[row] ?? 1;
        forEachNear(g, g.xs[i], g.ys[i], ri + widest / 2, (u, urow, d2, j) => {
          if (j === i) return;
          const over = ri + core(u).w[urow] / 2 - Math.sqrt(d2);
          if (!(over > 0)) return;
          const mj = massOf.get(u)?.[urow] ?? 1, share = mi + mj > 0 ? mj / (mi + mj) : 0.5;
          // 꼭 같은 자리에 선 둘은 넣은 순서로 좌우로 가른다
          const d = Math.sqrt(d2), dx = d > 0 ? (g.xs[i] - g.xs[j]) / d : i < j ? -1 : 1, dy = d > 0 ? (g.ys[i] - g.ys[j]) / d : 0;
          ax[i] += dx * over * share * p.strength;
          ay[i] += dy * over * share * p.strength;
        });
      }
      const mesh = p.walk ? navMesh(ctx.def) : undefined;
      for (let i = 0; i < n; i++) {
        const c = core(g.tables[i]), row = g.rowOf[i];
        // 여럿에게 한꺼번에 밀려도 한 틱에 제 반지름까지만 (빽빽한 무리가 터지듯 튀거나 얇은 벽을 건너뛰지 않게)
        const far = Math.sqrt(ax[i] * ax[i] + ay[i] * ay[i]), cap = far > c.w[row] / 2 ? c.w[row] / 2 / far : 1;
        const x = c.x[row] + ax[i] * cap, y = c.y[row] + ay[i] * cap;
        if (!mesh) [c.x[row], c.y[row]] = [x, y];
        else if (canWalk(mesh, x, y)) [c.x[row], c.y[row]] = [x, y];
        else if (canWalk(mesh, x, c.y[row])) c.x[row] = x; // 벽을 따라 미끄러진다
        else if (canWalk(mesh, c.x[row], y)) c.y[row] = y;
        else if (!canWalk(mesh, c.x[row], c.y[row])) ({ x: c.x[row], y: c.y[row] } = walkPoint(mesh, c.x[row], c.y[row])); // 걸어서 못 걷는 칸에 들어섰으면 가장 가까운 걸을 수 있는 칸으로
      }
    },
    { stages: stageOf("place") },
  ),
};
