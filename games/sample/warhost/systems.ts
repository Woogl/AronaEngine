// Warhost 전용 시스템 (게임 규칙): 부대 소집·적의 물결, 부대 고르기와 명령, 병사 한 명 한 명의 싸움, 날아가는 화살·불덩이, 전사자, 승패.
import { arr, emits, num, obj, opt, ref, str, system } from "../../../engine/sim/params.ts";
import { core, fieldCol, numCol, type SystemTable } from "../../../engine/sim/ecs.ts";
import { clamp, len } from "../../../engine/sim/math.ts";
import { forEachNear, nearGrid, type NearGrid } from "../../../engine/sim/spatial.ts";
import type { Ctx, SystemRegistry } from "../../../engine/sim/types.ts";
import { C, F, V, vars } from "./components.gen.ts";

const strCol = (t: SystemTable, path: string) => fieldCol(t, path) as { [row: number]: string } | undefined;

/** 그림의 방향 이름 (dir 0~4: 남·남동·동·북동·북). 서쪽은 facing -1 로 뒤집는다 */
const DIRS = ["s", "se", "e", "ne", "n"];
/** 죽는 그림은 세 방향뿐 */
const DIE_DIRS = ["s", "s", "e", "n", "n"];

/** 가는 쪽 (dx, dy) 을 그림 방향과 좌우 뒤집기로. 0.4142 = tan 22.5° */
function facingOf(dx: number, dy: number): [number, number] {
  const ax = Math.abs(dx), ay = Math.abs(dy), flip = dx < 0 ? -1 : 1;
  if (ax * 0.4142 > ay) return [2, flip];
  if (ay * 0.4142 > ax) return [dy > 0 ? 0 : 4, 1];
  return [dy > 0 ? 1 : 3, flip];
}

/** 대열: count 명을 (x, y) 가운데 gap 간격의 네모 (가로가 세로의 wide 배쯤) 로 세울 때 i 번째 자리 */
function slot(i: number, count: number, x: number, y: number, gap: number, wide: number): { x: number; y: number } {
  const rows = Math.max(1, Math.round(Math.sqrt(count / wide))), cols = Math.ceil(count / rows);
  return { x: x + (Math.floor(i / rows) - (cols - 1) / 2) * gap, y: y + ((i % rows) - (rows - 1) / 2) * gap };
}

/** 부대 하나를 만든다: 깃발(부대 엔티티) + 병사 count 명 */
function raise(ctx: Ctx, banner: string, prefab: string, count: number, x: number, y: number, side: number, gap: number, wide: number) {
  const v = vars(ctx.game), n = (v[V.squads] += 1);
  const flag = ctx.spawn(banner, { pos: { x, y } });
  ctx.setField(flag, F.squad.n, n);
  ctx.setField(flag, F.squad.side, side);
  ctx.setField(flag, F.squad.tx, x);
  ctx.setField(flag, F.squad.ty, y);
  if (side === 1) ctx.setField(flag, F.label.text, String(n));
  for (let i = 0; i < count; i++) {
    const id = ctx.spawn(prefab, { pos: slot(i, count, x, y, gap, wide), facing: side === 1 ? 1 : -1 });
    ctx.setField(id, F.unit.squad, n);
  }
}

const troop = obj({ prefab: ref("prefab"), count: num(), x: num(), y: num() });

const muster = system(
  { host: arr(troop), waves: arr(obj({ at: num("초"), prefab: ref("prefab"), count: num(), x: num(), y: num() })), banner: ref("prefab"), foeBanner: ref("prefab"), gap: opt(num(), 19), wide: opt(num(), 1.6), waveEvent: emits() },
  "씬 첫 틱에 아군 부대 host 를 세우고, waves 의 때(at 초)마다 적 부대를 그 자리에 세운다 (waveEvent). 남은 물결 수와 다음 물결까지 초를 변수에 적는다",
  (ctx, p) => {
    const v = vars(ctx.game), tick = ctx.game.sceneTick, rate = ctx.def.tickRate;
    if (tick === 0) {
      v[V.squads] = 0;
      for (const h of p.host) raise(ctx, p.banner, h.prefab, h.count, h.x, h.y, 1, p.gap, p.wide);
    }
    let left = 0, next = -1;
    for (const w of p.waves) {
      const at = Math.round(w.at * rate);
      if (at === tick) {
        raise(ctx, p.foeBanner, w.prefab, w.count, w.x, w.y, 2, p.gap, p.wide);
        ctx.emit(p.waveEvent);
      } else if (at > tick) {
        left++;
        if (next < 0 || at < next) next = at;
      }
    }
    v[V.wavesLeft] = left;
    v[V.waveIn] = next < 0 ? 0 : Math.ceil((next - tick) / rate);
  },
);

