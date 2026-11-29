// Last Lantern 전용 시스템: 주인공 고르기·준비, 자동 무기 다섯(단검·화살·도끼·불꽃 병·등불 파동), 적 행동(추격·거리 두기·소환·탄 고리),
// 전투 규칙(피해·밀림·죽음·전리품), 동전 끌어오기·레벨 업·강화 카드, 시간표대로 적 부르기·보스, 승패와 최고 기록.
// 무적·깜빡임은 hurt 모듈, 이동은 inputMove·moveAndCollide·move, 닿음은 overlap. 수치·글·프리팹 이름은 전부 game.json 의 with·vars·프리팹.
import { core, fieldCol, numCol, type SystemTable } from "../../engine/sim/ecs.ts";
import { angleOf, cosSin } from "../../engine/sim/math.ts";
import { arr, bool, dict, emits, num, obj, ref, str, system } from "../../engine/sim/params.ts";
import { solidAt } from "../../engine/sim/tilemap.ts";
import type { Ctx, SystemRegistry, Vec } from "../../engine/sim/types.ts";
import { C, E, F, V, vars, type GameVars } from "./components.gen.ts";

const len = (x: number, y: number) => Math.sqrt(x * x + y * y);
const has = (t: SystemTable, tag: string) => t.components.includes(tag);
/** 레벨(1부터)에 맞는 표의 값 (표보다 높은 레벨은 마지막 값) */
const at = (list: number[], level: number) => list[Math.min(list.length, Math.max(1, level)) - 1];
/** 이름으로 받은 숫자 변수 (강화 표의 var) 읽기·쓰기 */
const getNum = (v: GameVars, name: string): number => {
  const x: unknown = (v as Record<string, unknown>)[name];
  return typeof x === "number" ? x : 0;
};
const setNum = (v: GameVars, name: string, value: number) => {
  (v as Record<string, unknown>)[name] = value;
};
const pad2 = (n: number) => (n < 10 ? `0${n}` : String(n));
const clock = (seconds: number) => `${pad2(Math.floor(seconds / 60))}:${pad2(seconds % 60)}`;

/** 주인공 한 명 (없으면 undefined) */
function heroOf(ctx: Ctx) {
  for (const t of ctx.tables(C.hero)) if (t.ids.length) return { t, row: 0, id: t.ids[0], c: core(t), x: core(t).x[0], y: core(t).y[0] };
  return undefined;
}

/** 판 준비: 씬에 들어온 첫 틱에 고른 주인공을 세우고 첫 무기를 쥐어 준다 */
const setup = system(
  {
    heroes: dict(obj({ prefab: ref("prefab"), weapon: ref("numberVar"), hp: num(), speedRatio: num(), mightRatio: num(), name: str() })),
    at: obj({ x: num(), y: num() }),
  },
  "vars.ready 가 0 이면 vars.hero 의 주인공 프리팹을 at 에 만들고 그 주인공의 weapon 변수를 1 로, 체력·빠르기·힘 비율을 정한 뒤 ready = 1",
  (ctx, p) => {
    const v = vars(ctx.game);
    if (v[V.ready] !== 0) return;
    const h = p.heroes[v[V.hero]] ?? Object.values(p.heroes)[0];
    ctx.spawn(h.prefab, { pos: p.at });
    setNum(v, h.weapon, 1);
    v[V.baseHp] = h.hp;
    v[V.maxHp] = h.hp;
    v[V.hp] = h.hp;
    v[V.heroSpeed] = h.speedRatio;
    v[V.heroMight] = h.mightRatio;
    v[V.heroName] = h.name;
    v[V.ready] = 1;
    v[V.suspended] = 0; // 새 판을 시작하면 잠시 저장해 둔 판은 버린다
  },
);

/** 주인공 걸음: inputMove 가 정한 속도에 빠르기 비율을 곱하고, 마지막으로 걸은 쪽(화살·구르기 쪽)을 적어 둔다. dash 액션이면 그쪽으로 잠깐 구르며 피해를 받지 않는다.
 *  쓰러지거나 이긴 뒤에는 멈춘다 */
const heroPace = system(
  {
    perWick: num("등불 강화 한 단계마다 빨라지는 비율"),
    dash: ref("action"),
    dashSpeed: num("구르는 빠르기 px/s"),
    dashTicks: num(),
    cooldownTicks: num(),
    dashEvent: emits(),
  },
  "hero 의 vel 에 vars.heroSpeed × (1 + pWick × perWick) 를 곱한다. vars.aimX·aimY = 마지막 걸음 방향 (단위 벡터), dashT = 남은 구르기 틱, dashCd = 남은 쿨다운, dashReady = 쿨다운이 찬 정도 (HUD)",
  (ctx, p) => {
    const v = vars(ctx.game);
    const h = heroOf(ctx);
    if (!h) return;
    const { c, row } = h;
    if (v[V.dead] > 0 || v[V.won] > 0) {
      c.vx[row] = c.vy[row] = 0;
      return;
    }
    if (v[V.dashCd] > 0) v[V.dashCd] -= 1;
    v[V.dashMax] = p.cooldownTicks;
    v[V.dashReady] = p.cooldownTicks - v[V.dashCd];
    const k = v[V.heroSpeed] * (1 + v[V.pWick] * p.perWick);
    c.vx[row] *= k;
    c.vy[row] *= k;
    const d = len(c.vx[row], c.vy[row]);
    if (d > 1) {
      v[V.aimX] = c.vx[row] / d;
      v[V.aimY] = c.vy[row] / d;
    }
    if (ctx.pressed.has(p.dash) && v[V.dashCd] === 0) {
      v[V.dashT] = p.dashTicks;
      v[V.dashCd] = p.cooldownTicks;
      ctx.emit(p.dashEvent, h.id);
    }
    if (v[V.dashT] > 0) {
      v[V.dashT] -= 1;
      c.vx[row] = v[V.aimX] * p.dashSpeed;
      c.vy[row] = v[V.aimY] * p.dashSpeed;
    }
  },
);

