// Bayline 전용 시스템 (게임 규칙): 카메라 기준으로 걷기, 아무 차에나 타고 내리기, 운전, 달려오는 차 앞에서 비키는 행인, 안내 글·속력 계기판, 카메라 거리, 타이틀 카메라 돌리기.
import { core, numCol, type SystemTable } from "../../engine/sim/ecs.ts";
import { angleOf, clamp, cosSin, len, wrapAngle } from "../../engine/sim/math.ts";
import { emits, num, ref, str, system, tags } from "../../engine/sim/params.ts";
import type { SystemRegistry } from "../../engine/sim/types.ts";
import { F, V, vars } from "./components.gen.ts";

type Ctx = Parameters<Parameters<typeof system>[2]>[0];
type Pt = { x: number; y: number };
const flat = (a: Pt, b: Pt) => len(a.x - b.x, a.y - b.y);
/** 상자 하나의 바닥 사각형 */
type Box = { x0: number; x1: number; y0: number; y1: number };
const boxOf = (t: SystemTable, r: number): Box => {
  const c = core(t);
  return { x0: c.x[r] - c.w[r] / 2, x1: c.x[r] + c.w[r] / 2, y0: c.y[r] - c.h[r] / 2, y1: c.y[r] + c.h[r] / 2 };
};
/** 향한 각도(도)에 맞춘 차 몸 상자의 가로·세로 (몸 상자는 축에 나란하다) */
const turnedBox = (angle: number, long: number, wide: number) => {
  const [cos, sin] = cosSin(angle);
  return { w: Math.abs(cos) * long + Math.abs(sin) * wide, h: Math.abs(sin) * long + Math.abs(cos) * wide };
};

/** 카메라(yaw 도) 기준 방향키 입력을 바닥 평면 방향으로 (길이 0~1). 스틱이 있으면 스틱 */
function wish(ctx: Ctx, yaw: number) {
  const s = ctx.stick;
  let ix = s ? s.x : (ctx.input.has("right") ? 1 : 0) - (ctx.input.has("left") ? 1 : 0);
  let iy = s ? -s.y : (ctx.input.has("up") ? 1 : 0) - (ctx.input.has("down") ? 1 : 0);
  const mag = len(ix, iy);
  if (mag > 1) (ix /= mag), (iy /= mag);
  const [fx, fy] = cosSin(yaw); // 앞
  const [rx, ry] = [-fy, fx]; // 오른쪽 (위에서 보아 시계 방향 90도)
  return { x: fx * iy + rx * ix, y: fy * iy + ry * ix, n: Math.min(1, mag) };
}

const walk = system(
  { tag: tags(), yaw: ref("numberVar"), run: num(), walkBelow: num(), accel: num(), turnRate: num() },
  "걷기: tag 엔티티를 카메라(yaw 변수)가 보는 쪽 기준 방향키·스틱 쪽으로 run 속력까지 초당 accel 비율로 다가가게 움직이고, 움직이는 쪽으로 초당 turnRate 도까지 돌린다. stride.pose 는 idle·walk(walkBelow 보다 느릴 때)·run",
  (ctx, p) => {
    const yaw = Number(ctx.game.vars[p.yaw]);
    const want = wish(ctx, yaw), k = Math.min(1, p.accel * ctx.dt);
    for (const { t, row } of ctx.rows(p.tag)) {
      const c = core(t), angle = numCol(t, F.look.angle);
      c.vx[row] += (want.x * p.run - c.vx[row]) * k;
      c.vy[row] += (want.y * p.run - c.vy[row]) * k;
      const sp = len(c.vx[row], c.vy[row]);
      if (sp < 1) [c.vx[row], c.vy[row]] = [0, 0];
      if (angle && want.n > 0.1) angle[row] = wrapAngle(angle[row] + clamp(wrapAngle(angleOf(want.x, want.y) - angle[row]), -p.turnRate * ctx.dt, p.turnRate * ctx.dt));
      ctx.setField(t.ids[row], F.stride.pose, sp < 10 ? "idle" : sp < p.walkBelow ? "walk" : "run");
    }
  },
);

