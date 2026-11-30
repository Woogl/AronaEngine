// Soft Landing 전용 시스템 (게임 규칙). 빌트인·기능 모듈은 game.json systems 의 use 로만 켠다 (조립이 systems.gen.ts 에서 합친다).
import { core, fieldCol, numCol, type SystemTable } from "../../engine/sim/ecs.ts";
import { angleOf, cosSin } from "../../engine/sim/math.ts";
import { emits, num, ref, system } from "../../engine/sim/params.ts";
import type { Ctx, SystemRegistry, Vec } from "../../engine/sim/types.ts";
import { C, F, V, vars } from "./components.gen.ts";

const PLAYING = 0, LANDED = 1, FELL = 2; // vars.phase

/** 점 (px, py) 가 엔티티의 몸(돌아간 네모·원) 안인가 */
function inside(t: SystemTable, r: number, px: number, py: number): boolean {
  const c = core(t), dx = px - c.x[r], dy = py - c.y[r];
  if (c.shape[r] === "circle") return dx * dx + dy * dy <= (c.w[r] * c.w[r]) / 4;
  const [cos, sin] = cosSin(numCol(t, F.body.angle)?.[r] ?? 0);
  // 몸의 좌표로 되돌린다 (각도만큼 거꾸로 돌린다)
  const lx = dx * cos + dy * sin, ly = dy * cos - dx * sin;
  return Math.abs(lx) <= c.w[r] / 2 && Math.abs(ly) <= c.h[r] / 2;
}

/** 조각을 부수고 파편을 흩뿌린다 */
function smash(ctx: Ctx, t: SystemTable, r: number, count: number, scatter: number) {
  const c = core(t), prefab = String(fieldCol(t, F.block.debris)?.[r]);
  for (let i = 0; i < count; i++) {
    ctx.spawn(prefab, {
      pos: { x: c.x[r] + ctx.rng.range(-c.w[r] / 3, c.w[r] / 3), y: c.y[r] + ctx.rng.range(-c.h[r] / 3, c.h[r] / 3) },
      vel: { x: ctx.rng.range(-scatter, scatter), y: ctx.rng.range(-scatter * 2, -scatter / 2) },
    });
  }
  ctx.destroy(t.ids[r]);
}

/** 점 (px, py) 에서 선분 a-b 까지 거리의 제곱 */
function segDist2(px: number, py: number, a: Vec, b: Vec): number {
  const dx = b.x - a.x, dy = b.y - a.y, len2 = dx * dx + dy * dy;
  const k = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - a.x) * dx + (py - a.y) * dy) / len2));
  const ex = a.x + dx * k - px, ey = a.y + dy * k - py;
  return ex * ex + ey * ey;
}