/** 부대 깃발들 (n 순) */
function banners(ctx: Ctx) {
  return ctx.rows(C.squad).map(({ t, row }) => ({ t, row, id: t.ids[row], n: numCol(t, F.squad.n)?.[row] ?? 0, side: numCol(t, F.squad.side)?.[row] ?? 0 }));
}

const command = system(
  {
    tap: ref("action"), order: ref("action"), all: ref("action"), picks: arr(ref("action")), charge: ref("action"), volley: ref("action"),
    box: ref("prefab"), mark: ref("prefab"), near: opt(num(), 26), spread: opt(num(), 84), drag: opt(num(), 12), lift: opt(num(), 10), flight: opt(num(), 6),
    chargeTicks: num(), chargeWait: num(), volleyWait: num(), volleyRadius: num(), volleyRange: num(), volleyShot: ref("prefab"), volleySplash: opt(num(), 14), volleyPace: opt(num("px/틱"), 4), archer: ref("component"),
    pickEvent: emits(), orderEvent: emits(), chargeEvent: emits(), volleyEvent: emits(), denyEvent: emits(),
  },
  "부대 고르기와 명령: tap 으로 병사를 누르면 그 부대를, 끌면 상자 안 부대들을 고르고 (all = 모두, picks = 번호 키), 고른 채 빈 땅을 tap 하거나 order 를 누르면 그리로 보낸다. charge 는 고른 부대의 돌격, volley 는 volleyRange 안의 archer 들이 포인터 자리에 화살비",
  (ctx, p) => {
    const v = vars(ctx.game), pt = ctx.pointer, flags = banners(ctx).filter((b) => b.side === 1);
    const picked = (b: (typeof flags)[number]) => fieldCol(b.t, F.squad.picked)?.[b.row] === true;
    const pick = (b: (typeof flags)[number], on: boolean) => {
      const col = fieldCol(b.t, F.squad.picked);
      if (col) col[b.row] = on;
    };
    [v[V.chargeMax], v[V.volleyMax]] = [p.chargeWait, p.volleyWait]; // HUD 막대의 끝값
    if (v[V.chargeCd] > 0) v[V.chargeCd] -= 1;
    if (v[V.volleyCd] > 0) v[V.volleyCd] -= 1;
    if (ctx.pressed.has(p.all)) {
      flags.forEach((b) => pick(b, true));
      ctx.emit(p.pickEvent);
    }
    p.picks.forEach((a, i) => {
      if (!ctx.pressed.has(a) || !flags[i]) return;
      flags.forEach((b) => pick(b, b === flags[i]));
      ctx.emit(p.pickEvent, flags[i].id);
    });
    const send = (x: number, y: number) => {
      const going = flags.filter(picked);
      if (!going.length) return;
      // 여러 부대는 한 줄로 나란히 (가는 쪽에 가로로)
      const cx = going.reduce((s, b) => s + core(b.t).x[b.row], 0) / going.length, cy = going.reduce((s, b) => s + core(b.t).y[b.row], 0) / going.length;
      const d = len(x - cx, y - cy), ox = d > 0 ? -(y - cy) / d : 0, oy = d > 0 ? (x - cx) / d : 1;
      going.forEach((b, i) => {
        const k = (i - (going.length - 1) / 2) * p.spread;
        const tx = numCol(b.t, F.squad.tx), ty = numCol(b.t, F.squad.ty);
        if (tx && ty) [tx[b.row], ty[b.row]] = [clamp(x + ox * k, 0, ctx.def.world.width), clamp(y + oy * k, 0, ctx.def.world.height)];
      });
      ctx.emit(p.orderEvent, ctx.spawn(p.mark, { pos: { x, y } }));
    };
    // 끌어서 고르기: 누른 자리를 기억해 두고, 뗄 때 상자가 충분히 크면 상자 안에 병사가 있는 부대를 고른다
    if (pt && ctx.pressed.has(p.tap)) [v[V.dragging], v[V.dragX], v[V.dragY]] = [true, pt.x, pt.y];
    const boxes = ctx.rows(C.dragbox);
    const wide = pt && v[V.dragging] && (Math.abs(pt.x - v[V.dragX]) > p.drag || Math.abs(pt.y - v[V.dragY]) > p.drag);
    if (wide && ctx.input.has(p.tap) && !boxes.length) ctx.spawn(p.box, { pos: { x: pt.x, y: pt.y } });
    for (const { t, row } of boxes) {
      const c = core(t);
      if (!wide || !pt || !ctx.input.has(p.tap)) ctx.destroy(t.ids[row]);
      else [c.x[row], c.y[row], c.w[row], c.h[row]] = [(pt.x + v[V.dragX]) / 2, (pt.y + v[V.dragY]) / 2, Math.abs(pt.x - v[V.dragX]), Math.abs(pt.y - v[V.dragY])];
    }
    if (pt && v[V.dragging] && ctx.released.has(p.tap)) {
      v[V.dragging] = false;
      const x0 = Math.min(pt.x, v[V.dragX]), x1 = Math.max(pt.x, v[V.dragX]), y0 = Math.min(pt.y, v[V.dragY]), y1 = Math.max(pt.y, v[V.dragY]);
      const hit = new Set<number>();
      let best = p.near * p.near, bestSquad = 0;
      for (const t of ctx.tables(C.unit, C.host)) {
        const c = core(t), sq = numCol(t, F.unit.squad);
        for (let r = 0; r < t.ids.length; r++) {
          if (wide && c.x[r] >= x0 && c.x[r] <= x1 && c.y[r] >= y0 && c.y[r] <= y1) hit.add(sq?.[r] ?? 0);
          const dx = c.x[r] - pt.x, dy = c.y[r] - 8 - pt.y, d2 = dx * dx + dy * dy; // 몸 가운데쯤을 누른 것으로
          if (d2 < best) [best, bestSquad] = [d2, sq?.[r] ?? 0];
        }
      }
      if (!wide && bestSquad) hit.add(bestSquad);
      if (hit.size) {
        flags.forEach((b) => pick(b, hit.has(b.n)));
        ctx.emit(p.pickEvent);
      } else if (!wide) send(pt.x, pt.y);
    }
    if (!ctx.input.has(p.tap)) v[V.dragging] = false;
    if (pt && ctx.pressed.has(p.order)) send(pt.x, pt.y);
    if (ctx.pressed.has(p.charge)) {
      const going = flags.filter(picked);
      if (v[V.chargeCd] > 0 || !going.length) ctx.emit(p.denyEvent);
      else {
        v[V.chargeCd] = p.chargeWait;
        for (const b of going) {
          const boost = numCol(b.t, F.squad.boost);
          if (boost) boost[b.row] = p.chargeTicks;
          ctx.emit(p.chargeEvent, b.id);
        }
      }
    }
    if (pt && ctx.pressed.has(p.volley)) {
      const archers = ctx.rows(C.unit, C.host, p.archer).filter(({ t, row }) => len(core(t).x[row] - pt.x, core(t).y[row] - pt.y) <= p.volleyRange);
      if (v[V.volleyCd] > 0 || !archers.length) ctx.emit(p.denyEvent);
      else {
        v[V.volleyCd] = p.volleyWait;
        for (const { t, row } of archers) {
          const c = core(t), dmg = numCol(t, F.unit.dmg)?.[row] ?? 0;
          // 원 안 고르게: 네모에서 뽑아 원 밖이면 가운데 쪽으로 당긴다
          let ox = ctx.rng.range(-1, 1), oy = ctx.rng.range(-1, 1);
          const far = len(ox, oy);
          if (far > 1) [ox, oy] = [ox / far / far, oy / far / far];
          fire(ctx, p.volleyShot, c.x[row], c.y[row], pt.x + ox * p.volleyRadius, pt.y + oy * p.volleyRadius, 0, dmg, 1, p.volleySplash, p.volleyPace, p.lift, p.flight);
        }
        ctx.emit(p.volleyEvent, ctx.spawn(p.mark, { pos: { x: pt.x, y: pt.y } }));
      }
    }
  },
  { pointer: true },
);