const drive = system(
  { tag: tags(), power: num(), top: num(), back: num(), stop: num(), drag: num(), turn: num(), grip: num() },
  "운전: tag 차(wheel 컴포넌트)를 위·아래 방향키로 가속(power px/s², 최고 top)·제동(stop)·후진(최고 back) 하고, 손을 떼면 drag 로 선다. 좌우는 초당 turn 도까지 돌리되 grip 속력보다 느리면 그만큼 덜 돈다 (후진은 반대로). 벽·차에 막혀 줄어든 속력(move3d 가 바꾼 vel)을 다음 틱의 속력으로 이어 받는다. wheel.speed 는 앞쪽 속력(후진은 −)",
  (ctx, p) => {
    const gas = (ctx.input.has("up") ? 1 : 0) - (ctx.input.has("down") ? 1 : 0), steer = (ctx.input.has("right") ? 1 : 0) - (ctx.input.has("left") ? 1 : 0);
    for (const { t, row } of ctx.rows(p.tag)) {
      const c = core(t), angle = numCol(t, F.look.angle), speed = numCol(t, F.wheel.speed);
      if (!angle || !speed) continue;
      const [fx, fy] = cosSin(angle[row]);
      // 막혀서 줄어든 만큼: 지난 틱에 실제로 앞으로 간 속력 (벽에 박으면 0 이 된다)
      const moved = c.vx[row] * fx + c.vy[row] * fy;
      let v = Math.abs(moved) < Math.abs(speed[row]) ? moved : speed[row];
      if (gas > 0) v = v < 0 ? Math.min(0, v + p.stop * ctx.dt) : Math.min(p.top, v + p.power * ctx.dt * (1 - v / p.top / 2));
      else if (gas < 0) v = v > 0 ? Math.max(0, v - p.stop * ctx.dt) : Math.max(-p.back, v - p.power * ctx.dt);
      else v = Math.sign(v) * Math.max(0, Math.abs(v) - p.drag * ctx.dt);
      const bite = clamp(v / p.grip, -1, 1); // 느리면 덜 돌고, 후진은 반대로 돈다
      angle[row] = wrapAngle(angle[row] + steer * p.turn * bite * ctx.dt);
      const [nx, ny] = cosSin(angle[row]);
      speed[row] = v;
      [c.vx[row], c.vy[row]] = [nx * v, ny * v];
    }
  },
);