/** 적 행동: 주인공을 쫓는다 (맞아 밀리는 동안은 미끄러지기만). seeker 는 벽을 돌아가는 길(ctx.path, game.json nav)의 다음 꺾임점으로 간다. keeper 는 거리를 두고, caster 는 every 틱마다 탄을 쏘거나(aim 이면 주인공 쪽, 아니면 고리) 부하를 부른다 */
const foeAI = system(
  {
    keepNear: num("keeper 가 물러서는 거리 px"),
    keepFar: num("keeper 가 다가오는 거리 px"),
    slideRatio: num("밀리는 동안 틱마다 속도에 곱하는 값"),
    aimedBolt: ref("prefab"),
    ringBolt: ref("prefab"),
    bossBolt: ref("prefab"),
    maxFoes: num(),
    rageRatio: num("보스 체력이 이 비율 아래면 두 배로 자주 쏘고 부른다"),
    repathTicks: num("seeker 가 길을 다시 찾는 틱 간격"),
    reachPx: num("seeker 가 꺾임점에 닿았다고 보는 거리 px"),
    summonDist: num("부하를 부르는 자리: 부르는 적에서 이만큼 둘레"),
    castEvent: emits(),
    summonEvent: emits(),
  },
  "foe 의 vel 을 정한다 (moveAndCollide 가 옮긴다). seeker 는 repathTicks 마다 주인공까지의 길을 찾아 첫 꺾임점을 seeker.tx·ty 에 (on = 1, 곧게 갈 수 있으면 0. 이어진 길이 없으면 가장 가까이 가는 길). foe.stun > 0 이면 1 줄이고 미끄러진다. 주인공이 쓰러지면 그 자리로 모여든다",
  (ctx, p) => {
    const v = vars(ctx.game);
    const h = heroOf(ctx);
    if (!h) return;
    const calm = v[V.dead] > 0 || v[V.won] > 0;
    let count = 0;
    for (const t of ctx.tables(C.foe)) count += t.ids.length;
    for (const t of ctx.tables(C.foe)) {
      const c = core(t);
      const speed = numCol(t, F.foe.speed), stun = numCol(t, F.foe.stun), hp = numCol(t, F.foe.hp), maxHp = numCol(t, F.foe.maxHp);
      const every = numCol(t, F.caster.every), timer = numCol(t, F.caster.t), aim = numCol(t, F.caster.aim), n = numCol(t, F.caster.n);
      const shots = numCol(t, F.caster.count), boltSpeed = numCol(t, F.caster.speed), summon = fieldCol(t, F.caster.summon);
      const keeper = has(t, C.keeper), boss = has(t, C.boss);
      const tx = numCol(t, F.seeker.tx), ty = numCol(t, F.seeker.ty), st = numCol(t, F.seeker.t), on = numCol(t, F.seeker.on);
      if (!speed || !stun || !hp || !maxHp) continue;
      for (let r = 0; r < t.ids.length; r++) {
        if (!ctx.alive(t.ids[r])) continue;
        if (stun[r] > 0) {
          stun[r] -= 1;
          c.vx[r] *= p.slideRatio;
          c.vy[r] *= p.slideRatio;
          continue;
        }
        const dx = h.x - c.x[r], dy = h.y - c.y[r], d = len(dx, dy) || 1;
        let s = speed[r];
        if (keeper && !calm) s = d < p.keepNear ? -s : d > p.keepFar ? s : 0;
        let gx = dx / d, gy = dy / d;
        if (tx && ty && st && on) {
          if (st[r]-- <= 0) {
            st[r] = p.repathTicks;
            const path = ctx.path({ x: c.x[r], y: c.y[r] }, { x: h.x, y: h.y }); // 몸 반지름은 nav.radius
            on[r] = path.length > 1 ? 1 : 0;
            if (on[r]) (tx[r] = path[0].x), (ty[r] = path[0].y);
          }
          const wx = tx[r] - c.x[r], wy = ty[r] - c.y[r], wd = len(wx, wy);
          if (on[r] && wd > p.reachPx) (gx = wx / wd), (gy = wy / wd);
          else if (on[r]) st[r] = 0; // 꺾임점에 닿았으면 다음 틱에 이어지는 길을 찾는다
        }
        c.vx[r] = gx * s;
        c.vy[r] = gy * s;
        if (!every || !timer || calm) continue;
        const rage = boss && hp[r] < maxHp[r] * p.rageRatio ? 2 : 1;
        timer[r] += rage;
        if (timer[r] < every[r]) continue;
        timer[r] = 0;
        const me = { x: c.x[r], y: c.y[r] - c.h[r] };
        if (shots && boltSpeed && shots[r] > 0) {
          if (aim && aim[r] > 0) {
            ctx.spawn(p.aimedBolt, { pos: me, vel: { x: (dx / d) * boltSpeed[r], y: (dy / d) * boltSpeed[r] } });
          } else {
            const turn = ctx.rng.int(0, 359);
            for (let i = 0; i < shots[r]; i++) {
              const [cx, sy] = cosSin(turn + (i * 360) / shots[r]);
              ctx.spawn(boss ? p.bossBolt : p.ringBolt, { pos: me, vel: { x: cx * boltSpeed[r], y: sy * boltSpeed[r] } });
            }
          }
          ctx.emit(p.castEvent, t.ids[r]);
        }
        const kind = summon?.[r];
        if (n && typeof kind === "string" && kind !== "" && n[r] > 0 && count < p.maxFoes) {
          const many = n[r] * rage;
          for (let i = 0; i < many; i++) {
            const [cx, sy] = cosSin((i * 360) / many);
            const at2 = { x: c.x[r] + cx * p.summonDist, y: c.y[r] + sy * p.summonDist };
            if (solidAt(ctx.def, at2.x, at2.y)) continue;
            ctx.spawn(kind, { pos: at2 });
            count += 1;
          }
          ctx.emit(p.summonEvent, t.ids[r]);
        }
      }
    }
  },
);