/** 발사체를 (x, y) 의 lift 위에서 (tx, ty) 로 쏜다: px/틱 속도 pace 로 날아가 (적어도 least 틱) 닿는 틱에 피해 */
function fire(ctx: Ctx, prefab: string, x: number, y: number, tx: number, ty: number, target: number, dmg: number, side: number, splash: number, pace: number, lift: number, least: number) {
  const d = len(tx - x, ty - y), ticks = Math.max(least, Math.round(d / pace)), per = ctx.def.tickRate / ticks;
  const id = ctx.spawn(prefab, { pos: { x, y: y - lift }, vel: { x: (tx - x) * per, y: (ty - (y - lift)) * per } });
  ctx.setField(id, F.shot.ticks, ticks);
  ctx.setField(id, F.shot.target, target);
  ctx.setField(id, F.shot.dmg, dmg);
  ctx.setField(id, F.shot.side, side);
  ctx.setField(id, F.shot.splash, splash);
}

/** 양쪽 병사의 둘레 찾기 격자 (한 틱에 한 번) */
function sides(ctx: Ctx, cell: number): [NearGrid, NearGrid] {
  return [nearGrid(ctx.tables(C.unit, C.host), cell), nearGrid(ctx.tables(C.unit, C.horde), cell)];
}

/** (x, y) 둘레 r 안의 병사들에게 피해 (그 격자의 편) */
function blast(g: NearGrid, x: number, y: number, r: number, dmg: number) {
  forEachNear(g, x, y, r, (t, row) => {
    const hp = numCol(t, F.unit.hp);
    if (hp) hp[row] -= dmg;
  });
}

