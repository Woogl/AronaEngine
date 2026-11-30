// 기능 모듈 chase: 달리는 엔티티의 뒤를 따라가는 3D 카메라 (보는 쪽·시야각 변수와 카메라가 따라갈 rig 엔티티를 움직인다).
import { core, numCol, type SystemTable } from "../../engine/sim/ecs.ts";
import { angleOf, cosSin, len, wrapAngle } from "../../engine/sim/math.ts";
import { num, opt, ref, system } from "../../engine/sim/params.ts";
import type { SystemRegistry } from "../../engine/sim/types.ts";
import { numVar } from "../../engine/sim/vars.ts";

/** 몸의 앞(+x)이 바닥 평면에서 향하는 쪽 (tilt 가 없으면 look.angle, 둘 다 없으면 +x) */
function heading(t: SystemTable, r: number): { x: number; y: number } {
  const w = numCol(t, "tilt.w")?.[r];
  if (w === undefined) {
    const a = numCol(t, "look.angle")?.[r];
    if (a === undefined) return { x: 1, y: 0 };
    const [x, y] = cosSin(a);
    return { x, y };
  }
  const x = numCol(t, "tilt.x")?.[r] ?? 0, y = numCol(t, "tilt.y")?.[r] ?? 0, z = numCol(t, "tilt.z")?.[r] ?? 0;
  const fx = 1 - 2 * (y * y + z * z), fy = 2 * (x * y + w * z), mag = len(fx, fy);
  return mag > 0 ? { x: fx / mag, y: fy / mag } : { x: 1, y: 0 };
}

const chase = system(
  { tag: ref("component"), rig: ref("component"), yaw: ref("numberVar"), view: ref("numberVar"), ahead: num(), lift: num(), turnRate: num(), fov: num(), fovSpeed: num(), fovRate: num(), top: num(), boost: opt(ref("numberVar")), fovBoost: opt(num(), 0), speed: opt(ref("numberField")) },
  "뒤를 따라가는 카메라: rig 엔티티를 첫 tag 엔티티가 향한 쪽(tilt, 없으면 look.angle) 앞 ahead·위 lift 에 두고 (카메라가 rig 를 따라가게 한다), yaw 변수를 tag 가 향한 쪽으로 초당 turnRate 비율씩 돌린다. view 변수(시야각)는 fov + 속력/top × fovSpeed (boost 변수가 0 이 아니면 + fovBoost) 로 초당 fovRate 비율씩 다가간다. 속력은 speed 필드, 없으면 vel 의 크기. 씬 camera.orbit 의 yaw·fov 에 두 변수를 적는다",
  (ctx, p) => {
    const v = ctx.game.vars, car = ctx.rows(p.tag)[0];
    if (!car) return;
    const c = core(car.t), r = car.row, f = heading(car.t, r);
    const z = numCol(car.t, "height.z")?.[r] ?? 0, speed = Math.abs((p.speed !== undefined ? numCol(car.t, p.speed)?.[r] : undefined) ?? len(c.vx[r], c.vy[r]));
    const yaw = numVar(v, p.yaw), view = numVar(v, p.view);
    const diff = wrapAngle(angleOf(f.x, f.y) - yaw);
    v[p.yaw] = (((yaw + diff * Math.min(1, p.turnRate * ctx.dt)) % 360) + 360) % 360;
    const fov = p.fov + (Math.min(speed, p.top) / p.top) * p.fovSpeed + (p.boost !== undefined && numVar(v, p.boost) ? p.fovBoost : 0);
    v[p.view] = view + (fov - view) * Math.min(1, p.fovRate * ctx.dt);
    for (const { t, row } of ctx.rows(p.rig)) {
      const o = core(t), hz = numCol(t, "height.z");
      [o.x[row], o.y[row]] = [c.x[r] + f.x * p.ahead, c.y[r] + f.y * p.ahead];
      if (hz) hz[row] = z + p.lift;
    }
  },
);

export const systems: SystemRegistry = { chase };
