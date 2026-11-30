// Sunday Cab 전용 시스템 (게임 규칙): 택시 조종, 손님 태우기·내려 주기·요금·시간, 길 안내 화살표, 뒤를 따라가는 카메라, 타이틀 카메라 돌리기.
import { core, numCol, type SystemTable } from "../../engine/sim/ecs.ts";
import { angleOf } from "../../engine/sim/math.ts";
import { arr, emits, num, obj, ref, str, system, tags } from "../../engine/sim/params.ts";
import type { SystemRegistry } from "../../engine/sim/types.ts";
import { F, V, vars } from "./components.gen.ts";

type Pt = { x: number; y: number };
const span = (a: Pt, b: Pt) => Math.sqrt((a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y));
const at = (t: SystemTable, row: number): Pt => ({ x: core(t).x[row], y: core(t).y[row] });

/** 몸의 앞(+x)이 바닥 평면에서 향하는 쪽 (tilt 가 아직 없으면 +x) */
function heading(t: SystemTable, r: number): Pt {
  const w = numCol(t, F.tilt.w)?.[r];
  if (w === undefined) return { x: 1, y: 0 };
  const x = numCol(t, F.tilt.x)?.[r] ?? 0, y = numCol(t, F.tilt.y)?.[r] ?? 0, z = numCol(t, F.tilt.z)?.[r] ?? 0;
  const fx = 1 - 2 * (y * y + z * z), fy = 2 * (x * y + w * z), len = Math.sqrt(fx * fx + fy * fy);
  return len > 0 ? { x: fx / len, y: fy / len } : { x: 1, y: 0 };
}

const drive = system(
  { tag: tags(), gas: ref("action"), brake: ref("action"), left: ref("action"), right: ref("action"), steerRate: num(), calm: num(), slow: num(), coast: num(), perKmh: num() },
  "tag 차를 플레이어가 몬다: gas 나 left·right 를 누르면 (스틱을 기울이면) 달리고 (아케이드식: 꺾기만 해도 나아간다), brake(스틱 아래)는 속력이 slow 보다 빠르면 브레이크·느리면 후진, 모두 떼면 coast 만큼 브레이크. left·right(스틱 x)로 핸들(helm.steer)을 틱마다 steerRate 씩 돌려 꺾는다 (속력이 calm 일 때 절반만 꺾인다). speed 변수에 속력(px/s ÷ perKmh, 화면의 km/h)",
  (ctx, p) => {
    for (const t of ctx.tables(p.tag)) {
      const gas = numCol(t, F.car.gas), steer = numCol(t, F.car.steer), brake = numCol(t, F.car.brake), speed = numCol(t, F.car.speed), wheel = numCol(t, F.helm.steer);
      if (!gas || !steer || !brake || !speed || !wheel) continue;
      for (let r = 0; r < t.ids.length; r++) {
        const stick = ctx.stick;
        const want = stick ? stick.x : (ctx.input.has(p.right) ? 1 : 0) - (ctx.input.has(p.left) ? 1 : 0);
        const stop = stick ? stick.y > 0.4 : ctx.input.has(p.brake);
        const go = stick ? stick.x * stick.x + stick.y * stick.y > 0.09 : ctx.input.has(p.gas) || want !== 0;
        wheel[r] += Math.max(-p.steerRate, Math.min(p.steerRate, want - wheel[r]));
        steer[r] = wheel[r] / (1 + Math.abs(speed[r]) / p.calm);
        if (stop) [gas[r], brake[r]] = speed[r] > p.slow ? [0, 1] : [-1, 0];
        else [gas[r], brake[r]] = go ? [1, 0] : [0, p.coast];
        vars(ctx.game)[V.speed] = Math.round(Math.abs(speed[r]) / p.perKmh);
      }
    }
  },
);

