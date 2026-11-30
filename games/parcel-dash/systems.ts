// Parcel Dash(Neon Rush) 전용 시스템 (게임 규칙): 출발 신호, 플레이어 차 조종(니트로·드리프트), 라이벌 차 운전, 랩·순위·부스트 패드·되돌리기, 뒤를 따라가는 카메라, 타이틀 카메라 흔들기. (뒤집힌 차 세우기 upright·부딪힘 소리 crash·광장 관중 걷기 stroll 은 기능 모듈)
import { core, numCol, type SystemTable } from "../../engine/sim/ecs.ts";
import { angleOf, cosSin } from "../../engine/sim/math.ts";
import { arr, emits, num, ref, system, tags } from "../../engine/sim/params.ts";
import type { Ctx, SystemRegistry } from "../../engine/sim/types.ts";
import { F, V, vars } from "./components.gen.ts";

/** (x, y) 의 길이 (Math.hypot 은 엔진마다 결과가 달라 쓰지 않는다) */
export const span = (x: number, y: number) => Math.sqrt(x * x + y * y);

type Pt = { x: number; y: number };

/** 몸의 앞(+x)이 바닥 평면에서 향하는 쪽 (tilt 가 아직 없으면 +x) */
function heading(t: SystemTable, r: number): Pt {
  const w = numCol(t, F.tilt.w)?.[r];
  if (w === undefined) return { x: 1, y: 0 };
  const x = numCol(t, F.tilt.x)?.[r] ?? 0, y = numCol(t, F.tilt.y)?.[r] ?? 0, z = numCol(t, F.tilt.z)?.[r] ?? 0;
  const fx = 1 - 2 * (y * y + z * z), fy = 2 * (x * y + w * z), len = Math.sqrt(fx * fx + fy * fy);
  return len > 0 ? { x: fx / len, y: fy / len } : { x: 1, y: 0 };
}

/** 길 안내점 하나: 자리, 진행 방향(앞뒤 점을 이은 쪽), 그 점에서 길이 휜 반지름 (곧으면 Infinity) */
export interface Waypoint extends Pt {
  tx: number;
  ty: number;
  radius: number;
}

/** wp 엔티티들(만든 차례 = 도는 차례)로 길 안내점을 만든다 */
export function course(points: Pt[]): Waypoint[] {
  const n = points.length;
  return points.map((p, i) => {
    const a = points[(i - 1 + n) % n], b = points[(i + 1) % n];
    const dx = b.x - a.x, dy = b.y - a.y, len = Math.sqrt(dx * dx + dy * dy) || 1;
    // 세 점을 지나는 원의 반지름 (나란하면 Infinity)
    const ab = span(p.x - a.x, p.y - a.y), bc = span(b.x - p.x, b.y - p.y), ca = span(b.x - a.x, b.y - a.y);
    const area2 = Math.abs((p.x - a.x) * (b.y - a.y) - (p.y - a.y) * (b.x - a.x));
    return { x: p.x, y: p.y, tx: dx / len, ty: dy / len, radius: area2 < 1e-6 ? Infinity : (ab * bc * ca) / (2 * area2) };
  });
}

/** 운전 솜씨: 앞을 보는 거리(+ 속력 × lookSpeed), 핸들을 꺾는 세기, 옆으로 견딜 가속(코너 속력), 브레이크 가속, 속력 여유, 비켜 달리기를 다 하는 길의 반지름 */
export interface Craft {
  laneRadius: number;
  look: number;
  lookSpeed: number;
  turn: number;
  grip: number;
  decel: number;
  margin: number;
}

