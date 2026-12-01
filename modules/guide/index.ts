// 기능 모듈 guide: 갈 곳을 가리키는 화살표와 거리·높이 차이 글.
import { core, numCol, type SystemTable } from "../../engine/sim/ecs.ts";
import { angleOf, len } from "../../engine/sim/math.ts";
import { num, opt, ref, str, system } from "../../engine/sim/params.ts";
import type { SystemRegistry } from "../../engine/sim/types.ts";
import { varsOf } from "../../engine/sim/vars.ts";

/** 엔티티를 가진 플레이어 번호: pawn.player (pawn 이 없으면 1번) */
const playerOf = (t: SystemTable, r: number) => numCol(t, "pawn.player")?.[r] ?? 1;

/** 발 자리 (x, y, 발 높이) */
type Foot = { x: number; y: number; z: number };
const feet = (t: SystemTable, r: number): Foot => ({ x: core(t).x[r], y: core(t).y[r], z: numCol(t, "height.z")?.[r] ?? 0 });

const guide = system(
  { tag: ref("component"), arrow: ref("component"), goals: ref("component"), lift: num(), meter: num(), meters: opt(ref("numberVar")), rise: opt(ref("var")), level: opt(num(), 0), above: opt(str(), ""), below: opt(str(), "") },
  "arrow 를 tag 위 lift 에 두고 goals 쪽으로 돌린다 (없으면 숨김). meters = 거리 ÷ meter, rise = 높이 차가 level m 이상이면 above·below 와 m 수. 여러 플레이어면 플레이어(pawn.player)마다 제 첫 tag·제 arrow·제 변수(players.vars 이름이면)로",
  (ctx, p) => {
    const to = ctx.rows(p.goals).map(({ t, row }) => feet(t, row))[0];
    const done = new Set<number>(); // 플레이어마다 첫 tag 엔티티 하나
    for (const me of ctx.rows(p.tag)) {
      const n = playerOf(me.t, me.row);
      if (done.has(n)) continue;
      done.add(n);
      const at = feet(me.t, me.row);
      if (p.meters) varsOf(ctx.game, p.meters, n)[p.meters] = to ? Math.round(len(to.x - at.x, to.y - at.y) / p.meter) : 0;
      if (p.rise) {
        const up = to ? Math.round((to.z - at.z) / p.meter) : 0;
        varsOf(ctx.game, p.rise, n)[p.rise] = p.level && up >= p.level ? `${p.above} ${up} m` : p.level && up <= -p.level ? `${p.below} ${-up} m` : "";
      }
      point(ctx.rows(p.arrow).filter(({ t, row }) => playerOf(t, row) === n), at, to, p.lift);
    }
  },
  { playerVars: true, check: (p) => (p.rise !== undefined && !(Number(p.level) > 0) ? "rise 를 쓰면 level(m, 0 보다 크게)도 적는다" : undefined) },
);

/** 화살표들을 at 위 lift 에 두고 to 쪽으로 돌린다 (to 가 없으면 숨김) */
function point(arrows: { t: SystemTable; row: number }[], at: Foot, to: Foot | undefined, lift: number) {
  for (const { t, row } of arrows) {
    const a = core(t), hz = numCol(t, "height.z"), angle = numCol(t, "look.angle"), alpha = numCol(t, "look.alpha");
    [a.x[row], a.y[row]] = [at.x, at.y];
    if (hz) hz[row] = at.z + lift;
    if (angle && to) angle[row] = angleOf(to.x - at.x, to.y - at.y);
    if (alpha) alpha[row] = to ? 1 : 0;
  }
}

export const systems: SystemRegistry = { guide };
