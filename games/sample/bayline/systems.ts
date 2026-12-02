// Bayline 전용 시스템 (게임 규칙): 플레이어마다 카메라 기준으로 걷기, 아무 차에나 타고 내리기, 운전, 달려오는 차 앞에서 비키는 행인, 안내 글·속력 계기판, 의뢰(단계를 이어 붙인 임무), 카메라 거리, 타이틀 카메라 돌리기.
import { core, numCol, type SystemTable } from "../../../engine/sim/ecs.ts";
import { angleOf, clamp, cosSin, len, wrapAngle } from "../../../engine/sim/math.ts";
import { arr, bool, emits, num, obj, opt, pair, ref, str, system, tags, type Resolved } from "../../../engine/sim/params.ts";
import type { PlayerInput, SystemRegistry } from "../../../engine/sim/types.ts";
import { varsOf } from "../../../engine/sim/vars.ts";
import { F, P, playerVars, V, vars } from "./components.gen.ts";

/** 엔티티를 가진 플레이어 번호: pawn.player (pawn 이 없으면 1번) */
const playerOf = (t: SystemTable, r: number) => numCol(t, "pawn.player")?.[r] ?? 1;

type Ctx = Parameters<Parameters<typeof system>[2]>[0];
type Pt = { x: number; y: number };
const flat = (a: Pt, b: Pt) => len(a.x - b.x, a.y - b.y);
/** 상자 하나의 바닥 사각형 */
type Box = { x0: number; x1: number; y0: number; y1: number };
const boxOf = (t: SystemTable, r: number): Box => {
  const c = core(t);
  return { x0: c.x[r] - c.w[r] / 2, x1: c.x[r] + c.w[r] / 2, y0: c.y[r] - c.h[r] / 2, y1: c.y[r] + c.h[r] / 2 };
};
/** 플레이어마다 첫 tag 엔티티 하나 (번호 → 행) */
function firstOf(ctx: Ctx, tag: string | string[]) {
  const out = new Map<number, { t: SystemTable; row: number }>();
  for (const r of ctx.rows(tag)) if (!out.has(playerOf(r.t, r.row))) out.set(playerOf(r.t, r.row), r);
  return out;
}
/** 플레이어 번호 1..count */
const everyone = (ctx: Ctx) => Array.from({ length: Math.max(1, ctx.game.players.length) }, (_, i) => i + 1);

/** 카메라(yaw 도) 기준 방향키 입력을 바닥 평면 방향으로 (길이 0~1). 스틱이 있으면 스틱 */
function wish(me: PlayerInput, yaw: number) {
  const s = me.stick;
  let ix = s ? s.x : (me.input.has("right") ? 1 : 0) - (me.input.has("left") ? 1 : 0);
  let iy = s ? -s.y : (me.input.has("up") ? 1 : 0) - (me.input.has("down") ? 1 : 0);
  const mag = len(ix, iy);
  if (mag > 1) (ix /= mag), (iy /= mag);
  const [fx, fy] = cosSin(yaw); // 앞
  const [rx, ry] = [-fy, fx]; // 오른쪽 (위에서 보아 시계 방향 90도)
  return { x: fx * iy + rx * ix, y: fy * iy + ry * ix, n: Math.min(1, mag) };
}