const ride = system(
  { tag: tags(), cars: tags(), driving: tags(), blocks: tags(), action: str(), hero: ref("prefab"), reach: num(), slow: num(), door: num(), long: num(), wide: num(), enter: emits(), leave: emits() },
  "차 타고 내리기: 걷는 tag 엔티티(하나)가 cars 차(car 컴포넌트) reach 안에서 action 을 누르면 가장 가까운 차를 그 차의 car.ride 프리팹(내가 모는 차)으로 바꾸고 걷는 엔티티는 지운다 (enter 이벤트). 모는 차(wheel)가 slow 보다 느릴 때 누르면 차를 wheel.park 프리팹(세워 둔 차)으로 되돌리고, 왼쪽 door 거리(막혔으면 오른쪽)에 hero 프리팹을 세운다 (leave 이벤트). 세워 둔 차의 몸 상자는 향한 쪽에 맞춘다 (car.fit 이 1 인 것, 길이 long·너비 wide)",
  (ctx, p) => {
    // 내린 자리에 세운 차: 몸 상자를 향한 쪽에 맞춘다 (생긴 다음 틱)
    for (const { t, row } of ctx.rows(p.cars)) {
      const fit = numCol(t, F.car.fit), angle = numCol(t, F.look.angle);
      if (!fit?.[row] || !angle) continue;
      const box = turnedBox(angle[row], p.long, p.wide);
      [core(t).w[row], core(t).h[row], fit[row]] = [box.w, box.h, 0];
    }
    if (!ctx.pressed.has(p.action)) return;
    const walker = ctx.rows(p.tag)[0], driving = ctx.rows(p.driving)[0];
    if (walker) {
      const me = { x: core(walker.t).x[walker.row], y: core(walker.t).y[walker.row] };
      let best: { t: SystemTable; row: number } | undefined, near = p.reach;
      for (const r of ctx.rows(p.cars)) {
        const d = flat(me, { x: core(r.t).x[r.row], y: core(r.t).y[r.row] });
        if (d < near) [best, near] = [r, d];
      }
      if (!best) return;
      const id = best.t.ids[best.row], at = { x: core(best.t).x[best.row], y: core(best.t).y[best.row] };
      const prefab = ctx.get(id)?.components.car?.ride, angle = numCol(best.t, F.look.angle)?.[best.row] ?? 0;
      if (typeof prefab !== "string" || !prefab) return;
      ctx.destroy(id);
      ctx.destroy(walker.t.ids[walker.row]);
      const car = ctx.spawn(prefab, { pos: at });
      ctx.setField(car, F.look.angle, angle);
      ctx.emit(p.enter, car);
      return;
    }
    if (!driving) return;
    const { t, row } = driving, c = core(t), speed = numCol(t, F.wheel.speed)?.[row] ?? 0, angle = numCol(t, F.look.angle)?.[row] ?? 0;
    if (Math.abs(speed) > p.slow) return;
    const park = ctx.get(t.ids[row])?.components.wheel?.park;
    if (typeof park !== "string" || !park) return;
    // 내릴 자리: 왼쪽 문 앞, 막혔으면 오른쪽 (둘 다 막혔으면 못 내린다)
    const boxes = ctx.rows(p.blocks).map((r) => boxOf(r.t, r.row));
    const [fx, fy] = cosSin(angle);
    const free = (q: Pt) => boxes.every((b) => q.x < b.x0 - p.wide / 2 || q.x > b.x1 + p.wide / 2 || q.y < b.y0 - p.wide / 2 || q.y > b.y1 + p.wide / 2);
    const spot = [1, -1].map((s) => ({ x: c.x[row] + fy * p.door * s, y: c.y[row] - fx * p.door * s })).find(free);
    if (!spot) return;
    ctx.destroy(t.ids[row]);
    const parked = ctx.spawn(park, { pos: { x: c.x[row], y: c.y[row] } });
    ctx.setField(parked, F.look.angle, angle);
    ctx.setField(parked, F.car.fit, 1);
    const hero = ctx.spawn(p.hero, { pos: spot });
    ctx.setField(hero, F.look.angle, angle);
    ctx.emit(p.leave, hero);
  },
);

const gauge = system(
  { tag: tags(), cars: tags(), driving: tags(), near: num(), slow: num(), meter: num(), enter: str(), leave: str() },
  "안내와 계기판: 걷는 tag 엔티티 near 안에 cars 차가 있으면 hint 변수에 enter 글을, 모는 차(driving)가 slow 보다 느리면 leave 글을 둔다. speed 변수는 모는 차의 속력 글 (예: 42 km/h, meter px = 1m. 걸을 때는 빈 글)",
  (ctx, p) => {
    const v = vars(ctx.game), walker = ctx.rows(p.tag)[0], driving = ctx.rows(p.driving)[0];
    if (driving) {
      const sp = Math.abs(numCol(driving.t, F.wheel.speed)?.[driving.row] ?? 0);
      v[V.speed] = `${Math.round((sp / p.meter) * 3.6)} km/h`;
      v[V.hint] = sp < p.slow ? p.leave : "";
      return;
    }
    v[V.speed] = "";
    const me = walker && { x: core(walker.t).x[walker.row], y: core(walker.t).y[walker.row] };
    v[V.hint] = me && ctx.rows(p.cars).some((r) => flat(me, { x: core(r.t).x[r.row], y: core(r.t).y[r.row] }) < p.near) ? p.enter : "";
  },
);