/** 다음 안내점 next 부터 길을 따라 가는 차가 낼 조종 값: steer(-1~1), gas(0·1), brake(0~1), 지금 낼 수 있는 속력 allowed */
export function pilotInput(wps: Waypoint[], next: number, at: Pt, face: Pt, speed: number, lane: number, c: Craft) {
  const n = wps.length;
  // 앞을 볼 점: next 부터 길을 따라 look 만큼 간 안내점 (lane 만큼 옆으로)
  let i = next % n, walked = span(wps[i].x - at.x, wps[i].y - at.y);
  const ahead = c.look + Math.abs(speed) * c.lookSpeed;
  for (let k = 0; k < n && walked < ahead; k++) {
    const j = (i + 1) % n;
    walked += span(wps[j].x - wps[i].x, wps[j].y - wps[i].y);
    i = j;
  }
  // 옆으로 비켜 달리기(lane)는 곧은 길에서만 다 하고, 휜 곳에서는 반지름 laneRadius 아래로 갈수록 가운데로 (벽을 긁지 않게)
  const w = wps[i], side = lane * Math.min(1, w.radius / c.laneRadius), aim = { x: w.x - w.ty * side, y: w.y + w.tx * side };
  const dx = aim.x - at.x, dy = aim.y - at.y, len = span(dx, dy) || 1;
  const angle = (angleOf(face.x * dx + face.y * dy, face.x * dy - face.y * dx) * Math.PI) / 180; // + 면 시계 방향 (1도 단위)
  const steer = Math.max(-1, Math.min(1, angle * c.turn));
  // 낼 수 있는 속력: 앞 코너마다 (√(grip × 반지름))² + 2 × decel × 거리 의 가장 작은 것
  let allowed = Infinity, dist = span(wps[next % n].x - at.x, wps[next % n].y - at.y);
  const horizon = (speed * speed) / (2 * c.decel) + c.look;
  for (let k = 0, j = next % n; k < n && dist < horizon; k++) {
    const corner = c.grip * wps[j].radius;
    allowed = Math.min(allowed, Math.sqrt(corner + 2 * c.decel * dist));
    const nx = (j + 1) % n;
    dist += span(wps[nx].x - wps[j].x, wps[nx].y - wps[j].y);
    j = nx;
  }
  const over = speed - allowed;
  return { steer, gas: over < -c.margin ? 1 : 0, brake: over > c.margin ? Math.min(1, over / (4 * c.margin)) : 0, allowed, aimLen: len };
}

const waypoints = (ctx: Ctx, tag: string) => course(ctx.rows(tag).map(({ t, row }) => ({ x: core(t).x[row], y: core(t).y[row] })));

/** 처음 값 기억: base 컴포넌트가 비어 있으면 차의 power·top·grip 을 적어 둔다 (니트로·드리프트·따라잡기가 이 값에 곱한다) */
function remember(t: SystemTable, r: number) {
  const bp = numCol(t, F.base.power), bt = numCol(t, F.base.top), bg = numCol(t, F.base.grip);
  const p = numCol(t, F.car.power), tp = numCol(t, F.car.top), g = numCol(t, F.car.grip);
  if (!bp || !bt || !bg || !p || !tp || !g) return undefined;
  if (bp[r] === 0) [bp[r], bt[r], bg[r]] = [p[r], tp[r], g[r]];
  return { power: bp[r], top: bt[r], grip: bg[r], p, tp, g };
}

const signal = system(
  { beeps: arr(emits()), go: emits(), show: num() },
  "출발 신호 (씬의 readyTicks 가 1 이상일 때): readyTicks(조작이 먹기 시작하는 틱)까지 남은 틱을 count 변수에 쓴다 (0 보다 크면 출발 전). 남은 초가 beeps 수 이하로 바뀔 때마다 notice 에 남은 초(3·2·1)를 쓰고 beeps[남은 초 - 1] 이벤트 (그 전에는 비워 둔다), 0 이 되는 틱에 GO! 와 go. GO! 는 show 초 뒤에 지운다 (그동안 count 는 음수로 센다)",
  (ctx, p) => {
    const v = vars(ctx.game), rate = ctx.def.tickRate;
    const ready = ctx.def.scenes?.[ctx.game.scene]?.readyTicks ?? 0;
    const left = ready - ctx.game.sceneTick - 1; // 이 틱이 지난 뒤 남은 틱
    if (left < -p.show * rate) return;
    v[V.count] = left;
    if (left === 0) {
      v[V.notice] = "GO!";
      ctx.emit(p.go);
    } else if (left > 0) {
      const sec = Math.ceil(left / rate);
      if (sec <= p.beeps.length && (sec !== Math.ceil((left + 1) / rate) || v[V.notice] === "")) {
        v[V.notice] = String(sec);
        const beep = p.beeps[sec - 1];
        if (beep) ctx.emit(beep);
      }
    } else if (left === -p.show * rate && v[V.notice] === "GO!") v[V.notice] = "";
  },
);

