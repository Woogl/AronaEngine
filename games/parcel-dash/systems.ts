// Parcel Dash 전용 시스템 (게임 규칙): 누른 쪽으로 차를 모는 조종, 뒤집힌 차 세우기, 세게 부딪힌 소리, 배달(다음 자리·화살표·시간·승패).
import { core, numCol, type SystemTable } from "../../engine/sim/ecs.ts";
import { angleOf } from "../../engine/sim/math.ts";
import { emits, num, ref, system, tags } from "../../engine/sim/params.ts";
import type { SystemRegistry } from "../../engine/sim/types.ts";
import { F, V, vars } from "./components.gen.ts";

/** 몸의 앞(+x)이 바닥 평면에서 향하는 쪽 (tilt 가 아직 없으면 +x) */
function heading(t: SystemTable, r: number): [number, number] {
  const w = numCol(t, F.tilt.w)?.[r];
  if (w === undefined) return [1, 0];
  const x = numCol(t, F.tilt.x)?.[r] ?? 0, y = numCol(t, F.tilt.y)?.[r] ?? 0, z = numCol(t, F.tilt.z)?.[r] ?? 0;
  const fx = 1 - 2 * (y * y + z * z), fy = 2 * (x * y + w * z), len = Math.sqrt(fx * fx + fy * fy);
  return len > 0 ? [fx / len, fy / len] : [1, 0];
}

const drive = system(
  { tag: tags(), brake: ref("action"), turn: num(), calm: num(), reverse: num(), slow: num(), coast: num(), jamSpeed: num(), jamTicks: num(), backTicks: num(), perKmh: num() },
  "tag 차를 누른 쪽(방향 액션·스틱)으로 몬다: 그쪽으로 앞바퀴를 꺾고 (어긋난 만큼 × turn, 속력이 calm 일 때 절반으로 줄여 꺾는다) 달린다. 누른 쪽이 뒤(앞과의 내적 < reverse)이고 속력이 slow 아래면 후진하며 돌린다. 앞으로 가려는데 jamTicks 틱 내내 속력이 jamSpeed 아래면 (벽에 코를 박았다) backTicks 틱 동안 뒤로 빼며 돌린다 (wedge 컴포넌트가 센다). 아무것도 안 누르면 coast 만큼, brake 액션이면 끝까지 브레이크. speed 변수에 속력(px/s ÷ perKmh, 화면의 km/h)을 쓴다",
  (ctx, p) => {
    for (const t of ctx.tables(p.tag)) {
      const gas = numCol(t, F.car.gas), steer = numCol(t, F.car.steer), brake = numCol(t, F.car.brake), speed = numCol(t, F.car.speed);
      const jam = numCol(t, F.wedge.ticks), back = numCol(t, F.wedge.back);
      if (!gas || !steer || !brake || !speed || !jam || !back) continue;
      for (let r = 0; r < t.ids.length; r++) {
        let dx = ctx.stick?.x ?? (ctx.input.has("right") ? 1 : 0) - (ctx.input.has("left") ? 1 : 0);
        let dy = ctx.stick?.y ?? (ctx.input.has("down") ? 1 : 0) - (ctx.input.has("up") ? 1 : 0);
        const len = Math.sqrt(dx * dx + dy * dy);
        vars(ctx.game)[V.speed] = Math.round(Math.abs(speed[r]) / p.perKmh);
        if (len === 0) {
          [gas[r], steer[r], brake[r], jam[r], back[r]] = [0, 0, ctx.input.has(p.brake) ? 1 : p.coast, 0, 0];
          continue;
        }
        (dx /= len), (dy /= len);
        const [fx, fy] = heading(t, r);
        const dot = fx * dx + fy * dy, cross = fx * dy - fy * dx; // cross > 0: 누른 쪽이 시계 방향
        const side = cross < 0 ? -1 : 1;
        if (ctx.input.has(p.brake)) [gas[r], brake[r], steer[r]] = [0, 1, 0];
        else if (back[r] > 0 || (dot < p.reverse && speed[r] < p.slow)) {
          [gas[r], brake[r], steer[r], jam[r]] = [-1, 0, -side, 0]; // 뒤로 가며 꺾으면 앞이 반대로 돈다
          back[r] = Math.max(0, back[r] - 1);
        } else {
          jam[r] = Math.abs(speed[r]) < p.jamSpeed ? jam[r] + 1 : 0;
          if (jam[r] >= p.jamTicks) [jam[r], back[r]] = [0, p.backTicks];
          const want = dot < 0 ? side : Math.max(-1, Math.min(1, cross * p.turn));
          [gas[r], brake[r], steer[r]] = [Math.min(1, len), 0, want / (1 + Math.abs(speed[r]) / p.calm)];
        }
      }
    }
  },
);