const dodge = system(
  { tag: tags(), from: tags(), ahead: num(), side: num(), speed: num(), slow: num() },
  "비키기: from 차(wheel)가 slow 보다 빨리 달리면, 그 앞 ahead 안·옆 side 안에 있는 tag 엔티티(행인)를 차가 가는 쪽의 옆(가까운 쪽)으로 speed 로 비켜 걷게 한다 (stroll 이 정한 속도를 덮어쓴다: stroll 뒤, move 앞에 둔다)",
  (ctx, p) => {
    for (const car of ctx.rows(p.from)) {
      const v = numCol(car.t, F.wheel.speed)?.[car.row] ?? 0;
      if (Math.abs(v) < p.slow) continue;
      const [fx, fy] = cosSin((numCol(car.t, F.look.angle)?.[car.row] ?? 0) + (v < 0 ? 180 : 0));
      const cx = core(car.t).x[car.row], cy = core(car.t).y[car.row];
      for (const t of ctx.tables(p.tag)) {
        const c = core(t);
        for (let r = 0; r < t.ids.length; r++) {
          const dx = c.x[r] - cx, dy = c.y[r] - cy, along = dx * fx + dy * fy, side = dx * -fy + dy * fx;
          if (along < 0 || along > p.ahead || Math.abs(side) > p.side) continue;
          const away = side < 0 ? -1 : 1;
          [c.vx[r], c.vy[r]] = [-fy * away * p.speed, fx * away * p.speed];
        }
      }
    }
  },
);

const pan = system({ yaw: ref("numberVar"), rate: num() }, "yaw 변수(카메라가 보는 쪽)를 초당 rate 도씩 돌린다 (타이틀에서 도시를 천천히 둘러본다)", (ctx, p) => {
  ctx.game.vars[p.yaw] = wrapAngle(Number(ctx.game.vars[p.yaw]) + p.rate * ctx.dt);
});

const frame = system(
  { tag: tags(), rig: tags(), yaw: ref("numberVar"), dist: ref("numberVar"), pitch: ref("numberVar"), walkDist: num(), walkPitch: num(), driveDist: num(), drivePitch: num(), rate: num(), lift: num(), follow: num() },
  "카메라: 걷는 동안(tag 엔티티가 있으면) rig 엔티티를 그 엔티티 위 lift 에 두고, 앞으로(위 방향키) 걸을 때만 yaw 변수를 걷는 쪽으로 초당 follow 비율씩 돌린다 (옆·뒤로 걸으면 카메라는 그대로라 방향키가 늘 화면 기준이다. 차를 몰 때는 chase 가 맡는다). 거리·높이 변수는 걸을 때 walkDist·walkPitch, 차를 몰면 driveDist·drivePitch 로 초당 rate 비율씩 다가간다",
  (ctx, p) => {
    const v = ctx.game.vars, me = ctx.rows(p.tag)[0], k = Math.min(1, p.rate * ctx.dt);
    v[p.dist] = Number(v[p.dist]) + ((me ? p.walkDist : p.driveDist) - Number(v[p.dist])) * k;
    v[p.pitch] = Number(v[p.pitch]) + ((me ? p.walkPitch : p.drivePitch) - Number(v[p.pitch])) * k;
    if (!me) return;
    const c = core(me.t), z = numCol(me.t, F.height.z)?.[me.row] ?? 0;
    for (const { t, row } of ctx.rows(p.rig)) {
      [core(t).x[row], core(t).y[row]] = [c.x[me.row], c.y[me.row]];
      const hz = numCol(t, F.height.z);
      if (hz) hz[row] = z + p.lift;
    }
    if (!ctx.input.has("up") || len(c.vx[me.row], c.vy[me.row]) < 1) return;
    const yaw = Number(v[p.yaw]), diff = wrapAngle(angleOf(c.vx[me.row], c.vy[me.row]) - yaw);
    v[p.yaw] = (((yaw + diff * Math.min(1, p.follow * ctx.dt)) % 360) + 360) % 360;
  },
);

export const systems: SystemRegistry = { walk, drive, ride, dodge, gauge, pan, frame };