const walk = system(
  { tag: tags(), yaw: ref("numberVar"), run: num(), idleBelow: num(), walkBelow: num(), accel: num(), turnRate: num() },
  "걷기: tag 엔티티를 그 플레이어(pawn)의 카메라(yaw 변수)가 보는 쪽 기준 그 플레이어의 방향키·스틱 쪽으로 run 속력까지 초당 accel 비율로 다가가게 움직이고, 움직이는 쪽으로 초당 turnRate 도까지 돌린다. 손을 떼면 idleBelow 보다 느려질 때 선다. stride.pose 는 idle(idleBelow 보다 느릴 때)·walk(walkBelow 보다 느릴 때)·run",
  (ctx, p) => {
    const k = Math.min(1, p.accel * ctx.dt);
    for (const { t, row } of ctx.rows(p.tag)) {
      const n = playerOf(t, row), want = wish(ctx.player(n), Number(varsOf(ctx.game, p.yaw, n)[p.yaw]));
      const c = core(t), angle = numCol(t, F.look.angle);
      c.vx[row] += (want.x * p.run - c.vx[row]) * k;
      c.vy[row] += (want.y * p.run - c.vy[row]) * k;
      const sp = len(c.vx[row], c.vy[row]);
      if (!want.n && sp < p.idleBelow) [c.vx[row], c.vy[row]] = [0, 0];
      if (angle && want.n) angle[row] = wrapAngle(angle[row] + clamp(wrapAngle(angleOf(want.x, want.y) - angle[row]), -p.turnRate * ctx.dt, p.turnRate * ctx.dt));
      ctx.setField(t.ids[row], F.stride.pose, sp < p.idleBelow ? "idle" : sp < p.walkBelow ? "walk" : "run");
    }
  },
  { playerVars: true },
);