/** 자동 무기 다섯. 표는 레벨(1~5)마다의 값. 때리는 것은 모두 hitter 컴포넌트를 가진 엔티티이고 피해는 combat 이 한 곳에서 준다 */
const weapons = system(
  {
    knife: obj({ prefab: ref("prefab"), everyTicks: arr(num()), count: arr(num()), dmg: arr(num()), pierce: arr(num()), speed: num() }),
    arrow: obj({ prefab: ref("prefab"), everyTicks: arr(num()), count: arr(num()), dmg: arr(num()), pierce: arr(num()), speed: num(), spread: num() }),
    axe: obj({ prefab: ref("prefab"), count: arr(num()), dmg: arr(num()), radius: arr(num()), turn: arr(num()) }),
    flask: obj({ prefab: ref("prefab"), pool: ref("prefab"), everyTicks: arr(num()), count: arr(num()), dmg: arr(num()), radius: arr(num()), lifeTicks: arr(num()), reach: num(), flightTicks: num() }),
    pulse: obj({ prefab: ref("prefab"), ring: ref("prefab"), everyTicks: arr(num()), dmg: arr(num()), radius: arr(num()), knock: num() }),
    perMight: num("힘 강화 한 단계마다 늘어나는 피해 비율"),
    perHaste: num("서두름 강화 한 단계마다 줄어드는 쿨다운 비율"),
    minCooldown: num("서두름으로 줄어드는 쿨다운 비율의 하한"),
    hold: num("무기가 손에서 나가는 높이 px (발에서 위로)"),
    throwEvent: emits(),
    pulseEvent: emits(),
    splashEvent: emits(),
  },
  "vars 의 무기 레벨(wKnife·wArrow·wAxe·wFlask·wPulse)대로 쿨다운(cdKnife 등)이 차면 쏜다. 도끼는 주인공 둘레를 돌고, 병은 떨어진 자리에 불바다를, 파동은 둘레에 한 틱짜리 hitter 를 둔다. " +
    "hitter.r > 0 인 엔티티는 collider 를 지름 2r 로 맞추고, ring 은 수명에 따라 커진다",
  (ctx, p) => {
    const v = vars(ctx.game);
    // 크기가 판마다 다른 hitter(불바다·파동)와 커지는 고리
    for (const t of ctx.tables(C.hitter)) {
      const c = core(t), r = numCol(t, F.hitter.r);
      if (r) for (let row = 0; row < t.ids.length; row++) if (r[row] > 0) c.w[row] = c.h[row] = r[row] * 2;
    }
    for (const t of ctx.tables(C.ring)) {
      const size = numCol(t, F.ring.size), life = numCol(t, F.lifespan.ticks), full = numCol(t, F.ring.ticks), scale = numCol(t, F.look.scale), alpha = numCol(t, F.look.alpha);
      if (!size || !life || !full || !scale || !alpha) continue;
      for (let row = 0; row < t.ids.length; row++) {
        const k = 1 - life[row] / full[row];
        scale[row] = size[row] * (0.25 + 0.75 * Math.sqrt(k));
        alpha[row] = 1 - k * k;
      }
    }
    const h = heroOf(ctx);
    const axes = ctx.rows(C.axe).filter((a) => ctx.alive(a.t.ids[a.row]));
    if (!h || v[V.dead] > 0 || v[V.won] > 0) {
      for (const a of axes) ctx.destroy(a.t.ids[a.row]);
      return;
    }
    const dm = v[V.heroMight] * (1 + v[V.pMight] * p.perMight);
    const cd = Math.max(p.minCooldown, 1 - v[V.pHaste] * p.perHaste);
    const hand = { x: h.x, y: h.y - p.hold };
    const foes = ctx.rows(C.foe).filter(({ t, row }) => ctx.alive(t.ids[row])).map(({ t, row }) => ({ id: t.ids[row], x: core(t).x[row], y: core(t).y[row] - core(t).h[row] / 2 }));
    const byDist = foes.map((f) => ({ ...f, d: len(f.x - h.x, f.y - h.y) })).sort((a, b) => a.d - b.d || a.id - b.id);
    const ready = (cdVar: "cdKnife" | "cdArrow" | "cdFlask" | "cdPulse", everyTicks: number) => {
      v[cdVar] += 1;
      if (v[cdVar] < Math.floor(everyTicks * cd)) return false;
      v[cdVar] = 0;
      return true;
    };
    const fire = (prefab: string, deg: number, speed: number, dmg: number, pierce: number) => {
      const [cx, sy] = cosSin(deg);
      const s = ctx.spawn(prefab, { pos: hand, vel: { x: cx * speed, y: sy * speed } });
      ctx.setField(s, F.hitter.dmg, Math.round(dmg * dm));
      ctx.setField(s, F.hitter.pierce, pierce);
      ctx.setField(s, F.look.angle, deg + 90); // 무기 그림은 위를 본다
    };

    // 단검: 가까운 적부터 한 자루씩 (적보다 많으면 가까운 적에게 조금 흩어)
    const kl = v[V.wKnife];
    if (kl > 0 && ready("cdKnife", at(p.knife.everyTicks, kl)) && byDist.length) {
      const n = at(p.knife.count, kl);
      for (let i = 0; i < n; i++) {
        const f = byDist[i % byDist.length];
        fire(p.knife.prefab, angleOf(f.x - hand.x, f.y - hand.y) + (i >= byDist.length ? ctx.rng.int(-14, 14) : 0), p.knife.speed, at(p.knife.dmg, kl), at(p.knife.pierce, kl));
      }
      ctx.emit(p.throwEvent, h.id);
    }
    // 화살: 가장 가까운 적 쪽으로 부채꼴, 줄지어 선 적을 많이 꿰뚫는다 (적이 없으면 걷는 쪽)
    const al = v[V.wArrow];
    if (al > 0 && ready("cdArrow", at(p.arrow.everyTicks, al))) {
      const n = at(p.arrow.count, al), near = byDist[0];
      const base = near ? angleOf(near.x - hand.x, near.y - hand.y) : angleOf(v[V.aimX], v[V.aimY]);
      for (let i = 0; i < n; i++) fire(p.arrow.prefab, base + (i - (n - 1) / 2) * p.arrow.spread, p.arrow.speed, at(p.arrow.dmg, al), at(p.arrow.pierce, al));
      ctx.emit(p.throwEvent, h.id);
    }
    // 도끼: 레벨의 수만큼 둘레를 돈다 (돌아가는 각도는 씬 시계에서, 서두름이 빠르게)
    const xl = v[V.wAxe];
    const want = xl > 0 ? at(p.axe.count, xl) : 0;
    for (let i = want; i < axes.length; i++) ctx.destroy(axes[i].t.ids[axes[i].row]);
    for (let i = axes.length; i < want; i++) ctx.spawn(p.axe.prefab, { pos: h });
    if (want > 0) {
      const spin = Math.floor((ctx.game.sceneTick * at(p.axe.turn, xl)) / cd);
      for (let i = 0; i < Math.min(axes.length, want); i++) {
        const { t, row } = axes[i];
        const [cx, sy] = cosSin(spin + Math.floor((i * 360) / want));
        const c = core(t), r = at(p.axe.radius, xl);
        c.x[row] = h.x + cx * r;
        c.y[row] = h.y - p.hold / 2 + sy * r * 0.8;
        c.vx[row] = c.vy[row] = 0;
        const dmg = numCol(t, F.hitter.dmg), ang = numCol(t, F.look.angle);
        if (dmg) dmg[row] = Math.round(at(p.axe.dmg, xl) * dm);
        if (ang) ang[row] = (ctx.game.sceneTick * 24) % 360;
      }
    }
    // 불꽃 병: 가까운 적 쪽으로 던져 떨어진 자리에 불바다
    const fl = v[V.wFlask];
    if (fl > 0 && ready("cdFlask", at(p.flask.everyTicks, fl))) {
      const near = byDist.filter((f) => f.d <= p.flask.reach);
      for (let i = 0; i < at(p.flask.count, fl); i++) {
        const f = near.length ? near[ctx.rng.int(0, near.length - 1)] : undefined;
        const [cx, sy] = cosSin(ctx.rng.int(0, 359));
        const goal = f ? { x: f.x, y: f.y } : { x: h.x + cx * 60, y: h.y - p.hold + sy * 60 };
        const k = ctx.def.tickRate / p.flask.flightTicks;
        const s = ctx.spawn(p.flask.prefab, { pos: hand, vel: { x: (goal.x - hand.x) * k, y: (goal.y - hand.y) * k } });
        ctx.setField(s, F.flask.t, p.flask.flightTicks);
        ctx.setField(s, F.flask.dmg, Math.round(at(p.flask.dmg, fl) * dm));
        ctx.setField(s, F.flask.r, at(p.flask.radius, fl));
        ctx.setField(s, F.flask.life, at(p.flask.lifeTicks, fl));
      }
      ctx.emit(p.throwEvent, h.id);
    }
    for (const t of ctx.tables(C.flask)) {
      const c = core(t), left = numCol(t, F.flask.t), dmg = numCol(t, F.flask.dmg), r = numCol(t, F.flask.r), life = numCol(t, F.flask.life), ang = numCol(t, F.look.angle);
      if (!left || !dmg || !r || !life) continue;
      for (let row = 0; row < t.ids.length; row++) {
        if (!ctx.alive(t.ids[row])) continue;
        if (ang) ang[row] = (ang[row] + 20) % 360;
        left[row] -= 1;
        if (left[row] > 0) continue;
        const pool = ctx.spawn(p.flask.pool, { pos: { x: c.x[row], y: c.y[row] } });
        ctx.setField(pool, F.hitter.dmg, dmg[row]);
        ctx.setField(pool, F.hitter.r, r[row]);
        ctx.setField(pool, F.look.scale, (r[row] * 2) / 64);
        ctx.setField(pool, F.lifespan.ticks, life[row]);
        ctx.setField(pool, F.glow.r, r[row] * 2.4);
        ctx.setField(pool, F.emitter.w, r[row] * 1.5);
        ctx.setField(pool, F.emitter.h, r[row]);
        ctx.destroy(t.ids[row]);
        ctx.emit(p.splashEvent, pool);
      }
    }
    // 등불 파동: 둘레에 한 틱짜리 hitter 를 두어 한꺼번에 때리고 멀리 밀어낸다
    const pl = v[V.wPulse];
    if (pl > 0 && ready("cdPulse", at(p.pulse.everyTicks, pl))) {
      const r = at(p.pulse.radius, pl);
      const pos = { x: h.x, y: h.y - p.hold / 2 };
      const blast = ctx.spawn(p.pulse.prefab, { pos });
      ctx.setField(blast, F.hitter.dmg, Math.round(at(p.pulse.dmg, pl) * dm));
      ctx.setField(blast, F.hitter.r, r);
      ctx.setField(blast, F.hitter.knock, p.pulse.knock);
      const ring = ctx.spawn(p.pulse.ring, { pos });
      ctx.setField(ring, F.ring.size, (r * 2) / 64);
      ctx.emit(p.pulseEvent, h.id);
    }
  },
);