const fares = system(
  {
    tag: ref("component"), stops: ref("component"), waiting: ref("component"), goals: ref("component"), customers: arr(ref("prefab")), goal: ref("prefab"),
    want: num(), near: num(), far: num(), giveUp: num(), tripMin: num(), tripMax: num(), radius: num(), slow: num(), base: num(), perMeter: num(), meter: num(), pace: num(), bonus: num(),
    places: arr(obj({ name: str(), x: num(), y: num() })), hail: str(), pickup: emits(), paid: emits(), win: emits(), lose: emits(),
  },
  "택시 영업: 기다리는 손님(waiting)이 want 명보다 적으면 tag 택시에서 near~far 떨어진 빈 stops 자리 하나에 customers 중 하나를 세운다 (그런 자리가 없으면 near 보다 먼 아무 자리). 빈 택시에서 giveUp 보다 멀어진 손님은 떠난다. 빈 택시가 손님의 radius 안에 속력 slow 아래로 서면 태운다: 손님을 지우고, 탄 곳에서 tripMin~tripMax 떨어진 stops 자리에 goal 을 세우고, fare 변수 = base + 거리(m, px ÷ meter) × perMeter, 남은 시간 + 거리 ÷ pace 초, target 변수 = 목적지에서 가장 가까운 places 이름, pickup(a=택시). 손님을 태우고 goal 의 radius 안에 slow 아래로 서면 money += fare, trips+1, 남은 시간 + bonus 초, goal 을 지우고 paid(a=택시). 빈 차일 때 target 은 hail. 남은 시간(ticksLeft, 화면에는 seconds)이 다 되면 best 를 고치고 money 가 quota 이상이면 승리(win), 아니면 패배(lose)",
  (ctx, p) => {
    const v = vars(ctx.game), rate = ctx.def.tickRate;
    const cab = ctx.rows(p.tag)[0];
    if (!cab) return;
    const me = at(cab.t, cab.row), slow = Math.abs(numCol(cab.t, F.car.speed)?.[cab.row] ?? 0) < p.slow;
    const stops = ctx.rows(p.stops).map(({ t, row }) => at(t, row));
    const waiting = ctx.rows(p.waiting).map(({ t, row }) => ({ id: t.ids[row], ...at(t, row) }));
    if (v[V.carrying]) {
      for (const { t, row } of ctx.rows(p.goals)) {
        if (span(at(t, row), me) >= p.radius || !slow) continue;
        v[V.money] += v[V.fare];
        v[V.trips] += 1;
        v[V.ticksLeft] += p.bonus * rate;
        [v[V.carrying], v[V.fare], v[V.target]] = [0, 0, p.hail];
        ctx.destroy(t.ids[row]);
        ctx.emit(p.paid, cab.t.ids[cab.row]);
      }
    } else {
      const rider = slow ? waiting.find((w) => span(w, me) < p.radius) : undefined;
      if (rider) {
        const trip = (s: Pt) => span(s, rider);
        const fit = stops.filter((s) => trip(s) >= p.tripMin && trip(s) <= p.tripMax);
        // 맞는 거리의 자리가 없으면 가장 먼 자리 (자리가 하나뿐인 지도에서도 판이 돈다)
        const to = fit.length ? fit[ctx.rng.int(0, fit.length - 1)] : stops.reduce((a, b) => (trip(b) > trip(a) ? b : a), rider);
        const dist = trip(to), place = p.places.reduce((a, b) => (span(b, to) < span(a, to) ? b : a), p.places[0]);
        ctx.destroy(rider.id);
        ctx.spawn(p.goal, { pos: to });
        [v[V.carrying], v[V.fare], v[V.target]] = [1, p.base + Math.round((dist / p.meter) * p.perMeter), place?.name ?? ""];
        v[V.ticksLeft] += Math.round((dist / p.pace) * rate);
        ctx.emit(p.pickup, cab.t.ids[cab.row]);
      } else {
        if (v[V.target] === "") v[V.target] = p.hail;
        // 너무 멀어진 손님은 떠난다 (아래에서 가까운 자리에 새 손님이 선다)
        for (const w of waiting) if (span(w, me) > p.giveUp) ctx.destroy(w.id);
      }
    }
    const left = waiting.filter((w) => ctx.alive(w.id));
    if (left.length < p.want && stops.length) {
      const free = stops.filter((s) => !left.some((w) => span(w, s) < 1));
      const ring = free.filter((s) => span(s, me) >= p.near && span(s, me) <= p.far), pool = ring.length ? ring : free.filter((s) => span(s, me) >= p.near);
      if (pool.length) ctx.spawn(p.customers[ctx.rng.int(0, p.customers.length - 1)], { pos: pool[ctx.rng.int(0, pool.length - 1)] });
    }
    v[V.ticksLeft] = Math.min(v[V.ticksLeft], v[V.secondsMax] * rate) - 1;
    v[V.seconds] = Math.max(0, Math.ceil(v[V.ticksLeft] / rate));
    if (v[V.ticksLeft] > 0) return;
    v[V.best] = Math.max(v[V.best], v[V.money]);
    const won = v[V.money] >= v[V.quota];
    ctx.emit(won ? p.win : p.lose, cab.t.ids[cab.row]);
    ctx.game.status = won ? "won" : "lost";
  },
);