const drive = system(
  {
    tag: tags(), left: ref("action"), right: ref("action"), brake: ref("action"), nitro: ref("action"), drift: ref("action"),
    steerRate: num(), calm: num(), slow: num(), boostPower: num(), boostTop: num(), drain: num(), refill: num(), driftGrip: num(), driftSpeed: num(), driftRefill: num(), perKmh: num(), boost: emits(),
  },
  "tag 차를 플레이어가 몬다 (count 변수가 0 보다 크면 출발 전이라 브레이크): left·right(스틱 x)로 핸들을 steerRate 씩 돌려 꺾고 (속력이 calm 일 때 절반만 꺾인다), 늘 저절로 가속하고 (아케이드식), brake(스틱 아래)는 속력이 slow 보다 빠르면 브레이크·느리면 후진. nitro 를 누르는 동안 nitro 변수(0~100)를 틱마다 drain 씩 써서 power×boostPower·top×boostTop (boosting 변수 1, 켜지는 틱에 boost 이벤트). drift 를 누른 채 driftSpeed 보다 빠르게 꺾으면 grip×driftGrip 으로 미끄러지며 nitro 를 driftRefill 씩 채운다. 그 밖에도 nitro 는 틱마다 refill 씩 찬다. speed 변수에 속력(px/s ÷ perKmh, 화면의 km/h)",
  (ctx, p) => {
    const v = vars(ctx.game);
    for (const t of ctx.tables(p.tag)) {
      const gas = numCol(t, F.car.gas), steer = numCol(t, F.car.steer), brake = numCol(t, F.car.brake), speed = numCol(t, F.car.speed), wheel = numCol(t, F.helm.steer);
      if (!gas || !steer || !brake || !speed || !wheel) continue;
      for (let r = 0; r < t.ids.length; r++) {
        const base = remember(t, r);
        if (!base) continue;
        v[V.speed] = Math.round(Math.abs(speed[r]) / p.perKmh);
        const stick = ctx.stick;
        const want = stick ? stick.x : (ctx.input.has(p.right) ? 1 : 0) - (ctx.input.has(p.left) ? 1 : 0);
        wheel[r] += Math.max(-p.steerRate, Math.min(p.steerRate, want - wheel[r]));
        const fast = Math.abs(speed[r]);
        steer[r] = wheel[r] / (1 + fast / p.calm);
        const stop = stick ? stick.y > 0.4 : ctx.input.has(p.brake);
        if (v[V.count] > 0) [gas[r], brake[r]] = [0, 1];
        else if (stop) [gas[r], brake[r]] = speed[r] > p.slow ? [0, 1] : [-1, 0];
        else [gas[r], brake[r]] = [1, 0];
        const boosting = v[V.count] <= 0 && ctx.input.has(p.nitro) && v[V.nitro] > 0 && gas[r] > 0;
        if (boosting && v[V.boosting] === 0) ctx.emit(p.boost, t.ids[r]);
        v[V.boosting] = boosting ? 1 : 0;
        if (boosting) v[V.nitro] = Math.max(0, v[V.nitro] - p.drain);
        base.p[r] = base.power * (boosting ? p.boostPower : 1);
        base.tp[r] = base.top * (boosting ? p.boostTop : 1);
        const drifting = ctx.input.has(p.drift) && fast > p.driftSpeed && Math.abs(wheel[r]) > 0.5;
        base.g[r] = base.grip * (drifting ? p.driftGrip : 1);
        v[V.drifting] = drifting ? 1 : 0;
        v[V.nitro] = Math.min(v[V.nitroMax], v[V.nitro] + p.refill + (drifting ? p.driftRefill : 0));
      }
    }
  },
);