const upright = system(
  { tag: tags(), ticks: num(), lift: num(), event: emits() },
  "tag 차가 ticks 틱 내내 넘어져 있으면 (바퀴가 하나도 땅에 안 닿거나 옆으로 누웠다) 보던 쪽 그대로 lift 만큼 들어 바로 세우고 event(a=차)",
  (ctx, p) => {
    for (const t of ctx.tables(p.tag)) {
      const c = core(t), stuck = numCol(t, F.stuck.ticks), wheels = numCol(t, F.car.wheels), hz = numCol(t, F.height.z), vz = numCol(t, F.height.vz);
      const x = numCol(t, F.tilt.x), y = numCol(t, F.tilt.y), z = numCol(t, F.tilt.z), w = numCol(t, F.tilt.w);
      if (!stuck || !wheels || !hz || !vz || !x || !y || !z || !w) continue;
      for (let r = 0; r < t.ids.length; r++) {
        const up = 1 - 2 * (x[r] * x[r] + y[r] * y[r]); // 몸의 위(+z)가 하늘을 보는 정도
        stuck[r] = wheels[r] === 0 || up < 0.5 ? stuck[r] + 1 : 0;
        if (stuck[r] < p.ticks) continue;
        const len = Math.sqrt(z[r] * z[r] + w[r] * w[r]);
        [x[r], y[r], z[r], w[r]] = len > 0 ? [0, 0, z[r] / len, w[r] / len] : [0, 0, 0, 1];
        [c.vx[r], c.vy[r], vz[r], stuck[r]] = [0, 0, 0, 0];
        hz[r] += p.lift;
        ctx.emit(p.event, t.ids[r]);
      }
    }
  },
);

const crash = system({ on: ref("event"), tag: ref("component"), speed: num(), event: emits() }, "on 이벤트(두 몸이 닿았다)에 tag 엔티티가 끼어 있고 그 속력이 speed 를 넘으면 event(a=tag 엔티티)를 틱마다 한 번", (ctx, p) => {
  for (const { a, b } of ctx.events(p.on)) {
    for (const id of [a, b]) {
      const e = ctx.get(id);
      if (!e || !Object.hasOwn(e.components, p.tag) || e.vel.x * e.vel.x + e.vel.y * e.vel.y < p.speed * p.speed) continue;
      ctx.emit(p.event, id);
      return;
    }
  }
});

const stroll = system(
  { tag: tags(), spots: ref("component"), yieldTo: ref("component"), speed: num(), rest: num(), reach: num(), yield: num() },
  "tag 행인이 spots 자리 사이를 걸어 다닌다: 자리에 닿으면 rest 틱 쉬고 (walker.rest), 걸어서 닿는 다른 자리를 무작위로 골라 (길의 끝이 그 자리에서 reach 안. walker.to 는 고른 자리의 차례, walker.at 은 방금 있던 자리) 길 찾기(ctx.path)의 첫 점 쪽으로 speed 로 걷는다. yieldTo 엔티티(차)가 yield 안에 있으면 멈춰 선다. walker.state 는 walk·idle (몸을 돌리는 것은 faceVelocity)",
  (ctx, p) => {
    const spots = ctx.rows(p.spots).map(({ t, row }) => ({ x: core(t).x[row], y: core(t).y[row] }));
    const cars = ctx.rows(p.yieldTo).map(({ t, row }) => ({ x: core(t).x[row], y: core(t).y[row] }));
    for (const t of ctx.tables(p.tag)) {
      const c = core(t), to = numCol(t, F.walker.to), at = numCol(t, F.walker.at), rest = numCol(t, F.walker.rest);
      if (!to || !at || !rest || spots.length < 2) continue;
      for (let r = 0; r < t.ids.length; r++) {
        const me = { x: c.x[r], y: c.y[r] };
        let next: { x: number; y: number } | undefined; // 이번 틱에 향할 점 (없으면 선다)
        if (rest[r] > 0) rest[r] -= 1;
        else if (!spots[to[r]]) {
          // 다음 자리 고르기: 하나를 뽑아 걸어서 닿으면 정한다 (안 닿으면 다음 틱에 다시 뽑는다)
          const pick = ctx.rng.int(0, spots.length - 1), path = ctx.path(me, spots[pick]), end = path[path.length - 1];
          if (pick !== at[r] && end && Math.abs(end.x - spots[pick].x) + Math.abs(end.y - spots[pick].y) < p.reach) to[r] = pick;
        } else {
          const path = ctx.path(me, spots[to[r]]), stride = p.speed * ctx.dt;
          next = path[0];
          // 다 왔다 (남은 길이 한 걸음보다 짧다): 쉬고 나서 다음 자리를 고른다
          if (!next || (path.length === 1 && (next.x - me.x) * (next.x - me.x) + (next.y - me.y) * (next.y - me.y) < stride * stride)) [next, at[r], to[r], rest[r]] = [undefined, to[r], -1, p.rest];
        }
        if (cars.some((car) => (car.x - me.x) * (car.x - me.x) + (car.y - me.y) * (car.y - me.y) < p.yield * p.yield)) next = undefined;
        const dx = (next?.x ?? me.x) - me.x, dy = (next?.y ?? me.y) - me.y, len = Math.sqrt(dx * dx + dy * dy);
        [c.vx[r], c.vy[r]] = next && len > 0 ? [(dx / len) * p.speed, (dy / len) * p.speed] : [0, 0];
        ctx.setField(t.ids[r], "walker.state", next && len > 0 ? "walk" : "idle");
      }
    }
  },
);