const battle = system(
  { think: opt(num(), 12), swing: opt(num(), 27), boost: opt(num(), 1.5), pace: opt(num(), 5), hitEvent: emits(), shootEvent: emits(), castEvent: emits(), healEvent: emits(), raiseEvent: emits(), minion: ref("prefab"), healRadius: opt(num(), 70), raiseEvery: opt(num(), 300), raiseRange: opt(num(), 50), cell: opt(num(), 48), hold: opt(num(), 10), holdPer: opt(num(), 6), foeHold: opt(num(), 24), sparkEvery: opt(num(), 3), lift: opt(num(), 10), flight: opt(num(), 6) },
  "병사마다: think 틱마다 눈에 드는(aggro) 가장 가까운 적을 겨누고, 닿으면(reach) 서서 rate 틱마다 친다 (shot 이 있으면 쏜다, splash 는 둘레 피해), 멀면 쫓고, 적이 없으면 부대 목표로 흐름장을 따라 걷는다. heal 은 둘레 아군을 고치고 raise 는 minion 을 일으킨다. 돌격(squad.boost) 중인 부대는 boost 배로 빠르고 세다",
  (ctx, p) => {
    const tick = ctx.game.sceneTick, grids = sides(ctx, p.cell);
    // 부대 목표와 돌격 (n → 값)
    const goal: { x: number; y: number; r: number; boost: boolean }[] = [];
    for (const b of banners(ctx)) {
      const count = numCol(b.t, F.squad.count)?.[b.row] ?? 0;
      goal[b.n] = { x: numCol(b.t, F.squad.tx)?.[b.row] ?? 0, y: numCol(b.t, F.squad.ty)?.[b.row] ?? 0, r: b.side === 1 ? p.hold + Math.sqrt(count) * p.holdPer : p.foeHold, boost: (numCol(b.t, F.squad.boost)?.[b.row] ?? 0) > 0 };
    }
    for (const t of ctx.tables(C.unit)) {
      const c = core(t), mine = t.components.includes(C.host) ? 0 : 1, foes = grids[1 - mine], friends = grids[mine];
      const hp = numCol(t, F.unit.hp), dmg = numCol(t, F.unit.dmg), reach = numCol(t, F.unit.reach), rate = numCol(t, F.unit.rate), cool = numCol(t, F.unit.cool), speed = numCol(t, F.unit.speed);
      const aggro = numCol(t, F.unit.aggro), splash = numCol(t, F.unit.splash), heal = numCol(t, F.unit.heal), summon = numCol(t, F.unit.raise), target = numCol(t, F.unit.target), squad = numCol(t, F.unit.squad), dir = numCol(t, F.unit.dir);
      const shot = strCol(t, F.unit.shot), act = strCol(t, F.unit.act);
      if (!hp || !dmg || !reach || !rate || !cool || !speed || !aggro || !splash || !heal || !summon || !target || !squad || !dir || !shot || !act) continue;
      for (let r = 0; r < t.ids.length; r++) {
        const id = t.ids[r], x = c.x[r], y = c.y[r], g = goal[squad[r]], fast = g?.boost ? p.boost : 1;
        if (cool[r] > 0) cool[r] -= 1;
        let next = "idle", fx = 0, fy = 0; // 이번 틱의 몸짓과 바라볼 쪽
        c.vx[r] = c.vy[r] = 0;
        // 겨눈 적: 죽었으면 놓고, think 틱마다 (병사마다 엇갈려) 가장 가까운 적으로 다시 고른다
        let at = target[r] ? ctx.locate(target[r]) : undefined;
        if (!at) target[r] = 0;
        if (heal[r] === 0 && (!at || (tick + id) % p.think === 0)) {
          let best = aggro[r] * aggro[r], found = 0;
          forEachNear(foes, x, y, aggro[r], (u, urow, d2) => {
            if (d2 < best) [best, found] = [d2, u.ids[urow]];
          });
          if (found) [target[r], at] = [found, ctx.locate(found)];
        }
        if (heal[r] > 0) {
          // 치유사: 싸우지 않고 rate 틱마다 둘레의 다친 아군을 고친다
          if (cool[r] === 0) {
            let mended = false;
            forEachNear(friends, x, y, p.healRadius, (u, urow) => {
              const uh = numCol(u, F.unit.hp), full = numCol(u, F.unit.max);
              if (!uh || !full || uh[urow] >= full[urow] || uh[urow] <= 0) return;
              uh[urow] = Math.min(full[urow], uh[urow] + heal[r]);
              mended = true;
            });
            if (mended) {
              cool[r] = rate[r];
              ctx.emit(p.healEvent, id);
            }
          }
        } else if (at) {
          const o = core(at.t), dx = o.x[at.row] - x, dy = o.y[at.row] - y, d = len(dx, dy), gap = d - (c.w[r] + o.w[at.row]) / 2;
          [fx, fy] = [dx, dy];
          if (gap <= reach[r]) {
            if (cool[r] === 0) {
              cool[r] = rate[r];
              c.animStart[r] = tick;
              const hit = dmg[r] * fast;
              if (shot[r]) {
                fire(ctx, shot[r], x, y, o.x[at.row], o.y[at.row], target[r], hit, mine + 1, splash[r], p.pace, p.lift, p.flight);
                ctx.emit(splash[r] > 0 ? p.castEvent : p.shootEvent, id);
              } else {
                if (splash[r] > 0) blast(foes, o.x[at.row], o.y[at.row], splash[r], hit);
                else {
                  const oh = numCol(at.t, F.unit.hp);
                  if (oh) oh[at.row] -= hit;
                }
                if ((tick + id) % p.sparkEvery === 0 || splash[r] > 0) ctx.emit(p.hitEvent, target[r]); // 불꽃은 sparkEvery 에 하나만 (수천이 싸울 때)
              }
            }
          } else if (cool[r] <= rate[r] - p.swing && d > 0) {
            [c.vx[r], c.vy[r]] = [(dx / d) * speed[r] * fast, (dy / d) * speed[r] * fast];
            next = "walk";
          }
        } else if (g && len(g.x - x, g.y - y) > g.r) {
          const f = ctx.flow({ x, y }, g);
          [c.vx[r], c.vy[r]] = [f.x * speed[r] * fast, f.y * speed[r] * fast];
          [fx, fy] = [f.x, f.y];
          if (f.x !== 0 || f.y !== 0) next = "walk";
        }
        // 강령술: raise 명씩 minion 을 둘레에 일으켜 제 부대에 넣는다
        if (summon[r] > 0 && (tick + id) % p.raiseEvery === 0 && at) {
          for (let i = 0; i < summon[r]; i++) {
            const kid = ctx.spawn(p.minion, { pos: { x: x + ctx.rng.range(-p.raiseRange, p.raiseRange), y: y + ctx.rng.range(-p.raiseRange, p.raiseRange) } });
            ctx.setField(kid, F.unit.squad, squad[r]);
            ctx.emit(p.raiseEvent, kid);
          }
          cool[r] = rate[r];
          c.animStart[r] = tick;
        }
        if (cool[r] > rate[r] - p.swing) next = "attack"; // 휘두르는 동안은 그 몸짓
        if (fx !== 0 || fy !== 0) [dir[r], c.facing[r]] = facingOf(fx, fy);
        act[r] = next;
        const pic = `${c.prefab[r]}_${next}_${DIRS[dir[r]]}`;
        if (c.sprite[r] !== pic) c.sprite[r] = pic;
      }
    }
  },
);