/** 피해 연출 값 */
interface HitLook {
  flashTicks: number;
  stunTicks: number;
  popup: string;
  maxPopups: number;
  struck: string;
}

/** 적 하나에게 피해: hp 를 깎고 번쩍이며 from 반대쪽으로 밀린다 (밀림 비율 foe.knock). 숫자를 띄운다 (너무 많으면 건너뜀) */
function damageFoe(ctx: Ctx, id: number, dmg: number, from: Vec, knock: number, look: HitLook, popups: { n: number }) {
  const l = ctx.locate(id);
  if (!l || !ctx.alive(id)) return;
  const hp = numCol(l.t, F.foe.hp), stun = numCol(l.t, F.foe.stun), resist = numCol(l.t, F.foe.knock);
  if (!hp || !stun || !resist) return;
  hp[l.row] -= dmg;
  ctx.setField(id, F.flash.ticks, look.flashTicks);
  const c = core(l.t);
  const push = knock * resist[l.row];
  if (push > 1) {
    const dx = c.x[l.row] - from.x, dy = c.y[l.row] - from.y, d = len(dx, dy) || 1;
    c.vx[l.row] = (dx / d) * push;
    c.vy[l.row] = (dy / d) * push;
    stun[l.row] = Math.max(stun[l.row], look.stunTicks);
  }
  ctx.emit(look.struck, id);
  if (popups.n < look.maxPopups) {
    popups.n += 1;
    const n = ctx.spawn(look.popup, { pos: { x: c.x[l.row] + ctx.rng.int(-4, 4), y: c.y[l.row] - c.h[l.row] - 10 } });
    ctx.setField(n, F.label.text, String(dmg));
  }
}

/** 전투 규칙: hitter 가 적에 닿으면 피해 (같은 hitter 는 hitter.everyTicks 마다 한 번, 꿰뚫기 pierce 를 다 쓰면 사라짐), 적이 쓰러지면 동전·전리품,
 *  주인공이 맞으면(hurt 의 event) 체력이 줄고 0 이면 쓰러진다. 보스를 쓰러뜨리면 새벽(승리) */