const pilot = system(
  {
    tag: ref("component"), wps: ref("component"), racer: ref("component"), laneRadius: num(), look: num(), lookSpeed: num(), turn: num(), grip: num(), decel: num(), margin: num(),
    rubber: num(), rubberMin: num(), rubberMax: num(), jamSpeed: num(), jamTicks: num(), backTicks: num(),
  },
  "tag 라이벌 차가 wps 안내점을 따라 달린다 (count 변수가 0 보다 크면 출발 전이라 브레이크): 앞으로 look + 속력×lookSpeed 만큼 간 안내점(rival.lane 만큼 옆, 길이 휜 곳에서는 반지름/laneRadius 만큼만)을 향해 어긋난 각도 × turn 으로 꺾고, 앞 코너마다 √(grip × 반지름) 과 decel 브레이크로 낼 수 있는 속력을 margin 넘게 넘으면 브레이크. 플레이어(tag 가 없는 racer)보다 안내점 하나만큼 뒤질 때마다 power·top 을 rubber 씩 더해 (rubberMin~rubberMax 배) 따라잡거나 늦춘다. 앞으로 가려는데 jamTicks 틱 내내 jamSpeed 보다 느리면 (벽에 박았다) backTicks 틱 동안 반대로 꺾으며 후진",
  (ctx, p) => {
    const v = vars(ctx.game), wps = waypoints(ctx, p.wps);
    if (wps.length < 3) return;
    const lead = ctx.rows(p.racer).find(({ t }) => !t.components.includes(p.tag));
    const leadPassed = lead ? (numCol(lead.t, F.racer.passed)?.[lead.row] ?? 0) : 0;
    for (const t of ctx.tables(p.tag)) {
      const c = core(t), gas = numCol(t, F.car.gas), steer = numCol(t, F.car.steer), brake = numCol(t, F.car.brake), speed = numCol(t, F.car.speed);
      const next = numCol(t, F.racer.passed), lane = numCol(t, F.rival.lane), jam = numCol(t, F.wedge.ticks), back = numCol(t, F.wedge.back), done = numCol(t, F.racer.done);
      if (!gas || !steer || !brake || !speed || !next || !lane || !jam || !back || !done) continue;
      for (let r = 0; r < t.ids.length; r++) {
        const base = remember(t, r);
        if (!base) continue;
        if (v[V.count] > 0) {
          [gas[r], brake[r], steer[r]] = [0, 1, 0];
          continue;
        }
        const k = Math.max(p.rubberMin, Math.min(p.rubberMax, 1 + (leadPassed - next[r]) * p.rubber));
        base.p[r] = base.power * k;
        base.tp[r] = base.top * k;
        const at = { x: c.x[r], y: c.y[r] }, face = heading(t, r);
        const out = pilotInput(wps, next[r] % wps.length, at, face, speed[r], done[r] ? 0 : lane[r], p);
        if (back[r] > 0) {
          [gas[r], brake[r], steer[r]] = [-1, 0, -Math.sign(out.steer || 1)];
          back[r] -= 1;
          continue;
        }
        jam[r] = Math.abs(speed[r]) < p.jamSpeed ? jam[r] + 1 : 0;
        if (jam[r] >= p.jamTicks) [jam[r], back[r]] = [0, p.backTicks];
        [gas[r], brake[r], steer[r]] = [out.gas, out.brake, out.steer];
      }
    }
  },
);

/** 틱 → "분:초.백분의일초" */
const clock = (ticks: number, rate: number) => {
  const cs = Math.floor((ticks * 100) / rate), m = Math.floor(cs / 6000), s = Math.floor(cs / 100) % 60;
  return `${m}:${String(s).padStart(2, "0")}.${String(cs % 100).padStart(2, "0")}`;
};