const shots = system(
  { boomEvent: emits(), boomRadius: opt(num(), 24), cell: opt(num(), 48) },
  "날아가는 것(shot): 닿는 틱에 겨눈 적에게 피해 (splash 가 있으면 떨어진 자리 둘레 모두, boomRadius 이상이면 boomEvent) 를 주고 사라진다",
  (ctx, p) => {
    let grids: [NearGrid, NearGrid] | undefined;
    for (const { t, row } of ctx.rows(C.shot)) {
      const ticks = numCol(t, F.shot.ticks);
      if (!ticks || (ticks[row] -= 1) > 0) continue;
      const c = core(t), dmg = numCol(t, F.shot.dmg)?.[row] ?? 0, splash = numCol(t, F.shot.splash)?.[row] ?? 0, side = numCol(t, F.shot.side)?.[row] ?? 1;
      if (splash > 0) {
        grids ??= sides(ctx, p.cell);
        blast(grids[side === 1 ? 1 : 0], c.x[row], c.y[row], splash, dmg);
        if (splash >= p.boomRadius) ctx.emit(p.boomEvent, t.ids[row]);
      } else {
        const at = ctx.locate(numCol(t, F.shot.target)?.[row] ?? 0), hp = at && numCol(at.t, F.unit.hp);
        if (at && hp) hp[at.row] -= dmg;
      }
      ctx.destroy(t.ids[row]);
    }
  },
);