const combat = system(
  {
    strike: ref("event", "overlap(hitter, foe) 이벤트"),
    ouch: ref("event", "hurt 의 피격 이벤트 (a = 주인공, b = 적이나 탄)"),
    flashTicks: num(),
    stunTicks: num(),
    popup: ref("prefab"),
    maxPopups: num("한 틱에 띄우는 피해 숫자 수"),
    coins: arr(obj({ xp: num(), prefab: ref("prefab") }), "경험치가 xp 이상이면 그 동전 (큰 것부터)"),
    healPrefab: ref("prefab"),
    healRatio: num(),
    bombPrefab: ref("prefab"),
    bombRatio: num(),
    chestPrefab: ref("prefab"),
    heroFlash: str("주인공이 맞았을 때 번쩍이는 색"),
    fallTicks: num("쓰러진 뒤 결과 화면까지 틱"),
    dawnTicks: num("보스를 쓰러뜨린 뒤 결과 화면까지 틱"),
    lostScene: ref("scene"),
    wonScene: ref("scene"),
    lostTitle: str(),
    wonTitle: str(),
    summary: str("결과 화면 한 줄: {time}·{kills}·{lvl}·{hero} 를 바꾼다"),
    soundTicks: num("hit 소리를 내는 가장 짧은 간격"),
    hitEvent: emits(),
    struckEvent: emits(),
    dieEvent: emits(),
    bigDieEvent: emits(),
    hurtEvent: emits(),
    fallEvent: emits(),
    dawnEvent: emits(),
  },
  "hitter·foe·주인공 사이의 피해와 죽음, 승패를 정한다. vars: hp·kills·dead·won·best·bestText·wins·endTitle·endLine·bossHp",
  (ctx, p) => {
    const v = vars(ctx.game);
    const h = heroOf(ctx);
    const look: HitLook = { flashTicks: p.flashTicks, stunTicks: p.stunTicks, popup: p.popup, maxPopups: p.maxPopups, struck: p.struckEvent };
    const popups = { n: 0 };
    const tick = ctx.game.sceneTick;
    let hits = 0;
    for (const e of ctx.events(p.strike)) {
      const src = ctx.locate(e.a), foe = ctx.locate(e.b);
      if (!src || !foe || !ctx.alive(e.a) || !ctx.alive(e.b)) continue;
      const dmg = numCol(src.t, F.hitter.dmg), pierce = numCol(src.t, F.hitter.pierce), every = numCol(src.t, F.hitter.everyTicks), knock = numCol(src.t, F.hitter.knock);
      const lastSrc = numCol(foe.t, F.foe.lastSrc), lastTick = numCol(foe.t, F.foe.lastTick), fhp = numCol(foe.t, F.foe.hp);
      if (!dmg || !pierce || !every || !knock || !lastSrc || !lastTick || !fhp || fhp[foe.row] <= 0) continue;
      if (lastSrc[foe.row] === e.a && tick - lastTick[foe.row] < every[src.row]) continue;
      lastSrc[foe.row] = e.a;
      lastTick[foe.row] = tick;
      const sc = core(src.t);
      // 날아가는 것은 날아온 쪽에서, 도는 것·불바다·파동은 그 가운데에서 민다
      const from = sc.vx[src.row] || sc.vy[src.row] ? { x: core(foe.t).x[foe.row] - sc.vx[src.row], y: core(foe.t).y[foe.row] - sc.vy[src.row] } : { x: sc.x[src.row], y: sc.y[src.row] };
      damageFoe(ctx, e.b, dmg[src.row], from, knock[src.row], look, popups);
      hits += 1;
      if (pierce[src.row] >= 0) {
        pierce[src.row] -= 1;
        if (pierce[src.row] < 0) ctx.destroy(e.a);
      }
    }
    if (hits > 0 && tick - v[V.hitT] >= p.soundTicks) {
      v[V.hitT] = tick;
      ctx.emit(p.hitEvent, h?.id ?? 0);
    }

    // 쓰러진 적: 동전과 가끔 물약·폭탄, 정예는 보물 상자, 보스는 새벽
    let bossHp = 0, bossMax = 0;
    for (const t of ctx.tables(C.foe)) {
      const c = core(t), hp = numCol(t, F.foe.hp), maxHp = numCol(t, F.foe.maxHp), xp = numCol(t, F.foe.xp);
      if (!hp || !maxHp || !xp) continue;
      const elite = has(t, C.elite), boss = has(t, C.boss);
      for (let r = 0; r < t.ids.length; r++) {
        if (!ctx.alive(t.ids[r])) continue;
        if (boss) (bossHp += Math.max(0, hp[r])), (bossMax += maxHp[r]);
        if (hp[r] > 0) continue;
        const pos = { x: c.x[r], y: c.y[r] };
        const coin = p.coins.find((k) => xp[r] >= k.xp);
        if (coin && xp[r] > 0) ctx.spawn(coin.prefab, { pos });
        const roll = ctx.rng.next();
        if (roll < p.healRatio) ctx.spawn(p.healPrefab, { pos: { x: pos.x + 8, y: pos.y } });
        else if (roll < p.healRatio + p.bombRatio) ctx.spawn(p.bombPrefab, { pos: { x: pos.x + 8, y: pos.y } });
        if (elite) ctx.spawn(p.chestPrefab, { pos });
        ctx.emit(elite || boss ? p.bigDieEvent : p.dieEvent, t.ids[r]);
        ctx.destroy(t.ids[r]);
        v[V.kills] += 1;
        if (boss && v[V.won] === 0) {
          v[V.won] = 1;
          ctx.emit(p.dawnEvent, t.ids[r]);
          // 새벽: 남은 적이 모두 재가 된다
          for (const o of ctx.rows(C.foe)) {
            const id = o.t.ids[o.row];
            if (id === t.ids[r] || !ctx.alive(id)) continue;
            ctx.emit(p.dieEvent, id);
            ctx.destroy(id);
          }
        }
      }
    }
    v[V.bossHp] = bossHp;
    v[V.bossMax] = Math.max(1, bossMax);
    if (bossMax === 0) v[V.bossName] = "";

    // 주인공이 맞음
    if (h && v[V.dead] === 0 && v[V.won] === 0 && v[V.dashT] === 0) {
      for (const e of ctx.events(p.ouch)) {
        if (e.a !== h.id) continue;
        const src = ctx.locate(e.b);
        if (!src) continue;
        const dmg = numCol(src.t, F.foe.dmg) ?? numCol(src.t, F.bolt.dmg);
        if (!dmg) continue;
        v[V.hp] = Math.max(0, v[V.hp] - dmg[src.row]);
        ctx.setField(h.id, F.flash.ticks, p.flashTicks * 2);
        ctx.setField(h.id, F.flash.color, p.heroFlash);
        ctx.emit(p.hurtEvent, h.id);
        if (has(src.t, C.bolt)) ctx.destroy(e.b);
      }
      if (v[V.hp] <= 0) {
        v[V.dead] = 1;
        ctx.emit(p.fallEvent, h.id);
      }
    }
    // 결과 화면으로: 기록을 남기고 판 위에 결과 씬을 올린다
    const end = (title: string, scene: string) => {
      v[V.endTitle] = title;
      v[V.endLine] = p.summary.replace("{time}", v[V.clock]).replace("{kills}", String(v[V.kills])).replace("{lvl}", String(v[V.lvl])).replace("{hero}", v[V.heroName]);
      if (v[V.time] > v[V.best]) {
        v[V.best] = v[V.time];
        v[V.bestText] = v[V.clock];
      }
      ctx.push(scene);
    };
    if (v[V.dead] > 0) {
      v[V.dead] += 1;
      if (v[V.dead] === p.fallTicks) end(p.lostTitle, p.lostScene);
    } else if (v[V.won] > 0) {
      v[V.won] += 1;
      if (v[V.won] === p.dawnTicks) {
        v[V.wins] += 1;
        end(p.wonTitle, p.wonScene);
      }
    }
  },
);