const deliver = system(
  { tag: ref("component"), stops: ref("component"), arrow: ref("component"), radius: num(), slow: num(), bonus: num(), parcel: ref("prefab"), toss: num(), shown: num(), lift: num(), event: emits() },
  "배달: stops 엔티티를 만든 차례대로 돈다. 지금 자리(done 번째)만 shown 투명도로 보이고, arrow 엔티티가 tag 차 위 lift 높이에서 그쪽을 가리킨다. 차가 자리의 radius 안에 속력 slow 아래로 들어오면 done+1, 시간 bonus 초 (안내 글 notice 는 지운다), parcel 을 자리에서 toss 만큼 더 간 곳에 떨어뜨리고 event(a=차, b=자리). 모두 돌면 승리, 남은 시간(ticksLeft, 화면에는 seconds)이 다 되면 패배",
  (ctx, p) => {
    const v = vars(ctx.game), rate = ctx.def.tickRate;
    const van = ctx.rows(p.tag)[0], stops = ctx.rows(p.stops);
    stops.forEach(({ t, row }, i) => {
      const alpha = numCol(t, F.look.alpha);
      if (alpha) alpha[row] = i === v[V.done] ? p.shown : 0;
    });
    const goal = stops[v[V.done]];
    if (van && goal) {
      const c = core(van.t), g = core(goal.t), dx = g.x[goal.row] - c.x[van.row], dy = g.y[goal.row] - c.y[van.row];
      for (const { t, row } of ctx.rows(p.arrow)) {
        const a = core(t), z = numCol(t, F.height.z), angle = numCol(t, F.look.angle);
        [a.x[row], a.y[row]] = [c.x[van.row], c.y[van.row]];
        if (z) z[row] = (numCol(van.t, F.height.z)?.[van.row] ?? 0) + p.lift;
        if (angle) angle[row] = angleOf(dx, dy);
      }
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist < p.radius && Math.abs(numCol(van.t, F.car.speed)?.[van.row] ?? 0) < p.slow) {
        v[V.done] += 1;
        v[V.ticksLeft] += p.bonus * rate;
        v[V.notice] = "";
        // 소포는 자리 너머(차 반대쪽)에 떨어뜨린다: 차에서 자리 쪽으로 toss 만큼 더 간 곳
        const k = dist > 0 ? p.toss / dist : 0;
        ctx.spawn(p.parcel, { pos: { x: g.x[goal.row] + dx * k, y: g.y[goal.row] + dy * k } });
        ctx.emit(p.event, van.t.ids[van.row], goal.t.ids[goal.row]);
      }
    }
    v[V.ticksLeft] = Math.min(v[V.ticksLeft], v[V.secondsMax] * rate) - 1;
    v[V.seconds] = Math.max(0, Math.ceil(v[V.ticksLeft] / rate));
    if (v[V.done] >= v[V.total]) ctx.game.status = "won";
    else if (v[V.ticksLeft] <= 0) ctx.game.status = "lost";
  },
);

export const systems: SystemRegistry = { drive, upright, crash, deliver, stroll };