const drive = system(
  { tag: tags(), power: num(), top: num(), back: num(), stop: num(), drag: num(), turn: num(), grip: num() },
  "운전: tag 차(wheel 컴포넌트)를 그 플레이어(pawn)의 위·아래 방향키로 가속(power px/s², 최고 top)·제동(stop)·후진(최고 back) 하고, 손을 떼면 drag 로 선다. 좌우는 초당 turn 도까지 돌리되 grip 속력보다 느리면 그만큼 덜 돈다 (후진은 반대로). 벽·차에 막혀 줄어든 속력(move3d 가 바꾼 vel)을 다음 틱의 속력으로 이어 받는다. wheel.speed 는 앞쪽 속력(후진은 −)",
  (ctx, p) => {
    for (const { t, row } of ctx.rows(p.tag)) {
      const i = ctx.player(playerOf(t, row)).input;
      const gas = (i.has("up") ? 1 : 0) - (i.has("down") ? 1 : 0), steer = (i.has("right") ? 1 : 0) - (i.has("left") ? 1 : 0);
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

/** 걷는 엔티티 근처에서 탈 수 있는 가장 가까운 차 */
function nearestCar(ctx: Ctx, cars: string | string[], me: Pt, reach: number) {
  let best: { t: SystemTable; row: number } | undefined, near = reach;
  for (const r of ctx.rows(cars)) {
    const d = flat(me, { x: core(r.t).x[r.row], y: core(r.t).y[r.row] });
    if (d < near) [best, near] = [r, d];
  }
  return best;
}

const rideShape = { tag: tags(), cars: tags(), driving: tags(), blocks: tags(), action: str(), heroes: arr(ref("prefab")), reach: num(), slow: num(), door: num(), hint: ref("var"), enterText: str(), leaveText: str(), enter: emits(), leave: emits() };
const ride = system(
  rideShape,
  "차 타고 내리기 (플레이어(pawn)마다, 그 플레이어의 action·hint 변수로. 내린 사람·탄 차는 그 플레이어의 것): 걷는 tag 엔티티(하나)가 cars 차(boardable) reach 안에서 action 을 누르면 가장 가까운 차를 그 차의 boardable.ride 프리팹(내가 모는 차)으로 바꾸고 걷는 엔티티는 지운다 (enter 이벤트). 모는 차(wheel)가 slow 보다 느릴 때 누르면 차를 wheel.park 프리팹(세워 둔 차)으로 되돌리고, 왼쪽 door 거리(막혔으면 오른쪽, blocks 상자에서 사람 몸 반지름만큼 떨어진 곳)에 그 플레이어의 사람 프리팹(heroes[n - 1], 없으면 마지막 것)을 세운다 (leave 이벤트. 둘 다 막혔으면 못 내린다). 탈 수 있으면 hint 변수에 enterText, 내릴 수 있으면 leaveText (아니면 빈 글). 세워 둔 차(driver 가 없는 것)의 몸 상자는 늘 향한 쪽에 맞춘다 (boardable.long·wide)",
  (ctx, p) => {
    // 세워 둔 차: 몸 상자를 향한 쪽에 (몸 상자는 축에 나란하다. 달리는 차는 traffic 이 맞춘다)
    for (const t of ctx.tables(p.cars)) {
      const angle = numCol(t, F.look.angle), long = numCol(t, F.boardable.long), wide = numCol(t, F.boardable.wide), c = core(t);
      if (!angle || !long || !wide || numCol(t, F.driver.long)) continue;
      for (let r = 0; r < t.ids.length; r++) {
        const [cos, sin] = cosSin(angle[r]);
        [c.w[r], c.h[r]] = [Math.abs(cos) * long[r] + Math.abs(sin) * wide[r], Math.abs(sin) * long[r] + Math.abs(cos) * wide[r]];
      }
    }
    const walkers = firstOf(ctx, p.tag), drivers = firstOf(ctx, p.driving), taken = new Set<number>(); // 같은 틱에 둘이 한 차에 타지 않게
    for (const n of everyone(ctx)) board(ctx, p, n, walkers.get(n), drivers.get(n), taken);
  },
  { playerVars: true },
);

/** n번 플레이어 한 명의 타고 내리기 (ride 의 본문) */
function board(ctx: Ctx, p: Resolved<typeof rideShape>, n: number, walker: { t: SystemTable; row: number } | undefined, driving: { t: SystemTable; row: number } | undefined, taken: Set<number>) {
  const v = varsOf(ctx.game, p.hint, n), go = ctx.player(n).pressed.has(p.action);
  v[p.hint] = "";
  if (walker) {
    const best = nearestCar(ctx, p.cars, { x: core(walker.t).x[walker.row], y: core(walker.t).y[walker.row] }, p.reach);
    if (!best || taken.has(best.t.ids[best.row])) return;
    v[p.hint] = p.enterText;
    if (!go) return;
    const id = best.t.ids[best.row], at = { x: core(best.t).x[best.row], y: core(best.t).y[best.row] };
    const prefab = ctx.get(id)?.components.boardable?.ride, angle = numCol(best.t, F.look.angle)?.[best.row] ?? 0;
    if (typeof prefab !== "string" || !prefab) return;
    taken.add(id);
    ctx.destroy(id);
    ctx.destroy(walker.t.ids[walker.row]);
    const car = ctx.spawn(prefab, { pos: at });
    ctx.setField(car, F.look.angle, angle);
    ctx.setField(car, F.pawn.player, n);
    ctx.emit(p.enter, car);
    v[p.hint] = "";
    return;
  }
  if (!driving) return;
  const { t, row } = driving, c = core(t), speed = numCol(t, F.wheel.speed)?.[row] ?? 0, angle = numCol(t, F.look.angle)?.[row] ?? 0;
  if (Math.abs(speed) > p.slow) return;
  // 내릴 자리: 왼쪽 문 앞, 막혔으면 오른쪽
  const hero = p.heroes[Math.min(n, p.heroes.length) - 1];
  const clear = (ctx.def.prefabs[hero]?.collider?.w ?? 0) / 2;
  const boxes = ctx.rows(p.blocks).map((r) => boxOf(r.t, r.row));
  const [fx, fy] = cosSin(angle);
  const free = (q: Pt) => boxes.every((b) => q.x < b.x0 - clear || q.x > b.x1 + clear || q.y < b.y0 - clear || q.y > b.y1 + clear);
  const spot = [1, -1].map((s) => ({ x: c.x[row] + fy * p.door * s, y: c.y[row] - fx * p.door * s })).find(free);
  const park = ctx.get(t.ids[row])?.components.wheel?.park;
  if (!spot || typeof park !== "string" || !park) return;
  v[p.hint] = p.leaveText;
  if (!go) return;
  ctx.destroy(t.ids[row]);
  const parked = ctx.spawn(park, { pos: { x: c.x[row], y: c.y[row] } });
  ctx.setField(parked, F.look.angle, angle);
  const out = ctx.spawn(hero, { pos: spot });
  ctx.setField(out, F.look.angle, angle);
  ctx.setField(out, F.pawn.player, n);
  ctx.emit(p.leave, out);
  v[p.hint] = "";
}

const gauge = system(
  { driving: tags(), meter: num() },
  "계기판: 플레이어마다 그 플레이어의 speed 값에 모는 차(driving 의 wheel.speed)의 속력 글을 둔다 (예: 42 km/h, meter px = 1m. 걸을 때는 빈 글)",
  (ctx, p) => {
    const drivers = firstOf(ctx, p.driving);
    for (const n of everyone(ctx)) {
      const driving = drivers.get(n);
      playerVars(ctx.game, n)[P.speed] = driving ? `${Math.round((Math.abs(numCol(driving.t, F.wheel.speed)?.[driving.row] ?? 0) / p.meter) * 3.6)} km/h` : "";
    }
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

/** 의뢰의 한 단계: at 칸으로 가기 (car 면 차로, foot 이면 걸어서, stop 이면 서서), at 이 없으면 차에 타기, tail 이면 그 차를 seconds 초 동안 따라가기 */
const STEP = obj({ text: str(), at: opt(pair(num())), car: opt(bool(), false), foot: opt(bool(), false), stop: opt(bool(), false), show: opt(ref("prefab")), leave: opt(ref("prefab")), tail: opt(ref("prefab")), dir: opt(num(), 0), seconds: opt(num(), 0) });

const missions = system(
  {
    tag: tags(), driving: tags(), job: tags(), start: ref("prefab"), goal: ref("prefab"), radius: num(), slow: num(), far: num(), lose: num(), say: num(),
    list: arr(obj({ title: str(), reward: num(), time: opt(num(), 0), start: pair(num()), steps: arr(STEP) })),
    offer: str(), timeout: str(), lost: str(), won: str(), unit: str(), last: str(), left: str(),
    begin: emits(), step: emits(), win: emits(), fail: emits(),
  },
  "의뢰 (둘이 하면 함께: tag 엔티티 누구든 닿거나 따라가면 된다): list 의 의뢰를 차례로 준다. 다음 의뢰의 시작 칸(start, 타일 좌표)에 start 프리팹을 세우고, tag 엔티티가 radius 안에 오면 시작한다 (begin). 단계마다 goal 문구를 보이고, at 칸에는 goal 프리팹(과 show 프리팹)을 세운다. at 칸 radius 안에 오면 (car 면 driving 차를 몰고, foot 이면 걸어서, stop 이면 slow 보다 느리게) 다음 단계 (step 이벤트, leave 프리팹을 남긴다). at 이 없으면 차에 타면 된다. tail 단계는 at 칸에 tail 차를 dir(0..3 = 동·남·서·북) 쪽으로 세우고, far 안에서 seconds 초 따라가면 된다 (lose 초 넘게 멀어지거나 차가 사라지면 실패). time 초가 지나도 실패 (fail). 끝나면 money += reward (win). 단계·의뢰가 끝나면 job 엔티티를 지운다. say 초 동안 보이는 알림은 say 변수",
  (ctx, p) => {
    const v = vars(ctx.game), rate = ctx.def.tickRate, size = ctx.def.tilemap?.tileSize ?? 1;
    const spot = ([tx, ty]: [number, number]) => ({ x: (tx + 0.5) * size, y: (ty + 0.5) * size });
    const tell = (text: string) => ((v[V.say] = text), (v[V.sayTicks] = p.say * rate));
    if (v[V.sayTicks] > 0 && --v[V.sayTicks] === 0) v[V.say] = "";
    // 의뢰는 둘이 함께: 플레이어 누구든 (tag 엔티티 하나하나가 한 사람. driving 을 가졌으면 차를 모는 중)
    const who = ctx.rows(p.tag).map(({ t, row }) => {
      const car = [p.driving].flat().some((c) => t.components.includes(c));
      return { id: t.ids[row], at: { x: core(t).x[row], y: core(t).y[row] }, car, speed: Math.abs(numCol(t, F.wheel.speed)?.[row] ?? 0) };
    });
    const me = who[0];
    if (!me) return;
    const clear = () => ctx.rows(p.job).forEach(({ t, row }) => ctx.destroy(t.ids[row]));
    /** 단계 i 를 펼친다: 문구, 갈 곳 표시, 따라갈 차 */
    const enter = (m: (typeof p.list)[number], i: number) => {
      const s = m.steps[i];
      [v[V.step], v[V.held], v[V.lost], v[V.goal]] = [i, 0, 0, s.text];
      if (!s.at) return;
      const to = spot(s.at);
      if (s.tail) {
        const id = ctx.spawn(s.tail, { pos: to });
        ctx.setField(id, F.driver.dir, s.dir ?? 0);
        ctx.setField(id, F.driver.wx, to.x);
        ctx.setField(id, F.driver.wy, to.y);
        ctx.setField(id, F.look.angle, (s.dir ?? 0) * 90);
        return;
      }
      ctx.spawn(p.goal, { pos: to });
      if (s.show) ctx.spawn(s.show, { pos: to });
    };
    const end = () => {
      clear();
      [v[V.mission], v[V.clock]] = [-1, ""];
    };
    if (v[V.mission] < 0) {
      const m = p.list[v[V.next]];
      if (!m) {
        v[V.goal] = p.last;
        return;
      }
      const to = spot(m.start);
      v[V.goal] = `${p.offer}${m.title}`;
      // 기둥을 먼저 세우고 (만든 엔티티는 다음 틱에 생긴다) 그다음 틱부터 닿았는지 본다
      if (!ctx.rows(p.job).length) return void ctx.spawn(p.start, { pos: to });
      const near = who.find((w) => flat(w.at, to) < p.radius);
      if (!near) return;
      clear();
      [v[V.mission], v[V.left]] = [v[V.next], (m.time ?? 0) * rate];
      tell(m.title);
      enter(m, 0);
      ctx.emit(p.begin, near.id);
      return;
    }
    const m = p.list[v[V.mission]], s = m.steps[v[V.step]];
    if (m.time) {
      v[V.left] -= 1;
      const sec = Math.max(0, Math.ceil(v[V.left] / rate));
      v[V.clock] = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
      if (v[V.left] <= 0) {
        end();
        tell(p.timeout);
        ctx.emit(p.fail, me.id);
        return;
      }
    }
    let done = false;
    if (s.tail) {
      const mark = ctx.rows(p.job)[0], gone = !mark || who.every((w) => flat(w.at, { x: core(mark.t).x[mark.row], y: core(mark.t).y[mark.row] }) > p.far);
      v[V.lost] = gone ? v[V.lost] + 1 : 0;
      v[V.held] += gone ? 0 : 1;
      v[V.goal] = `${s.text} (${p.left} ${Math.max(0, Math.ceil((s.seconds ?? 0) - v[V.held] / rate))}초)`;
      if (!mark || v[V.lost] > p.lose * rate) {
        end();
        tell(p.lost);
        ctx.emit(p.fail, me.id);
        return;
      }
      done = v[V.held] >= (s.seconds ?? 0) * rate;
    } else if (!s.at) done = who.some((w) => w.car);
    else {
      const to = spot(s.at);
      done = who.some((w) => flat(w.at, to) < p.radius && (!s.car || w.car) && (!s.foot || !w.car) && (!s.stop || (w.car && w.speed < p.slow) || !s.car));
    }
    if (!done) return;
    clear();
    if (s.leave && s.at) ctx.spawn(s.leave, { pos: spot(s.at) });
    if (v[V.step] + 1 < m.steps.length) {
      enter(m, v[V.step] + 1);
      ctx.emit(p.step, me.id);
      return;
    }
    v[V.money] += m.reward;
    v[V.done] += 1;
    v[V.next] += 1;
    end();
    tell(`${p.won}${m.reward}${p.unit}`);
    ctx.emit(p.win, me.id);
  },
);

const join = system(
  { tag: tags(), near: tags(), spawn: arr(ref("prefab")), hint: ref("var"), text: str(), joined: emits() },
  "함께 하기: 2번부터의 플레이어가 tag 엔티티(제 것)가 없으면 그 플레이어의 hint 변수에 text 를 두고, 그 플레이어가 아무 액션이나 새로 누르면 near 엔티티(1번 것) 자리에 spawn 프리팹들을 세워 그 플레이어 것(pawn.player)으로 한다 (joined 이벤트)",
  (ctx, p) => {
    const mine = firstOf(ctx, p.tag), host = firstOf(ctx, p.near).get(1);
    for (const n of everyone(ctx).slice(1)) {
      if (mine.has(n)) continue;
      varsOf(ctx.game, p.hint, n)[p.hint] = p.text;
      if (!host || !ctx.player(n).pressed.size) continue;
      const at = { x: core(host.t).x[host.row], y: core(host.t).y[host.row] };
      for (const prefab of p.spawn) ctx.setField(ctx.spawn(prefab, { pos: at }), F.pawn.player, n);
      ctx.emit(p.joined, host.t.ids[host.row]);
    }
  },
  { playerVars: true },
);

const pan = system({ yaw: ref("numberVar"), rate: num() }, "yaw 변수(카메라가 보는 쪽)를 초당 rate 도씩 돌린다 (타이틀에서 도시를 천천히 둘러본다)", (ctx, p) => {
  ctx.game.vars[p.yaw] = wrapAngle(Number(ctx.game.vars[p.yaw]) + p.rate * ctx.dt);
});

const frameShape = { tag: tags(), rig: tags(), yaw: ref("numberVar"), dist: ref("numberVar"), pitch: ref("numberVar"), walkDist: num(), walkPitch: num(), driveDist: num(), drivePitch: num(), rate: num(), lift: num(), follow: num() };
const frame = system(
  frameShape,
  "카메라 (플레이어(pawn)마다 그 플레이어의 rig·변수로): 걷는 동안(tag 엔티티가 있으면) rig 엔티티를 그 엔티티 위 lift 에 두고, 앞으로(위 방향키) 걸을 때만 yaw 변수를 걷는 쪽으로 초당 follow 비율씩 돌린다 (옆·뒤로 걸으면 카메라는 그대로라 방향키가 늘 화면 기준이다. 차를 몰 때는 chase 가 맡는다). 거리·높이 변수는 걸을 때 walkDist·walkPitch, 차를 몰면 driveDist·drivePitch 로 초당 rate 비율씩 다가간다",
  (ctx, p) => {
    const walkers = firstOf(ctx, p.tag);
    for (const n of everyone(ctx)) look(ctx, p, n, walkers.get(n));
  },
  { playerVars: true },
);

/** n번 플레이어의 카메라 거리·높이·보는 쪽과 rig (frame 의 본문) */
function look(ctx: Ctx, p: Resolved<typeof frameShape>, n: number, me: { t: SystemTable; row: number } | undefined) {
  const d = varsOf(ctx.game, p.dist, n), h = varsOf(ctx.game, p.pitch, n), v = varsOf(ctx.game, p.yaw, n), k = Math.min(1, p.rate * ctx.dt);
  d[p.dist] = Number(d[p.dist]) + ((me ? p.walkDist : p.driveDist) - Number(d[p.dist])) * k;
  h[p.pitch] = Number(h[p.pitch]) + ((me ? p.walkPitch : p.drivePitch) - Number(h[p.pitch])) * k;
  if (!me) return;
  const c = core(me.t), z = numCol(me.t, F.height.z)?.[me.row] ?? 0;
  for (const { t, row } of ctx.rows(p.rig)) {
    if (playerOf(t, row) !== n) continue;
    [core(t).x[row], core(t).y[row]] = [c.x[me.row], c.y[me.row]];
    const hz = numCol(t, F.height.z);
    if (hz) hz[row] = z + p.lift;
  }
  if (!ctx.player(n).input.has("up") || (!c.vx[me.row] && !c.vy[me.row])) return;
  const yaw = Number(v[p.yaw]), diff = wrapAngle(angleOf(c.vx[me.row], c.vy[me.row]) - yaw);
  v[p.yaw] = wrapAngle(yaw + diff * Math.min(1, p.follow * ctx.dt));
}

export const systems: SystemRegistry = { walk, drive, ride, dodge, gauge, missions, join, pan, frame };