const slice = system(
  {
    swipe: num(),
    step: num(),
    gap: num(),
    trail: ref("prefab"),
    radius: num(),
    power: num(),
    debris: num(),
    scatter: num(),
    reach: num(),
    knit: num(),
    strand: ref("prefab"),
    popEvent: emits(),
    boomEvent: emits(),
    shatterEvent: emits(),
    snipEvent: emits(),
  },
  "tap 을 누른 채 끌면 칼날(조준 고리 cursor)이 포인터를 따라가고, 한 틱에 swipe px 이상 움직이면 그 틱에 지나간 선이 벤다 (선을 따라 step px 마다 나무·폭약 몸 안인지 본다. 그냥 누르기만 하면 베지 않는다). 지나간 자리에 gap px 마다 trail 잔상을 남긴다. 키보드·패드는 select 로 고리 자리 한 점을 벤다. 선에 걸린 조각: 나무(soft)는 갈라져 사라지고(popEvent), 줄 고리(link)는 선이 reach px 안을 지나면 끊겨 그 줄(고리와 이음 pin 이 knit px 안으로 번갈아 이어진 것)이 통째로 strand 조각이 되어 떨어지고(snipEvent), 폭약(tnt)은 터져(boomEvent) radius 안의 몸을 가까울수록 세게(가장 가까이서 power px/s) 밀어내고 유리(brittle)를 깬다(shatterEvent). 선이 먼저 닿은 것부터, 벤 것 하나마다 cuts+1. 판이 끝났으면(phase) 베지 못한다. 고리는 끄는 동안과 키보드·패드로 조준할 때만 보인다",
  (ctx, p) => {
    const v = vars(ctx.game);
    const ring = ctx.rows(C.cursor)[0];
    if (!ring) return;
    const rc = core(ring.t), r = ring.row, id = ring.t.ids[r];
    const from = { x: rc.x[r], y: rc.y[r] };
    let path: [Vec, Vec] | undefined;
    if (ctx.pointer && ctx.input.has("tap")) {
      // 끄는 동안 고리가 포인터를 따라간다. 누른 첫 틱은 고리를 옮기기만 한다 (멀리 있던 고리에서 선이 그어지지 않게)
      const to = { x: ctx.pointer.x, y: ctx.pointer.y }, dx = to.x - from.x, dy = to.y - from.y;
      if (!ctx.pressed.has("tap") && dx * dx + dy * dy >= p.swipe * p.swipe) path = [from, to];
      rc.x[r] = to.x;
      rc.y[r] = to.y;
      ctx.setField(id, F.look.alpha, 1);
    } else if (ctx.released.has("tap")) ctx.setField(id, F.look.alpha, 0);
    else if (["left", "right", "up", "down", "select"].some((a) => ctx.input.has(a))) ctx.setField(id, F.look.alpha, 1);
    if (ctx.pressed.has("select")) path = [from, from];
    if (!path) return;
    const [a, b] = path, len = Math.sqrt((b.x - a.x) * (b.x - a.x) + (b.y - a.y) * (b.y - a.y));
    // 잔상: 선을 따라 gap px 마다 칼날 자국 (선 방향으로 눕힌다)
    if (len > 0) {
      const angle = angleOf(b.x - a.x, b.y - a.y);
      for (let d = 0; d < len; d += p.gap) {
        const k = d / len, mark = ctx.spawn(p.trail, { pos: { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k } });
        ctx.setField(mark, F.look.angle, angle);
      }
    }
    if (v[V.phase] !== PLAYING) return;
    // 선에 걸린 것을 모아 선이 먼저 닿은 것부터 벤다 (k: 선 위 자리 0~1)
    const steps = Math.max(1, Math.ceil(len / p.step));
    const hits: { k: number; d: number; t: SystemTable; row: number }[] = []; // d: 고리면 선까지 거리², 나무·폭약이면 -1
    for (const { t, row } of ctx.rows(C.block)) {
      if (!t.components.includes(C.soft) && !t.components.includes(C.tnt)) continue;
      for (let i = 0; i <= steps; i++) {
        const k = i / steps;
        if (inside(t, row, a.x + (b.x - a.x) * k, a.y + (b.y - a.y) * k)) {
          hits.push({ k, d: -1, t, row });
          break;
        }
      }
    }
    for (const { t, row } of ctx.rows(C.link)) {
      const x = core(t).x[row], y = core(t).y[row];
      const d = segDist2(x, y, a, b);
      if (d > p.reach * p.reach) continue;
      hits.push({ k: len === 0 ? 0 : ((x - a.x) * (b.x - a.x) + (y - a.y) * (b.y - a.y)) / (len * len), d, t, row });
    }
    // 선은 먼저 닿은 것부터 모두, 키보드·패드의 한 점은 하나만 (나무·폭약이 있으면 그것, 없으면 가장 가까운 고리)
    hits.sort((m, n) => (len === 0 ? m.d - n.d : m.k - n.k) || m.t.ids[m.row] - n.t.ids[n.row]);
    for (const { t, row } of len === 0 ? hits.slice(0, 1) : hits) {
      const hitId = t.ids[row];
      if (!ctx.alive(hitId)) continue; // 같은 줄의 다른 고리나 폭발로 이미 사라졌다
      v[V.cuts] += 1;
      if (t.components.includes(C.link)) snip(ctx, p, t, row);
      else if (t.components.includes(C.soft)) {
        ctx.emit(p.popEvent, hitId);
        smash(ctx, t, row, p.debris, p.scatter);
      } else blast(ctx, p, t, row);
    }
  },
);