/** 줍기: 등불 빛(lightR) 안에 든 gem 은 주인공에게 끌려와 닿으면 먹힌다 (경험치·회복 물약·폭탄). 보물 상자는 열면 강화 한 번. 경험치가 차면 레벨 업 */
const loot = system(
  {
    pullRatio: num("등불 반지름에 곱해 끌어오기 시작하는 거리"),
    pullSpeed: num(),
    grab: num("먹는 거리 px"),
    heal: num(),
    bombDmg: num(),
    bombBossDmg: num(),
    bombReach: obj({ x: num(), y: num() }, "폭탄이 닿는 주인공 둘레 (화면 반쯤)"),
    bombRing: ref("prefab"),
    chestOpen: ref("prefab"),
    open: ref("event", "overlap(player, chest) 의 enterEvent"),
    xpBase: num(),
    xpStep: num(),
    xpGrow: num("레벨마다 xpStep 에 더하는 값"),
    soundTicks: num("coin 소리를 내는 가장 짧은 간격"),
    coinEvent: emits(),
    healEvent: emits(),
    boomEvent: emits(),
    chestEvent: emits(),
    levelEvent: emits(),
  },
  "gem 을 끌어오고 먹는다. vars: xp·xpNext·lvl·pending(남은 강화 카드 수)·hp",
  (ctx, p) => {
    const v = vars(ctx.game);
    const h = heroOf(ctx);
    if (!h || v[V.dead] > 0) return;
    const reach = v[V.lightR] * p.pullRatio;
    const body = { x: h.x, y: h.y - 6 };
    let coins = 0;
    for (const t of ctx.tables(C.gem)) {
      const c = core(t), xp = numCol(t, F.gem.xp), pull = numCol(t, F.gem.pull);
      if (!xp || !pull) continue;
      const healing = has(t, C.healing), blast = has(t, C.blast);
      for (let r = 0; r < t.ids.length; r++) {
        if (!ctx.alive(t.ids[r])) continue;
        const dx = body.x - c.x[r], dy = body.y - c.y[r], d = len(dx, dy) || 1;
        if (v[V.won] > 0 || d < reach) pull[r] = 1;
        if (!pull[r]) continue;
        if (d > p.grab) {
          const s = Math.min(p.pullSpeed, d * 8);
          c.vx[r] = (dx / d) * s;
          c.vy[r] = (dy / d) * s;
          continue;
        }
        ctx.destroy(t.ids[r]);
        if (xp[r] > 0) {
          v[V.xp] += xp[r];
          coins += 1;
        }
        if (healing) {
          v[V.hp] = Math.min(v[V.maxHp], v[V.hp] + p.heal);
          ctx.emit(p.healEvent, h.id);
        }
        if (blast) {
          for (const { t: ft, row } of ctx.rows(C.foe)) {
            const fc = core(ft), hp = numCol(ft, F.foe.hp);
            if (!hp || Math.abs(fc.x[row] - h.x) > p.bombReach.x || Math.abs(fc.y[row] - h.y) > p.bombReach.y) continue;
            hp[row] -= has(ft, C.elite) || has(ft, C.boss) ? p.bombBossDmg : p.bombDmg;
            ctx.setField(ft.ids[row], F.flash.ticks, 8);
          }
          const ring = ctx.spawn(p.bombRing, { pos: body });
          ctx.setField(ring, F.ring.size, 9);
          ctx.emit(p.boomEvent, h.id);
        }
      }
    }
    if (coins > 0 && ctx.game.sceneTick - v[V.coinT] >= p.soundTicks) {
      v[V.coinT] = ctx.game.sceneTick;
      ctx.emit(p.coinEvent, h.id);
    }
    for (const e of ctx.events(p.open)) {
      if (!ctx.alive(e.b)) continue;
      ctx.spawn(p.chestOpen, { at: e.b });
      ctx.destroy(e.b);
      v[V.pending] += 1;
      ctx.emit(p.chestEvent, e.b);
    }
    while (v[V.xp] >= v[V.xpNext]) {
      v[V.xp] -= v[V.xpNext];
      v[V.lvl] += 1;
      v[V.xpNext] = p.xpBase + (v[V.lvl] - 1) * p.xpStep + Math.floor(((v[V.lvl] - 1) * (v[V.lvl] - 2) * p.xpGrow) / 2);
      v[V.pending] += 1;
      ctx.emit(p.levelEvent, h.id);
    }
  },
);

/** 강화 표 한 줄 */
interface Upgrade {
  var: string;
  name: string;
  icon: string;
  weapon: boolean;
  lines: string[];
}

/** 강화: 고른 카드(vars.picked)를 적용하고, 남은 강화(pending)가 있으면 카드 셋을 굴려 levelup 씬을 올린다. 지금 갖춘 것은 vars.build 글로 */
const upgrades = system(
  {
    list: dict(obj({ var: ref("numberVar"), name: str(), icon: ref("picture"), weapon: bool(), lines: arr(str()) })),
    maxWeapons: num(),
    rest: obj({ name: str(), icon: ref("picture"), line: str(), heal: num() }, "고를 강화가 없을 때의 카드 (회복)"),
    pickHeal: num("카드를 고를 때마다 회복하는 체력"),
    scene: ref("scene"),
    newText: str("새로 얻는 무기·능력 카드의 레벨 글"),
    levelText: str("레벨이 오르는 카드의 글 ({from}·{to})"),
    pickEvent: emits(),
  },
  "vars: picked(-1 = 없음)·pending·card1~3(강화 이름)·cardText1~3·cardIcon1~3·build·hp",
  (ctx, p) => {
    const v = vars(ctx.game);
    const ids = Object.keys(p.list);
    const level = (u: Upgrade) => getNum(v, u.var);
    const cards = [V.card1, V.card2, V.card3] as const;
    const texts = [V.cardText1, V.cardText2, V.cardText3] as const;
    const icons = [V.cardIcon1, V.cardIcon2, V.cardIcon3] as const;
    if (v[V.picked] >= 0) {
      const id = v[cards[Math.min(2, v[V.picked])]];
      const u = p.list[id];
      if (u) setNum(v, u.var, level(u) + 1);
      else v[V.hp] = Math.min(v[V.maxHp], v[V.hp] + p.rest.heal);
      v[V.hp] = Math.min(v[V.maxHp], v[V.hp] + p.pickHeal);
      v[V.picked] = -1;
      v[V.build] = "";
      ctx.emit(p.pickEvent);
    }
    if (v[V.build] === "") {
      const owned = ids.filter((id) => level(p.list[id]) > 0);
      v[V.build] = owned.map((id) => `${p.list[id].name} ${level(p.list[id])}`).join("\n");
    }
    if (v[V.pending] <= 0 || v[V.dead] > 0 || v[V.won] > 0) return;
    // 고를 수 있는 것: 최고 레벨이 아니고, 새 무기는 무기 칸이 남았을 때만
    const weaponsOwned = ids.filter((id) => p.list[id].weapon && level(p.list[id]) > 0).length;
    const pool = ids.filter((id) => {
      const u = p.list[id];
      return level(u) < u.lines.length && (level(u) > 0 || !u.weapon || weaponsOwned < p.maxWeapons);
    });
    for (let i = 0; i < 3; i++) {
      const id = pool.length ? pool.splice(ctx.rng.int(0, pool.length - 1), 1)[0] : "";
      const u = p.list[id];
      v[cards[i]] = id;
      if (u) {
        const lv = level(u);
        const head = lv === 0 ? p.newText : p.levelText.replace("{from}", String(lv)).replace("{to}", String(lv + 1));
        v[texts[i]] = `${u.name}\n${head}\n\n${u.lines[lv]}`;
        v[icons[i]] = u.icon;
      } else {
        v[texts[i]] = `${p.rest.name}\n\n${p.rest.line}`;
        v[icons[i]] = p.rest.icon;
      }
    }
    v[V.pending] -= 1;
    ctx.push(p.scene);
  },
);