const race = system(
  {
    tag: tags(), wps: ref("component"), pads: ref("component"), player: ref("component"), reset: ref("action"),
    reach: num(), padReach: num(), kick: num(), padNitro: num(), padCool: num(), wrongSpeed: num(), wrongTicks: num(), wrongText: ref("var"), lift: num(), dnf: num(),
    lap: emits(), pad: emits(), win: emits(), lose: emits(), reborn: emits(),
  },
  "레이스: tag 차(racer)가 wps 안내점을 차례로 지나면 (안내점에서 진행 방향 앞쪽으로 넘어섰고 reach 안) racer.passed+1. 출발선 바로 뒤 안내점(0번)을 다시 지나면 한 바퀴 (플레이어는 lap 이벤트, 바퀴 시간·가장 빠른 바퀴 best), laps 바퀴를 돌면 racer.done 과 들어온 틱 racer.finish. 순위(place)는 들어온 차례, 그다음 지난 안내점 수, 그다음 다음 안내점까지 가까운 차례. pads 에 padReach 안으로 지나면 앞쪽으로 kick px/s 를 더하고 (플레이어는 nitro +padNitro, pad 이벤트) padCool 틱 동안 다시 안 받는다. 플레이어가 진행 반대쪽으로 wrongSpeed 넘게 wrongTicks 틱 달리면 notice 에 wrongText 변수 글. reset 을 누르면 플레이어 차를 마지막에 지난 안내점에 길 쪽으로 lift 만큼 띄워 다시 놓는다 (reborn). 플레이어가 다 돌면 1등이면 win 이벤트와 함께 이기고 아니면 lose 와 함께 진다 (a=차, b=순위). 라이벌이 먼저 다 돌고 dnf 초가 지나도 못 들어오면 진다. 출발 뒤(count 0 이하)에만 time·lapText 시계가 돈다",
  (ctx, p) => {
    const v = vars(ctx.game), rate = ctx.def.tickRate, wps = waypoints(ctx, p.wps), n = wps.length;
    if (n < 3) return;
    const racing = v[V.count] <= 0;
    const pads = ctx.rows(p.pads).map(({ t, row }) => ({ x: core(t).x[row], y: core(t).y[row] }));
    type Car = { id: number; t: SystemTable; r: number; me: boolean; passed: number; done: number; finish: number; gap: number };
    const cars: Car[] = [];
    for (const t of ctx.tables(p.tag)) {
      const c = core(t), passed = numCol(t, F.racer.passed), done = numCol(t, F.racer.done), finish = numCol(t, F.racer.finish), cool = numCol(t, F.racer.cool), wrong = numCol(t, F.racer.wrong);
      if (!passed || !done || !finish || !cool || !wrong) continue;
      const me = t.components.includes(p.player);
      for (let r = 0; r < t.ids.length; r++) {
        // 안내점 지나기 (한 틱에 여럿도)
        for (let k = 0; k < n && !done[r]; k++) {
          const w = wps[passed[r] % n], dx = c.x[r] - w.x, dy = c.y[r] - w.y;
          if (dx * w.tx + dy * w.ty < 0 || dx * dx + dy * dy > p.reach * p.reach) break;
          passed[r] += 1;
          if (passed[r] > 1 && (passed[r] - 1) % n === 0) {
            const lapsDone = (passed[r] - 1) / n;
            if (lapsDone >= v[V.laps]) [done[r], finish[r]] = [1, v[V.time]];
            if (me) {
              const took = v[V.time] - v[V.lapStart];
              if (v[V.best] === 0 || took < v[V.best]) v[V.best] = took;
              v[V.lapStart] = v[V.time];
              v[V.lap] = Math.min(v[V.laps], lapsDone + 1);
              v[V.bestText] = clock(v[V.best], rate);
              ctx.emit(p.lap, t.ids[r], lapsDone);
            }
          }
        }
        // 부스트 패드
        if (cool[r] > 0) cool[r] -= 1;
        else if (pads.some((q) => (q.x - c.x[r]) * (q.x - c.x[r]) + (q.y - c.y[r]) * (q.y - c.y[r]) < p.padReach * p.padReach)) {
          const f = heading(t, r);
          c.vx[r] += f.x * p.kick;
          c.vy[r] += f.y * p.kick;
          cool[r] = p.padCool;
          if (me) {
            v[V.nitro] = Math.min(v[V.nitroMax], v[V.nitro] + p.padNitro);
            ctx.emit(p.pad, t.ids[r]);
          }
        }
        const w = wps[passed[r] % n];
        if (me && racing && !done[r]) {
          // 역주행·되돌리기
          const along = c.vx[r] * w.tx + c.vy[r] * w.ty;
          wrong[r] = along < -p.wrongSpeed ? wrong[r] + 1 : 0;
          const text = String(ctx.game.vars[p.wrongText] ?? "");
          if (wrong[r] >= p.wrongTicks) v[V.notice] = text;
          else if (v[V.notice] === text) v[V.notice] = "";
          if (ctx.pressed.has(p.reset)) {
            const back = wps[(passed[r] - 1 + n) % n], [qw, qz] = cosSin(angleOf(back.tx, back.ty) / 2);
            [c.x[r], c.y[r], c.vx[r], c.vy[r]] = [back.x, back.y, 0, 0];
            ctx.setField(t.ids[r], "height.z", p.lift);
            ctx.setField(t.ids[r], "height.vz", 0);
            for (const [k, val] of [["x", 0], ["y", 0], ["z", qz], ["w", qw]] as const) ctx.setField(t.ids[r], `tilt.${k}`, val);
            ctx.emit(p.reborn, t.ids[r]);
          }
        }
        cars.push({ id: t.ids[r], t, r, me, passed: passed[r], done: done[r], finish: finish[r], gap: span(c.x[r] - w.x, c.y[r] - w.y) });
      }
    }
    cars.sort((a, b) => b.done - a.done || (a.done ? a.finish - b.finish : 0) || b.passed - a.passed || a.gap - b.gap || a.id - b.id);
    const mine = cars.find((c) => c.me);
    if (!mine) return;
    v[V.place] = cars.indexOf(mine) + 1;
    v[V.racers] = cars.length;
    if (racing && !mine.done) {
      v[V.time] += 1;
      v[V.timeText] = clock(v[V.time], rate);
      v[V.lapText] = clock(v[V.time] - v[V.lapStart], rate);
    }
    if (mine.done && ctx.game.status === "playing") {
      v[V.finishText] = clock(mine.finish, rate);
      if (v[V.record] === 0 || mine.finish < v[V.record]) v[V.record] = mine.finish;
      v[V.recordText] = clock(v[V.record], rate);
      ctx.emit(v[V.place] === 1 ? p.win : p.lose, mine.id, v[V.place]);
      ctx.game.status = v[V.place] === 1 ? "won" : "lost";
      return;
    }
    const first = cars.find((c) => !c.me && c.done);
    if (first && v[V.time] - first.finish > p.dnf * rate) {
      v[V.finishText] = "DNF";
      ctx.emit(p.lose, mine.id, v[V.place]);
      ctx.game.status = "lost";
    }
  },
);