type SliceParams = { radius: number; power: number; debris: number; scatter: number; knit: number; strand: string; snipEvent: string; boomEvent: string; shatterEvent: string };

/** 줄 하나가 통째로 풀린다: 끊은 고리에서 고리 → 이음(pin) → 고리로 knit px 안을 따라가며 그 줄의 고리를 모두 지운다 (이음은 고리가 사라지면 저절로 없어진다) */
function snip(ctx: Ctx, p: SliceParams, t: SystemTable, row: number) {
  ctx.emit(p.snipEvent, t.ids[row]);
  const nodes = [...ctx.rows(C.link), ...ctx.rows(C.pin)], rope = [{ t, row }];
  const same = (a: { t: SystemTable; row: number }, b: { t: SystemTable; row: number }) => a.t === b.t && a.row === b.row;
  for (let i = 0; i < rope.length; i++) {
    const x = core(rope[i].t).x[rope[i].row], y = core(rope[i].t).y[rope[i].row];
    for (const o of nodes) {
      const dx = core(o.t).x[o.row] - x, dy = core(o.t).y[o.row] - y;
      if (dx * dx + dy * dy <= p.knit * p.knit && !rope.some((n) => same(n, o))) rope.push(o);
    }
  }
  for (const o of rope) {
    if (!o.t.components.includes(C.link) || !ctx.alive(o.t.ids[o.row])) continue;
    ctx.spawn(p.strand, { pos: { x: core(o.t).x[o.row], y: core(o.t).y[o.row] }, vel: { x: ctx.rng.range(-p.scatter, p.scatter), y: 0 } });
    ctx.destroy(o.t.ids[o.row]);
  }
}

/** 폭약이 터진다: radius 안의 몸을 밀어내고 유리를 깬다 */
function blast(ctx: Ctx, p: SliceParams, t: SystemTable, row: number) {
  const c = core(t);
  ctx.emit(p.boomEvent, t.ids[row]);
  for (const o of ctx.rows(C.impact)) {
    if (o.t.ids[o.row] === t.ids[row] || !ctx.alive(o.t.ids[o.row])) continue;
    const oc = core(o.t), dx = oc.x[o.row] - c.x[row], dy = oc.y[o.row] - c.y[row], d = Math.sqrt(dx * dx + dy * dy);
    if (d >= p.radius || d === 0) continue;
    if (o.t.components.includes(C.brittle)) {
      ctx.emit(p.shatterEvent, o.t.ids[o.row]);
      smash(ctx, o.t, o.row, p.debris, p.scatter);
      continue;
    }
    const push = (p.power * (1 - d / p.radius)) / d;
    oc.vx[o.row] += dx * push;
    oc.vy[o.row] += dy * push;
  }
  smash(ctx, t, row, p.debris, p.scatter);
}

const recall = system({}, "물리 한 걸음 전의 속도를 impact 에 적어 둔다 (부딪힌 세기를 wear 가 잰다). rigid 앞에 둔다", (ctx) => {
  for (const t of ctx.tables(C.impact)) {
    const c = core(t), vx = numCol(t, F.impact.vx), vy = numCol(t, F.impact.vy);
    if (vx && vy) for (let r = 0; r < t.ids.length; r++) (vx[r] = c.vx[r]), (vy[r] = c.vy[r]);
  }
});

