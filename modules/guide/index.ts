// 기능 모듈 guide: 갈 곳을 가리키는 화살표와 거리·높이 차이 글.
import { core, numCol, type SystemTable } from "../../engine/sim/ecs.ts";
import { angleOf, len } from "../../engine/sim/math.ts";
import { num, opt, ref, str, system } from "../../engine/sim/params.ts";
import type { SystemRegistry } from "../../engine/sim/types.ts";

/** 발 자리 (x, y, 발 높이) */
const feet = (t: SystemTable, r: number) => ({ x: core(t).x[r], y: core(t).y[r], z: numCol(t, "height.z")?.[r] ?? 0 });

const guide = system(
  { tag: ref("component"), arrow: ref("component"), goals: ref("component"), lift: num(), meter: num(), meters: opt(ref("numberVar")), rise: opt(ref("var")), level: opt(num(), 0), above: opt(str(), ""), below: opt(str(), "") },
  "arrow 를 tag 위 lift 에 두고 goals 쪽으로 돌린다 (없으면 숨김). meters = 거리 ÷ meter, rise = 높이 차가 level m 이상이면 above·below 와 m 수",
  (ctx, p) => {
    const me = ctx.rows(p.tag)[0];
    if (!me) return;
    const at = feet(me.t, me.row), v = ctx.game.vars;
    const to = ctx.rows(p.goals).map(({ t, row }) => feet(t, row))[0];
    if (p.meters) v[p.meters] = to ? Math.round(len(to.x - at.x, to.y - at.y) / p.meter) : 0;
    if (p.rise) {
      const up = to ? Math.round((to.z - at.z) / p.meter) : 0;
      v[p.rise] = p.level && up >= p.level ? `${p.above} ${up} m` : p.level && up <= -p.level ? `${p.below} ${-up} m` : "";
    }
    for (const { t, row } of ctx.rows(p.arrow)) {
      const a = core(t), hz = numCol(t, "height.z"), angle = numCol(t, "look.angle"), alpha = numCol(t, "look.alpha");
      [a.x[row], a.y[row]] = [at.x, at.y];
      if (hz) hz[row] = at.z + p.lift;
      if (angle && to) angle[row] = angleOf(to.x - at.x, to.y - at.y);
      if (alpha) alpha[row] = to ? 1 : 0;
    }
  },
  { check: (p) => (p.rise !== undefined && !(Number(p.level) > 0) ? "rise 를 쓰면 level(m, 0 보다 크게)도 적는다" : undefined) },
);

export const systems: SystemRegistry = { guide };