const guide = system(
  { tag: ref("component"), arrow: ref("component"), waiting: ref("component"), goals: ref("component"), lift: num(), meter: num() },
  "길 안내: arrow 엔티티를 tag 택시 위 lift 높이에 두고 갈 곳(goals 가 있으면 그것, 없으면 가장 가까운 waiting 손님)을 가리키게 돌린다. meters 변수 = 거기까지 거리(px ÷ meter). 갈 곳이 없으면 화살표를 숨긴다",
  (ctx, p) => {
    const cab = ctx.rows(p.tag)[0];
    if (!cab) return;
    const me = at(cab.t, cab.row), z = numCol(cab.t, F.height.z)?.[cab.row] ?? 0;
    const goals = ctx.rows(p.goals).map(({ t, row }) => at(t, row));
    const spots = goals.length ? goals : ctx.rows(p.waiting).map(({ t, row }) => at(t, row));
    const to = spots.length ? spots.reduce((a, b) => (span(b, me) < span(a, me) ? b : a)) : undefined;
    vars(ctx.game)[V.meters] = to ? Math.round(span(to, me) / p.meter) : 0;
    for (const { t, row } of ctx.rows(p.arrow)) {
      const a = core(t), hz = numCol(t, F.height.z), angle = numCol(t, F.look.angle), alpha = numCol(t, F.look.alpha);
      [a.x[row], a.y[row]] = [me.x, me.y];
      if (hz) hz[row] = z + p.lift;
      if (angle && to) angle[row] = angleOf(to.x - me.x, to.y - me.y);
      if (alpha) alpha[row] = to ? 1 : 0;
    }
  },
);

const chase = system(
  { tag: ref("component"), rig: ref("component"), ahead: num(), lift: num(), turnRate: num(), fov: num(), fovSpeed: num(), fovRate: num(), top: num() },
  "뒤를 따라가는 카메라: rig 엔티티를 tag 차 앞 ahead·위 lift 에 두고 (카메라가 이것을 따라간다), camYaw 변수를 차가 향한 쪽으로 초당 turnRate 비율씩 돌린다. camFov 는 fov + 속력/top × fovSpeed 로 초당 fovRate 비율씩 다가간다",
  (ctx, p) => {
    const v = vars(ctx.game), car = ctx.rows(p.tag)[0];
    if (!car) return;
    const me = at(car.t, car.row), f = heading(car.t, car.row);
    const z = numCol(car.t, F.height.z)?.[car.row] ?? 0, speed = Math.abs(numCol(car.t, F.car.speed)?.[car.row] ?? 0);
    const diff = ((((angleOf(f.x, f.y) - v[V.camYaw]) % 360) + 540) % 360) - 180;
    v[V.camYaw] = (((v[V.camYaw] + diff * Math.min(1, p.turnRate * ctx.dt)) % 360) + 360) % 360;
    v[V.camFov] += (p.fov + (Math.min(speed, p.top) / p.top) * p.fovSpeed - v[V.camFov]) * Math.min(1, p.fovRate * ctx.dt);
    for (const { t, row } of ctx.rows(p.rig)) {
      const o = core(t), hz = numCol(t, F.height.z);
      [o.x[row], o.y[row]] = [me.x + f.x * p.ahead, me.y + f.y * p.ahead];
      if (hz) hz[row] = z + p.lift;
    }
  },
);

const pan = system({ yaw: ref("numberVar"), rate: num() }, "yaw 변수(카메라가 보는 쪽)를 초당 rate 도씩 돌린다 (타이틀·결과 화면에서 도시를 천천히 둘러본다)", (ctx, p) => {
  ctx.game.vars[p.yaw] = (Number(ctx.game.vars[p.yaw]) + p.rate * ctx.dt) % 360;
});

export const systems: SystemRegistry = { drive, fares, guide, chase, pan };