const wear = system(
  { on: ref("event"), chip: num(), shatter: num(), debris: num(), scatter: num(), flashTicks: num(), thudEvent: emits(), shatterEvent: emits() },
  "on 이벤트(두 몸이 닿기 시작)마다 부딪히기 직전 두 몸의 속도 차를 잰다: chip px/s 이상이면 thudEvent 와 함께 조각(block)이 flashTicks 동안 번쩍이며 한 단계 닳고 (흠집 → 금, 그림만), 유리(brittle)는 shatter 이상이면 깨진다(shatterEvent)",
  (ctx, p) => {
    const before = (id: number) => {
      const l = ctx.locate(id);
      return l ? { x: numCol(l.t, F.impact.vx)?.[l.row] ?? 0, y: numCol(l.t, F.impact.vy)?.[l.row] ?? 0 } : { x: 0, y: 0 };
    };
    for (const ev of ctx.events(p.on)) {
      const va = before(ev.a), vb = before(ev.b), dx = va.x - vb.x, dy = va.y - vb.y;
      const speed = Math.sqrt(dx * dx + dy * dy);
      if (speed < p.chip) continue;
      ctx.emit(p.thudEvent, ev.a, ev.b);
      for (const id of [ev.a, ev.b]) {
        const l = ctx.locate(id);
        if (!l || !ctx.alive(id) || !l.t.components.includes(C.block)) continue;
        if (l.t.components.includes(C.brittle) && speed >= p.shatter) {
          ctx.emit(p.shatterEvent, id);
          smash(ctx, l.t, l.row, p.debris, p.scatter);
          continue;
        }
        const flash = numCol(l.t, F.flash.ticks);
        if (flash) flash[l.row] = p.flashTicks;
        const level = numCol(l.t, F.block.wear);
        if (!level || level[l.row] >= 2) continue;
        level[l.row] += 1;
        core(l.t).sprite[l.row] = String(fieldCol(l.t, level[l.row] === 1 ? F.block.worn : F.block.cracked)?.[l.row]);
      }
    }
  },
);

const judge = system(
  { restTicks: num(), restSpeed: num(), reach: num(), waitTicks: num(), best: num(), landEvent: emits(), fallEvent: emits() },
  "외계인(alien)이 모두 발판(pad) 윗면에 reach px 안으로 닿아 restSpeed px/s 보다 느리게 restTicks 동안 있으면 착륙(landEvent, 별 = best − 목표(par)보다 더 누른 횟수, 적어도 1). 하나라도 땅(ground)에 닿거나 월드 밖으로 나가면 실패(fallEvent). waitTicks 뒤 착륙이면 next 씬으로, 실패나 retry(착륙 전) 면 이 씬을 다시",
  (ctx, p) => {
    const v = vars(ctx.game);
    if (ctx.pressed.has("retry") && v[V.phase] !== LANDED) return ctx.goto(ctx.game.scene); // 착륙한 판은 다시 하지 않는다 (별을 두 번 세지 않게)
    if (v[V.phase] !== PLAYING) {
      v[V.timer] -= 1;
      if (v[V.timer] <= 0) ctx.goto(v[V.phase] === LANDED ? v[V.next] : ctx.game.scene);
      return;
    }
    const tops = ctx.rows(C.pad).map(({ t, row }) => ({ x: core(t).x[row], y: core(t).y[row] - core(t).h[row] / 2, half: core(t).w[row] / 2 }));
    const floor = Math.min(...ctx.rows(C.ground).map(({ t, row }) => core(t).y[row] - core(t).h[row] / 2));
    const aliens = ctx.rows(C.alien);
    let landed = aliens.length > 0, fell = 0;
    for (const { t, row } of aliens) {
      const c = core(t), foot = c.y[row] + c.h[row] / 2;
      const on = tops.some((pad) => Math.abs(c.x[row] - pad.x) <= pad.half && Math.abs(foot - pad.y) <= p.reach);
      const slow = Math.abs(c.vx[row]) < p.restSpeed && Math.abs(c.vy[row]) < p.restSpeed;
      if (!on || !slow) landed = false;
      if (!on && (foot >= floor - p.reach || c.x[row] < 0 || c.x[row] > ctx.def.world.width)) fell = t.ids[row];
    }
    v[V.calm] = landed ? v[V.calm] + 1 : 0;
    if (fell) {
      v[V.phase] = FELL;
      v[V.notice] = "앗! 다시";
      ctx.emit(p.fallEvent, fell);
    } else if (v[V.calm] >= p.restTicks) {
      v[V.phase] = LANDED;
      v[V.stars] = Math.max(1, p.best - Math.max(0, v[V.cuts] - v[V.par]));
      v[V.total] += v[V.stars];
      v[V.notice] = "착륙 성공!";
      ctx.emit(p.landEvent, aliens[0].t.ids[aliens[0].row]);
    } else return;
    v[V.timer] = p.waitTicks;
  },
);

export const systems: SystemRegistry = { slice, recall, wear, judge };