const roster = system(
  { dieEvent: emits(), fallEvent: emits(), corpse: str("전사자 프리팹 이름 뒤에 붙는 말"), halo: ref("component"), retarget: opt(num(), 45), bigWidth: opt(num(), 20), flagUp: opt(num(), 34), haloBase: opt(num(), 0.3), haloPer: opt(num(), 0.085), wonEvent: emits(), lostEvent: emits() },
  "전사자(hp 0 이하)를 쓰러진 모습(<프리팹><corpse>)으로 바꾸고, 부대마다 남은 수와 가운데를 깃발에 적는다 (깃발은 부대 위에 뜬다, 다 죽은 부대의 깃발은 내린다). 적 부대는 retarget 틱마다 가장 가까운 아군 부대를 목표로 삼는다. 아군이 다 죽으면 패배, 물결이 끝나고 적이 다 죽으면 승리",
  (ctx, p) => {
    const v = vars(ctx.game), tick = ctx.game.sceneTick, snap = ctx.def.nav?.cell ?? 1;
    const count: number[] = [], sx: number[] = [], sy: number[] = [];
    let allies = 0, foes = 0;
    for (const t of ctx.tables(C.unit)) {
      const c = core(t), hp = numCol(t, F.unit.hp), squad = numCol(t, F.unit.squad), dir = numCol(t, F.unit.dir), host = t.components.includes(C.host);
      if (!hp || !squad || !dir) continue;
      for (let r = 0; r < t.ids.length; r++) {
        if (hp[r] <= 0) {
          const big = c.w[r] > p.bigWidth;
          ctx.emit(big ? p.fallEvent : p.dieEvent, t.ids[r]);
          ctx.spawn(`${c.prefab[r]}${p.corpse}_${DIE_DIRS[dir[r]]}`, { at: t.ids[r] });
          ctx.destroy(t.ids[r]);
          continue;
        }
        const n = squad[r];
        count[n] = (count[n] ?? 0) + 1;
        sx[n] = (sx[n] ?? 0) + c.x[r];
        sy[n] = (sy[n] ?? 0) + c.y[r];
        if (host) allies++;
        else foes++;
      }
    }
    v[V.allies] = allies;
    v[V.foes] = foes;
    const flags = banners(ctx), ours = flags.filter((b) => b.side === 1 && count[b.n]);
    for (const b of flags) {
      const c = core(b.t), n = count[b.n] ?? 0, cnt = numCol(b.t, F.squad.count), boost = numCol(b.t, F.squad.boost);
      if (cnt) cnt[b.row] = n;
      if (boost && boost[b.row] > 0) boost[b.row] -= 1;
      if (!n) {
        if (tick > 1) ctx.destroy(b.id);
        continue;
      }
      [c.x[b.row], c.y[b.row]] = [sx[b.n] / n, sy[b.n] / n - p.flagUp];
      const on = fieldCol(b.t, F.squad.picked)?.[b.row] === true, pic = b.side === 1 ? (on ? "banner_on" : "banner") : c.sprite[b.row];
      if (c.sprite[b.row] !== pic) c.sprite[b.row] = pic;
      if (b.side === 2 && ours.length && (tick + b.n * 7) % p.retarget === 0) {
        let best = Infinity, to = ours[0];
        for (const o of ours) {
          const d = len(sx[o.n] / count[o.n] - sx[b.n] / n, sy[o.n] / count[o.n] - sy[b.n] / n);
          if (d < best) [best, to] = [d, o];
        }
        const tx = numCol(b.t, F.squad.tx), ty = numCol(b.t, F.squad.ty);
        // 내비메시 칸에 맞춰 둔다: 목표가 조금 움직일 때마다 흐름장을 새로 만들지 않게
        if (tx && ty) [tx[b.row], ty[b.row]] = [Math.round(sx[to.n] / count[to.n] / snap) * snap, Math.round(sy[to.n] / count[to.n] / snap) * snap];
      }
    }
    // 고른 부대의 발밑 고리: 부대가 퍼진 만큼 키운다
    for (const t of ctx.tables(p.halo, C.parent, C.look)) {
      const pid = numCol(t, F.parent.id), alpha = numCol(t, F.look.alpha), scale = numCol(t, F.look.scale), oy = numCol(t, F.parent.oy);
      if (!pid || !alpha || !scale || !oy) continue;
      for (let r = 0; r < t.ids.length; r++) {
        const at = ctx.locate(pid[r]);
        const on = at && fieldCol(at.t, F.squad.picked)?.[at.row] === true, n = at ? (numCol(at.t, F.squad.count)?.[at.row] ?? 0) : 0;
        alpha[r] = on ? 0.5 : 0;
        scale[r] = p.haloBase + Math.sqrt(n) * p.haloPer;
        oy[r] = p.flagUp;
      }
    }
    if (tick > 1 && allies === 0) {
      ctx.emit(p.lostEvent);
      ctx.game.status = "lost";
    } else if (tick > 1 && foes === 0 && v[V.wavesLeft] === 0) {
      ctx.emit(p.wonEvent);
      ctx.game.status = "won";
    }
  },
);

export const systems: SystemRegistry = { muster, command, battle, shots, roster };