const chase = system(
  { tag: tags(), rig: ref("component"), beam: ref("component"), flame: ref("component"), ahead: num(), lift: num(), turnRate: num(), fov: num(), fovSpeed: num(), fovBoost: num(), fovRate: num(), top: num(), beamAhead: num(), flameBack: num(), flameLift: num() },
  "뒤를 따라가는 카메라: rig 엔티티를 tag 차 앞 ahead·위 lift 에 두고 (카메라가 이것을 따라간다), camYaw 변수를 차가 향한 쪽으로 초당 turnRate 비율씩 돌린다. camFov 는 fov + 속력/top × fovSpeed (니트로 boosting 이면 + fovBoost) 로 초당 fovRate 비율씩 다가간다. beam(전조등 빛)은 차 앞 beamAhead 에, flame(니트로 불꽃)은 차 뒤 flameBack·위 flameLift 에 차가 보는 쪽으로 두고 boosting 일 때만 보인다",
  (ctx, p) => {
    const v = vars(ctx.game), dt = ctx.dt;
    const car = ctx.rows(p.tag)[0];
    if (!car) return;
    const c = core(car.t), r = car.row, f = heading(car.t, r);
    const z = numCol(car.t, F.height.z)?.[r] ?? 0, speed = Math.abs(numCol(car.t, F.car.speed)?.[r] ?? 0);
    const want = angleOf(f.x, f.y);
    const diff = ((((want - v[V.camYaw]) % 360) + 540) % 360) - 180;
    v[V.camYaw] = ((v[V.camYaw] + diff * Math.min(1, p.turnRate * dt)) % 360 + 360) % 360;
    const fov = p.fov + (Math.min(speed, p.top) / p.top) * p.fovSpeed + (v[V.boosting] ? p.fovBoost : 0);
    v[V.camFov] += (fov - v[V.camFov]) * Math.min(1, p.fovRate * dt);
    const place = (tag: string, dist: number, lift: number) => {
      for (const { t, row } of ctx.rows(tag)) {
        const o = core(t);
        [o.x[row], o.y[row]] = [c.x[r] + f.x * dist, c.y[r] + f.y * dist];
        const hz = numCol(t, F.height.z);
        if (hz) hz[row] = z + lift;
        const angle = numCol(t, F.look.angle);
        if (angle) angle[row] = want;
        const alpha = numCol(t, F.look.alpha);
        if (alpha && tag === p.flame) alpha[row] = v[V.boosting] ? 1 : 0;
      }
    };
    place(p.rig, p.ahead, p.lift);
    place(p.beam, p.beamAhead, 0);
    place(p.flame, -p.flameBack, p.flameLift);
  },
);

const swing = system({ yaw: ref("numberVar"), center: num(), amplitude: num(), periodTicks: num() }, "yaw 변수(카메라가 보는 쪽) = center + amplitude·sin(2π·sceneTick/periodTicks) (타이틀·결과 화면에서 출발선을 좌우로 천천히 둘러본다)", (ctx, p) => {
  ctx.game.vars[p.yaw] = p.center + p.amplitude * cosSin((360 * (ctx.game.sceneTick % p.periodTicks)) / p.periodTicks)[1];
});

export const systems: SystemRegistry = { signal, drive, pilot, race, chase, swing };