/** 강화 카드 화면 (올린 씬): 첫 틱에 카드 셋을 놓고, 고르면(focus 의 event) vars.picked 에 번호를 적고 내린다 */
const cardMenu = system(
  { card: ref("prefab"), icon: ref("prefab"), xs: arr(num()), y: num(), iconDy: num(), pick: ref("event", "focus 의 event") },
  "vars.cardText1~3·cardIcon1~3 으로 카드(card.slot = 0~2)를 만들고, 고른 카드의 slot 을 vars.picked 에 적고 pop",
  (ctx, p) => {
    const v = vars(ctx.game);
    if (ctx.rows(C.card).length === 0) {
      const texts = [v[V.cardText1], v[V.cardText2], v[V.cardText3]];
      const icons = [v[V.cardIcon1], v[V.cardIcon2], v[V.cardIcon3]];
      p.xs.forEach((x, i) => {
        const c = ctx.spawn(p.card, { pos: { x, y: p.y } });
        ctx.setField(c, F.card.slot, i);
        ctx.setField(c, F.label.text, texts[i]);
        if (i === 0) ctx.setField(c, F.button.focused, true);
        const ic = ctx.spawn(p.icon, { pos: { x, y: p.y + p.iconDy } });
        ctx.setField(ic, F.icon.picture, icons[i]);
      });
      return;
    }
    for (const e of ctx.events(p.pick)) {
      const l = ctx.locate(e.a);
      const slot = l && numCol(l.t, F.card.slot);
      if (!l || !slot) continue;
      v[V.picked] = slot[l.row];
      ctx.pop();
      return;
    }
  },
);

/** 아이콘 그림 바꾸기: icon.picture 에 적힌 그림으로 sprite 를 맞춘다 (스폰한 틱 다음부터) */
const iconPicture = system({}, "icon 컴포넌트 엔티티의 sprite 를 icon.picture 로", (ctx) => {
  for (const t of ctx.tables(C.icon)) {
    const pic = fieldCol(t, F.icon.picture), c = core(t);
    if (pic) for (let r = 0; r < t.ids.length; r++) if (typeof pic[r] === "string" && pic[r] !== "" && c.sprite[r] !== pic[r]) c.sprite[r] = String(pic[r]);
  }
});

/** 주인공 고르기 (타이틀 씬): 첫 틱에 지난번 주인공(vars.hero) 카드에 포커스를 두고, 고른 카드의 slot 번째 주인공으로 판을 시작한다 */
const heroSelect = system(
  { heroes: arr(str()), pick: ref("event", "focus 의 event"), scene: ref("scene") },
  "card.slot 번째 heroes 가 vars.hero 인 카드에 포커스, focus 이벤트의 카드로 vars.hero 를 정하고 scene 으로",
  (ctx, p) => {
    const v = vars(ctx.game);
    if (ctx.game.sceneTick === 0) {
      for (const { t, row } of ctx.rows(C.card)) {
        const slot = numCol(t, F.card.slot);
        if (slot && p.heroes[slot[row]] === v[V.hero]) ctx.setField(t.ids[row], F.button.focused, true);
      }
    }
    for (const e of ctx.events(p.pick)) {
      const l = ctx.locate(e.a);
      const slot = l && numCol(l.t, F.card.slot);
      if (!l || !slot) continue;
      v[V.hero] = p.heroes[slot[l.row]] ?? v[V.hero];
      ctx.goto(p.scene);
      return;
    }
  },
);

/** 저장하고 나가기 (멈춤 화면): suspend 이벤트가 나면 게임 화면으로 돌아온 판을 slot 에 저장하며 이 화면을 내리고, 다음 틱에 게임 화면이 타이틀로 간다 (leave) */
const suspendRun = system(
  { slot: num(), suspend: ref("event", "메뉴 버튼의 emit") },
  "suspend 이벤트: vars.suspended·leaving = 1, ctx.save(slot), pop",
  (ctx, p) => {
    if (ctx.events(p.suspend).length === 0) return;
    const v = vars(ctx.game);
    v[V.suspended] = 1;
    v[V.leaving] = 1;
    ctx.save(p.slot);
    ctx.pop();
  },
);

/** 저장하고 나가는 중이면 타이틀로 간다. 불러온 판의 첫 틱(loaded 이벤트)에는 나가지 않고 이어 간다 */
const leave = system({ scene: ref("scene") }, "vars.leaving 이 1 이면 0 으로 돌리고, loaded 이벤트가 없을 때만 scene 으로", (ctx, p) => {
  const v = vars(ctx.game);
  if (v[V.leaving] === 0) return;
  v[V.leaving] = 0;
  if (ctx.events(E.loaded).length === 0) ctx.goto(p.scene);
});

