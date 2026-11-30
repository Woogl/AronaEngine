// 기능 모듈 stroll: 엔티티가 자리 사이를 길 찾기로 걸어 다니며 비켜 줄 엔티티가 다가오면 멈춰 선다.
import { core, numCol } from "../../engine/sim/ecs.ts";
import { num, opt, ref, stageOf, system, tags } from "../../engine/sim/params.ts";
import type { ComponentDecl, SystemRegistry } from "../../engine/sim/types.ts";
import { len } from "../../engine/sim/math.ts";

/** 이 모듈 전용 컴포넌트 (걷는 엔티티 프리팹에 붙인다) */
const WALKER: ComponentDecl = {
  fields: { going: 0, x: 0, y: 0, rest: 0, state: "idle", nx: 0, ny: 0, fresh: 0 },
  doc: "stroll 로 걷는 엔티티: going 이 1 이면 (x, y) 로 가는 중, rest 는 쉬는 남은 틱, state 는 walk·idle (animate 의 state 로 쓴다). (nx, ny) 는 향하는 점, fresh 는 길을 다시 찾기까지 틱",
};
/** 길을 다시 찾는 간격 (틱): 향하던 점에 닿으면 바로 다시 찾고, 그 전에는 이만큼 (엔티티마다 조금씩 어긋나게) 지나야 다시 찾는다. 사람이 많아도 틱마다 모두가 길을 찾지 않는다 */
const REPATH_TICKS = 15;

const stroll = system(
  { tag: tags(), spots: ref("component"), yieldTo: ref("component"), speed: num(), rest: num(), reach: num(), yield: num(), roam: opt(num()) },
  "tag 엔티티(walker 컴포넌트)가 spots 자리 사이를 걸어 다닌다: 자리에 닿으면 rest 틱 쉬고, 다른 자리 하나를 무작위로 골라 (roam 을 주면 그 거리 안에서만. 길 끝이 reach 안에 닿는 자리만. 자리 엔티티가 사라져도 그 좌표로 간다) 길 찾기(ctx.path)의 첫 점 쪽으로 speed 로 걷는다. yieldTo 엔티티가 yield 안에 있으면 멈춰 선다. walker.state 는 walk·idle",
  (ctx, p) => {
    const spots = ctx.rows(p.spots).map(({ t, row }) => ({ x: core(t).x[row], y: core(t).y[row] }));
    const yielders = ctx.rows(p.yieldTo).map(({ t, row }) => ({ x: core(t).x[row], y: core(t).y[row] }));
    const far = (a: { x: number; y: number }, b: { x: number; y: number }, d: number) => (a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y) >= d * d;
    for (const t of ctx.tables(p.tag)) {
      const c = core(t), going = numCol(t, "walker.going"), tx = numCol(t, "walker.x"), ty = numCol(t, "walker.y"), rest = numCol(t, "walker.rest");
      const nx = numCol(t, "walker.nx"), ny = numCol(t, "walker.ny"), fresh = numCol(t, "walker.fresh");
      if (!going || !tx || !ty || !rest || !nx || !ny || !fresh) continue;
      for (let r = 0; r < t.ids.length; r++) {
        const me = { x: c.x[r], y: c.y[r] };
        let next: { x: number; y: number } | undefined; // 이번 틱에 향할 점 (없으면 선다)
        if (rest[r] > 0) rest[r] -= 1;
        else if (!going[r]) {
          // 다음 자리 고르기: 하나를 뽑아 지금 선 곳이 아니고 걸어서 닿으면 정한다 (아니면 다음 틱에 다시 뽑는다)
          const near = p.roam === undefined ? spots : spots.filter((s) => !far(s, me, p.roam ?? 0));
          const pick = near.length ? near[ctx.rng.int(0, near.length - 1)] : undefined;
          const path = pick && far(pick, me, p.reach) ? ctx.path(me, pick) : [], end = path[path.length - 1];
          if (pick && end && !far(end, pick, p.reach)) [going[r], tx[r], ty[r], fresh[r]] = [1, pick.x, pick.y, 0];
        } else if (fresh[r] > 0 && far({ x: nx[r], y: ny[r] }, me, p.speed * ctx.dt)) {
          fresh[r] -= 1;
          next = { x: nx[r], y: ny[r] }; // 향하던 점으로 계속 걷는다
        } else {
          const path = ctx.path(me, { x: tx[r], y: ty[r] });
          next = path[0];
          // 다 왔다 (남은 길이 한 걸음보다 짧다): 쉬고 나서 다음 자리를 고른다
          if (!next || (path.length === 1 && !far(next, me, p.speed * ctx.dt))) [next, going[r], rest[r]] = [undefined, 0, p.rest];
          else [nx[r], ny[r], fresh[r]] = [next.x, next.y, REPATH_TICKS + (t.ids[r] % REPATH_TICKS)];
        }
        if (yielders.some((y) => !far(y, me, p.yield))) next = undefined;
        const dx = (next?.x ?? me.x) - me.x, dy = (next?.y ?? me.y) - me.y, mag = len(dx, dy);
        [c.vx[r], c.vy[r]] = next && mag > 0 ? [(dx / mag) * p.speed, (dy / mag) * p.speed] : [0, 0];
        ctx.setField(t.ids[r], "walker.state", next && mag > 0 ? "walk" : "idle");
      }
    }
  },
  { components: { walker: WALKER }, stages: stageOf("steer") },
);

export const systems: SystemRegistry = { stroll };