/** 이어 하기 (타이틀): 저장해 둔 판이 있으면 버튼에 그 판의 요약을 보이고 처음 포커스를 두며, 고르면 불러온다. 없으면 버튼을 치운다. heroSelect 뒤에 둔다 */
const resumeRun = system(
  { slot: num(), resume: ref("event", "버튼의 emit"), text: str("요약 글: {이름} 은 저장된 판의 변수 값") },
  "vars.suspended 이고 slot 에 판이 있으면 vars.suspendInfo 에 요약, 첫 틱에 그 버튼에 포커스, resume 이벤트면 suspended = 0 하고 ctx.load(slot). 없으면 resume 버튼을 지운다",
  (ctx, p) => {
    const v = vars(ctx.game);
    const saved = v[V.suspended] !== 0 ? ctx.game.saves[p.slot - 1] : null;
    if (!saved) {
      for (const t of ctx.tables(C.button)) {
        const emit = fieldCol(t, F.button.emit);
        if (emit) for (let r = 0; r < t.ids.length; r++) if (emit[r] === p.resume) ctx.destroy(t.ids[r]);
      }
      return;
    }
    v[V.suspendInfo] = p.text.replace(/\{(\w+)\}/g, (_, name: string) => String(saved[name] ?? ""));
    if (ctx.game.sceneTick === 0) {
      // 돌아온 사람은 이어 하기부터 (heroSelect 가 둔 주인공 카드 포커스 대신)
      for (const t of ctx.tables(C.button)) {
        const emit = fieldCol(t, F.button.emit);
        if (emit) for (let r = 0; r < t.ids.length; r++) ctx.setField(t.ids[r], F.button.focused, emit[r] === p.resume);
      }
    }
    if (ctx.events(p.resume).length > 0) {
      v[V.suspended] = 0;
      ctx.load(p.slot);
    }
  },
);

/** 시간표: 초마다 시계를 쓰고, waves 의 적을 화면 밖 둘레에서 부르고, events 의 정해진 때에 정예·보스·포위를 부른다. 시간이 갈수록 적의 체력이 는다 */
const director = system(
  {
    waves: arr(obj({ from: num(), to: num(), prefab: ref("prefab"), everyTicks: num(), count: num() })),
    events: arr(obj({ at: num(), prefab: ref("prefab"), count: num(), ring: bool(), text: str(), boss: str() })),
    spawnDist: num("주인공에서 이만큼 떨어진 둘레에서 부른다 (화면 밖)"),
    spawnJitter: num("waves 의 적은 spawnDist 에 0 ~ 이만큼 더 멀리"),
    ringDist: num("포위(ring) 반지름"),
    margin: num("월드 가장자리에서 이만큼 안쪽에만"),
    maxFoes: num(),
    hpGrowSeconds: num("이 초가 지날 때마다 새 적의 체력이 처음만큼 는다"),
    bannerTicks: num(),
    alertEvent: emits(),
  },
  "vars: time·clock·banner·bannerT·bossName. 보스(boss 글이 있는 events)에는 cam 을 붙인다. 주인공이 쓰러지거나 이긴 뒤에는 부르지 않는다",
  (ctx, p) => {
    const v = vars(ctx.game);
    const h = heroOf(ctx);
    if (v[V.bannerT] > 0 && --v[V.bannerT] === 0) v[V.banner] = "";
    if (!h || v[V.dead] > 0 || v[V.won] > 0) return;
    const tick = ctx.game.sceneTick;
    v[V.time] = Math.floor(tick / ctx.def.tickRate);
    v[V.clock] = clock(v[V.time]);
    let count = 0;
    for (const t of ctx.tables(C.foe)) count += t.ids.length;
    const grow = 1 + v[V.time] / p.hpGrowSeconds;
    const world = ctx.def.world;
    const place = (prefab: string, deg: number, dist: number, scale: boolean) => {
      for (let tries = 0; tries < 6; tries++) {
        const [cx, sy] = cosSin(deg + tries * 47);
        const x = Math.min(world.width - p.margin, Math.max(p.margin, h.x + cx * dist));
        const y = Math.min(world.height - p.margin, Math.max(p.margin, h.y + sy * dist));
        if (solidAt(ctx.def, x, y) || len(x - h.x, y - h.y) < dist * 0.6) continue;
        const id = ctx.spawn(prefab, { pos: { x, y } });
        if (scale) {
          const base = ctx.def.prefabs[prefab]?.components?.foe;
          const hp = base && typeof base.hp === "number" ? Math.round(base.hp * grow) : 0;
          if (hp > 0) {
            ctx.setField(id, F.foe.hp, hp);
            ctx.setField(id, F.foe.maxHp, hp);
          }
        }
        return id;
      }
      return undefined;
    };
    for (const w of p.waves) {
      const from = w.from * ctx.def.tickRate;
      if (tick < from || tick >= w.to * ctx.def.tickRate || (tick - from) % w.everyTicks !== 0) continue;
      for (let i = 0; i < w.count && count < p.maxFoes; i++) if (place(w.prefab, ctx.rng.int(0, 359), p.spawnDist + ctx.rng.int(0, p.spawnJitter), true) !== undefined) count += 1;
    }
    for (const e of p.events) {
      if (tick !== e.at * ctx.def.tickRate) continue;
      const turn = ctx.rng.int(0, 359);
      for (let i = 0; i < e.count; i++) {
        const id = place(e.prefab, e.ring ? turn + Math.floor((i * 360) / e.count) : turn, e.ring ? p.ringDist : p.spawnDist, !e.boss);
        if (id !== undefined && e.boss) ctx.addComponent(id, C.cam); // 카메라가 보스도 함께 잡는다 (camera.fit 이 둘 다 보이게 줌을 줄인다)
      }
      if (e.boss) v[V.bossName] = e.boss;
      v[V.banner] = e.text;
      v[V.bannerT] = p.bannerTicks;
      ctx.emit(p.alertEvent, h.id);
    }
  },
);

/** 능력치: 강화 레벨에서 최대 체력·등불 반지름을 정하고, 등불이 일렁인다. 쓰러지면 등불이 꺼져 간다 */
const stats = system(
  { perHeart: num("활력 한 단계마다 최대 체력"), lightBase: num(), perWick: num("등불 한 단계마다 반지름"), flicker: num("일렁임 px"), fadeTicks: num("쓰러진 뒤 등불이 꺼지는 틱") },
  "vars.maxHp·lightR 를 정하고 lantern 의 glow.r 을 맞춘다",
  (ctx, p) => {
    const v = vars(ctx.game);
    const max = v[V.baseHp] + v[V.pHeart] * p.perHeart;
    if (max > v[V.maxHp]) v[V.hp] += max - v[V.maxHp]; // 늘어난 만큼 채운다
    v[V.maxHp] = max;
    v[V.lightR] = p.lightBase + v[V.pWick] * p.perWick;
    const fade = v[V.dead] > 0 ? Math.max(0, 1 - v[V.dead] / p.fadeTicks) : 1;
    const wobble = Math.floor(ctx.game.sceneTick / 5) % 2 ? p.flicker : 0;
    for (const t of ctx.tables(C.lantern)) {
      const r = numCol(t, F.glow.r);
      if (r) for (let row = 0; row < t.ids.length; row++) r[row] = (v[V.lightR] + wobble) * fade;
    }
  },
);

export const systems: SystemRegistry = { setup, heroPace, foeAI, weapons, combat, loot, upgrades, cardMenu, iconPicture, heroSelect, suspendRun, leave, resumeRun, director, stats };
