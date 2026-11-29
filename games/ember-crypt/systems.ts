// Ember Crypt 전용 시스템: 주인공 조작(클릭 이동·근접 공격·스킬·물약), 몬스터 행동(추격·활·폭발·보스 소환), 전투 규칙(피해·죽음·전리품·경험치·승패), 효과 연출, 진행 저장 메뉴.
// 길찾기는 엔진 findPath, 활·보스 탄막은 shoot 모듈, 무적·깜빡임은 hurt 모듈. 수치·색·글은 전부 game.json 의 with·vars·프리팹.
import { core, fieldCol, numCol, type SystemTable } from "../../engine/sim/ecs.ts";
import { cosSin } from "../../engine/sim/math.ts";
import { emits, num, opt, ref, str, system } from "../../engine/sim/params.ts";
import { findPath, raycast, solidAt } from "../../engine/sim/tilemap.ts";
import type { Ctx, SystemRegistry, Vec } from "../../engine/sim/types.ts";
import { C, E, F, V, vars } from "./components.gen.ts";

const len = (x: number, y: number) => Math.sqrt(x * x + y * y);
const is = (t: SystemTable, tag: string) => t.components.includes(tag);

/** 주인공 한 명 (없으면 undefined) */
function heroOf(ctx: Ctx) {
  for (const t of ctx.tables(C.player)) if (t.ids.length) return { row: 0, id: t.ids[0], c: core(t) };
  return undefined;
}

/** look.angle 로 쓸 (dx, dy) 쪽 각도(도). atan2 대신 결정론 cosSin 으로 1도마다 가장 가까운 각도를 찾는다 */
function angleOf(dx: number, dy: number): number {
  let best = 0, score = -Infinity;
  for (let a = 0; a < 360; a++) {
    const [c, s] = cosSin(a);
    if (c * dx + s * dy > score) (score = c * dx + s * dy), (best = a);
  }
  return best;
}

/** 몬스터가 맞을 때의 연출 값 (heroControl·combat 의 with) */
interface Hit {
  popup: string;
  flash: number;
  stunTicks: number;
  struck: string;
}

/** 몬스터에게 피해: hp 를 깎고 숫자를 띄우고 하얗게 번쩍이며 from 반대쪽으로 밀린다 (보스·상자는 밀리지 않는다). 죽음은 combat 이 한 곳에서 처리 */
function damageFoe(ctx: Ctx, id: number, dmg: number, from: Vec, knock: number, hit: Hit) {
  const l = ctx.locate(id);
  if (!l || !ctx.alive(id)) return;
  const hp = numCol(l.t, F.foe.hp), stun = numCol(l.t, F.foe.stun), aggro = numCol(l.t, F.foe.aggro);
  if (!hp || !stun || !aggro) return;
  hp[l.row] -= dmg;
  aggro[l.row] = 1;
  ctx.setField(id, "flash.ticks", hit.flash);
  const c = core(l.t);
  if (!is(l.t, C.warden) && !is(l.t, C.chest) && knock > 0) {
    const dx = c.x[l.row] - from.x, dy = c.y[l.row] - from.y, d = len(dx, dy) || 1;
    c.vx[l.row] = (dx / d) * knock;
    c.vy[l.row] = (dy / d) * knock;
    stun[l.row] = hit.stunTicks;
  }
  const n = ctx.spawn(hit.popup, { pos: { x: c.x[l.row], y: c.y[l.row] - c.h[l.row] } });
  ctx.setField(n, "label.text", String(dmg));
  ctx.emit(hit.struck, id);
}

/** 주인공: 마우스를 누르고 있는 곳으로 길을 찾아 걷고, 몬스터를 누르면 다가가 벤다. 방향 키로 직접 걷기, attack 으로 가까운 적 베기,
 *  spin 휘둘러 베기(주변 전부), charge 돌진 베기(조준 쪽으로 무적 돌진), flame 불꽃 폭발(사방으로 불덩이), drink 물약 */
const heroControl = system(
  {
    speed: num(), reach: num(), radius: num(), maxNodes: num(), dmgSpread: num(), body: num(), pick: num(), swingTicks: num(), knock: num(), flash: num(), stunTicks: num(),
    whirlRadius: num(), whirlMult: num(), whirlKnock: num(), whirlCd: num(),
    dashSpeed: num(), dashTicks: num(), dashMult: num(), dashKnock: num(), dashHit: num(), dashCd: num(),
    novaCount: num(), novaSpeed: num(), novaMult: num(), novaCd: num(), heal: num(),
    slash: ref("prefab"), whirl: ref("prefab"), nova: ref("prefab"), bolt: ref("prefab"), popup: ref("prefab"),
    struckEvent: emits(), drinkEvent: emits(), whirlEvent: emits(), dashEvent: emits(), novaEvent: emits(), swingEvent: emits(),
  },
  "player 하나를 조작한다 (vel 만 정하고 moveAndCollide 가 옮긴다). body = 발(pos)에서 몸 가운데까지 px, pick = 누른 자리에서 적을 고르는 여유 px. " +
    "vars: hp·maxHp·atk·wPow·cd1~3·cdMax1~3·swing·dashT·dashX·dashY·dashN·destX·destY·moving·target·potions. 내는 이벤트: swing·whirl·dash·nova·drink·struck",
  (ctx, p) => {
    const v = vars(ctx.game);
    const h = heroOf(ctx);
    if (!h) return;
    const { c, row, id } = h;
    for (const k of [V.cd1, V.cd2, V.cd3, V.swing]) if (v[k] > 0) v[k] -= 1;
    // 쿨다운 막대(HUD)의 최대값은 기술 쿨다운 with 하나에서
    v[V.cdMax1] = p.whirlCd;
    v[V.cdMax2] = p.dashCd;
    v[V.cdMax3] = p.novaCd;
    const me = { x: c.x[row], y: c.y[row] };
    const body = { x: me.x, y: me.y - p.body };
    const hit: Hit = { popup: p.popup, flash: p.flash, stunTicks: p.stunTicks, struck: p.struckEvent };
    const dmg = () => Math.max(1, Math.floor((v[V.atk] + v[V.wPow]) * ctx.rng.range(1 - p.dmgSpread, 1 + p.dmgSpread)));
    const foes = ctx.rows(C.foe).map(({ t, row: r }) => ({ id: t.ids[r], x: core(t).x[r], y: core(t).y[r], w: core(t).w[r] })).filter((f) => ctx.alive(f.id));
    const near = (r: number) => foes.filter((f) => len(f.x - me.x, f.y - me.y) <= r + f.w / 2);
    const pointer = ctx.pointer;
    const nearest = foes.reduce<(typeof foes)[number] | undefined>((b, f) => (!b || len(f.x - me.x, f.y - me.y) < len(b.x - me.x, b.y - me.y) ? f : b), undefined);
    // 조준점(발 높이): 포인터, 없으면 가장 가까운 적, 그것도 없으면 바라보는 쪽
    const aim = pointer ? { x: pointer.x, y: pointer.y + p.body } : nearest ?? { x: me.x + (c.facing[row] ?? 1), y: me.y };

    if (ctx.pressed.has("drink") && v[V.potions] > 0 && v[V.hp] < v[V.maxHp]) {
      v[V.potions] -= 1;
      v[V.hp] = Math.min(v[V.maxHp], v[V.hp] + p.heal);
      ctx.emit(p.drinkEvent, id);
    }
    // 돌진 중: 정한 방향으로 곧게, 지나가며 닿는 적마다 한 번씩
    if (v[V.dashT] > 0) {
      v[V.dashT] -= 1;
      c.vx[row] = v[V.dashX] * p.dashSpeed;
      c.vy[row] = v[V.dashY] * p.dashSpeed;
      for (const f of near(p.dashHit)) {
        const l = ctx.locate(f.id), mark = l && numCol(l.t, F.foe.mark);
        if (!l || !mark || mark[l.row] === v[V.dashN]) continue;
        mark[l.row] = v[V.dashN];
        damageFoe(ctx, f.id, Math.floor(dmg() * p.dashMult), me, p.dashKnock, hit);
      }
      return;
    }
    if (ctx.pressed.has("spin") && v[V.cd1] === 0) {
      for (const f of near(p.whirlRadius)) damageFoe(ctx, f.id, Math.floor(dmg() * p.whirlMult), me, p.whirlKnock, hit);
      ctx.spawn(p.whirl, { pos: body });
      v[V.cd1] = p.whirlCd;
      v[V.swing] = p.swingTicks;
      ctx.emit(p.whirlEvent, id);
    }
    if (ctx.pressed.has("charge") && v[V.cd2] === 0) {
      const dx = aim.x - me.x, dy = aim.y - me.y, d = len(dx, dy);
      v[V.dashX] = d ? dx / d : (c.facing[row] ?? 1);
      v[V.dashY] = d ? dy / d : 0;
      v[V.dashT] = p.dashTicks;
      v[V.dashN] += 1;
      v[V.cd2] = p.dashCd;
      v[V.moving] = 0;
      v[V.target] = -1;
      ctx.setField(id, "pass.ticks", p.dashTicks + 1); // 돌진하는 동안은 몬스터·통을 뚫고 지나간다 (엔진 pass. 돌진은 다음 틱부터 dashTicks 틱이고 이번 틱 끝에 countdown 이 한 번 줄인다)
      ctx.emit(p.dashEvent, id);
      return;
    }
    if (ctx.pressed.has("flame") && v[V.cd3] === 0) {
      for (let i = 0; i < p.novaCount; i++) {
        const [cx, sy] = cosSin((i * 360) / p.novaCount);
        const b = ctx.spawn(p.bolt, { pos: body, vel: { x: cx * p.novaSpeed, y: sy * p.novaSpeed } });
        ctx.setField(b, F.bolt.dmg, Math.floor(dmg() * p.novaMult));
      }
      ctx.spawn(p.nova, { pos: body });
      v[V.cd3] = p.novaCd;
      ctx.emit(p.novaEvent, id);
    }

    // 마우스는 이 판에서 새로 누른 뒤부터 듣는다: 쉼터·타이틀 버튼을 누른 채 돌아오거나(메뉴가 click 을 끈다) 저장을 불러온 직후에 그 자리로 걸어가지 않게
    if (!ctx.input.has("move") || ctx.events(E.loaded).length > 0) v[V.click] = 0;
    else if (ctx.pressed.has("move")) v[V.click] = 1;
    // 걸을 곳: 방향 키가 이기고, 마우스를 누르고 있으면 그 자리(적 위면 그 적), attack 은 가까운 적
    const kx = (ctx.input.has("right") ? 1 : 0) - (ctx.input.has("left") ? 1 : 0);
    const ky = (ctx.input.has("down") ? 1 : 0) - (ctx.input.has("up") ? 1 : 0);
    if (kx || ky) {
      const d = len(kx, ky);
      c.vx[row] = (kx / d) * p.speed;
      c.vy[row] = (ky / d) * p.speed;
      v[V.moving] = 0;
      v[V.target] = -1;
      return;
    }
    if (v[V.click] === 1 && pointer) {
      const under = foes.find((f) => len(f.x - pointer.x, f.y - p.body - pointer.y) <= p.pick + f.w / 2);
      if (under) (v[V.target] = under.id), (v[V.moving] = 0);
      else if (ctx.pressed.has("move") || v[V.target] < 0) (v[V.destX] = aim.x), (v[V.destY] = aim.y), (v[V.moving] = 1), (v[V.target] = -1);
    }
    if (ctx.pressed.has("attack") && nearest && len(nearest.x - me.x, nearest.y - me.y) <= p.whirlRadius) v[V.target] = nearest.id;

    let goal: Vec | undefined;
    const target = foes.find((f) => f.id === v[V.target]);
    if (target) {
      if (len(target.x - me.x, target.y - me.y) - target.w / 2 <= p.reach) {
        c.vx[row] = c.vy[row] = 0;
        c.facing[row] = target.x < me.x ? -1 : 1;
        if (v[V.swing] === 0) {
          v[V.swing] = p.swingTicks;
          damageFoe(ctx, target.id, dmg(), me, p.knock, hit);
          const s = ctx.spawn(p.slash, { pos: { x: (me.x + target.x) / 2, y: (me.y + target.y) / 2 - p.body } });
          ctx.setField(s, F.look.angle, angleOf(target.x - me.x, target.y - me.y));
          ctx.emit(p.swingEvent, id);
        }
        return;
      }
      goal = { x: target.x, y: target.y };
    } else {
      v[V.target] = -1;
      if (v[V.moving]) goal = { x: v[V.destX], y: v[V.destY] };
    }
    // 길이 없으면(벽에 붙은 적·벽 안을 누름) 곧장 그쪽으로 걷고 벽은 moveAndCollide 가 막는다
    const far = goal && len(goal.x - me.x, goal.y - me.y) >= 1 ? goal : undefined;
    const path = far && (findPath(ctx.def, me, far, p.radius, p.maxNodes) ?? [far]);
    const n = path?.find((q) => len(q.x - me.x, q.y - me.y) >= 1);
    if (!n) {
      v[V.moving] = 0;
      c.vx[row] = c.vy[row] = 0;
      return;
    }
    const dx = n.x - me.x, dy = n.y - me.y, d = len(dx, dy);
    const sp = Math.min(p.speed, d * ctx.def.tickRate); // 마지막 걸음에 지나치지 않게
    c.vx[row] = (dx / d) * sp;
    c.vy[row] = (dy / d) * sp;
  },
);

/** 몬스터: 주인공이 보이는 거리(aggro)에 들어오면 깨어나 길을 찾아 쫓는다. 근접은 닿으면 foe.rate 틱마다 hit, 궁수(archer)는 활이 닿는 거리에서 멈추고 너무 가까우면 물러난다(활은 shoot),
 *  폭발 몹(bloater)은 붙으면 fuse 틱 뒤 터진다(blast 프리팹, 주변 몬스터도 다친다), 보스(warden)는 summonTicks 마다 부하 둘을 부른다. 서로 spacing 안으로 겹치지 않게 밀어낸다 */
const foeAI = system(
  {
    aggro: num(), radius: num(), body: num(), repath: num(), maxNodes: num(), tooClose: num(), fuse: num(), blastRadius: num(),
    summonTicks: num(), summonGap: num(), summon: ref("prefab"), blast: ref("prefab"), spacing: num(), push: num(), stunDrag: num(), blastEvent: emits(), summonEvent: emits(),
  },
  "foe 엔티티의 vel 을 정한다 (moveAndCollide 앞, chest 는 가만히). 근접 공격은 hit(a=player, b=foe), 터지면 blast(a=폭발)와 hit(a=player, b=폭발), 소환은 summon",
  (ctx, p) => {
    const h = heroOf(ctx);
    const hero = h && { x: h.c.x[h.row], y: h.c.y[h.row] };
    const all: { t: SystemTable; r: number }[] = [];
    for (const { t, row: r } of ctx.rows(C.foe)) {
      const id = t.ids[r];
      if (!ctx.alive(id)) continue;
      all.push({ t, r });
      const c = core(t);
      const col = (path: string) => numCol(t, path);
      const aggro = col(F.foe.aggro), stun = col(F.foe.stun), cd = col(F.foe.cd), fuse = col(F.foe.fuse), wx = col(F.foe.wx), wy = col(F.foe.wy), wt = col(F.foe.wt);
      const speed = col(F.foe.speed), reach = col(F.foe.reach), rate = col(F.foe.rate), summonT = col(F.foe.summonT), hp = col(F.foe.hp), maxHp = col(F.foe.maxHp);
      if (!aggro || !stun || !cd || !fuse || !wx || !wy || !wt || !speed || !reach || !rate || !summonT || !hp || !maxHp) continue;
      if (cd[r] > 0) cd[r] -= 1;
      if (is(t, C.chest) || !hero || !h) {
        c.vx[r] = c.vy[r] = 0;
        continue;
      }
      if (stun[r] > 0) {
        stun[r] -= 1;
        c.vx[r] *= p.stunDrag;
        c.vy[r] *= p.stunDrag;
        continue;
      }
      const me = { x: c.x[r], y: c.y[r] };
      const dx = hero.x - me.x, dy = hero.y - me.y, d = len(dx, dy);
      const sees = d < p.aggro && !raycast(ctx.def, { x: me.x, y: me.y - p.body }, { x: hero.x, y: hero.y - p.body });
      if (!aggro[r] && (sees || hp[r] < maxHp[r])) aggro[r] = 1;
      if (!aggro[r]) {
        c.vx[r] = c.vy[r] = 0;
        continue;
      }
      if (is(t, C.bloater) && (fuse[r] > 0 || d <= reach[r])) {
        c.vx[r] = c.vy[r] = 0;
        if (fuse[r] === 0) (fuse[r] = p.fuse), ctx.setField(id, "blink.ticks", p.fuse);
        else if (--fuse[r] === 0) {
          const b = ctx.spawn(p.blast, { pos: { x: me.x, y: me.y - p.body } });
          ctx.setField(b, F.blast.dmg, col(F.foe.dmg)?.[r] ?? 0);
          ctx.emit(p.blastEvent, b);
          if (d <= p.blastRadius) ctx.emit(E.hit, h.id, b);
          // 함께 휩쓸린 몬스터도 다친다 (연쇄 폭발)
          for (const o of ctx.rows(C.foe)) {
            const oid = o.t.ids[o.row];
            if (oid === id || !ctx.alive(oid) || len(core(o.t).x[o.row] - me.x, core(o.t).y[o.row] - me.y) > p.blastRadius) continue;
            const ohp = numCol(o.t, F.foe.hp), oag = numCol(o.t, F.foe.aggro);
            if (ohp) ohp[o.row] -= col(F.foe.dmg)?.[r] ?? 0;
            if (oag) oag[o.row] = 1;
          }
          ctx.destroy(id); // 스스로 터지면 처치가 아니다 (경험치·전리품·처치 수 없음)
        }
        continue;
      }
      if (is(t, C.warden) && ++summonT[r] >= p.summonTicks) {
        summonT[r] = 0;
        for (const side of [-1, 1]) {
          const s = ctx.spawn(p.summon, { pos: { x: me.x + side * p.summonGap, y: me.y } });
          ctx.setField(s, F.foe.aggro, 1);
        }
        ctx.emit(p.summonEvent, id);
      }
      if (is(t, C.archer) && sees && d <= reach[r]) {
        const back = d < p.tooClose ? speed[r] / (d || 1) : 0;
        c.vx[r] = -dx * back;
        c.vy[r] = -dy * back;
        c.facing[r] = dx < 0 ? -1 : 1;
        continue;
      }
      if (!is(t, C.archer) && d <= reach[r]) {
        c.vx[r] = c.vy[r] = 0;
        c.facing[r] = dx < 0 ? -1 : 1;
        if (cd[r] === 0) (cd[r] = rate[r]), ctx.emit(E.hit, h.id, id);
        continue;
      }
      // 쫓기: repath 틱마다 길을 다시 찾아 다음 꺾임점을 기억한다 (처음 틱은 몬스터 번호로 흩어 한 틱에 몰리지 않게)
      if (--wt[r] <= 0 || len(wx[r] - me.x, wy[r] - me.y) < 1) {
        wt[r] = p.repath + (id % p.repath);
        const n = findPath(ctx.def, me, hero, p.radius, p.maxNodes)?.[0] ?? hero;
        wx[r] = n.x;
        wy[r] = n.y;
      }
      const ex = wx[r] - me.x, ey = wy[r] - me.y, e = len(ex, ey) || 1;
      c.vx[r] = (ex / e) * speed[r];
      c.vy[r] = (ey / e) * speed[r];
    }
    // 서로 밀어내기 (한 덩어리로 겹치지 않게)
    for (let i = 0; i < all.length; i++)
      for (let j = i + 1; j < all.length; j++) {
        const a = core(all[i].t), b = core(all[j].t), ra = all[i].r, rb = all[j].r;
        const dx = b.x[rb] - a.x[ra], dy = b.y[rb] - a.y[ra], d = len(dx, dy);
        if (d >= p.spacing || d === 0) continue;
        const k = ((p.spacing - d) / d) * p.push;
        a.vx[ra] -= dx * k;
        a.vy[ra] -= dy * k;
        b.vx[rb] += dx * k;
        b.vy[rb] += dy * k;
      }
  },
);

/** 날아가는 화살이 날아가는 쪽을 보게 (look.angle) */
const orient = system({ tag: ref("component") }, "tag 엔티티의 look.angle 을 vel 방향(도)으로. 쏜 뒤 방향이 바뀌지 않으니 angle 이 0 일 때만 (0° 는 360 으로 적는다)", (ctx, p) => {
  for (const t of ctx.tables(p.tag)) {
    const c = core(t), a = numCol(t, F.look.angle);
    if (a) for (let r = 0; r < t.ids.length; r++) if (a[r] === 0 && (c.vx[r] || c.vy[r])) a[r] = angleOf(c.vx[r], c.vy[r]) || 360;
  }
});

/** 전투 규칙: 주인공 피해, 불덩이 맞음, 벽에 닿은 탄, 몬스터 죽음과 전리품, 줍기와 장비 바꾸기, 경험치·레벨, 보스 체력 막대, 승패 */
const combat = system(
  {
    hurt: ref("event"), burn: ref("event"), grab: ref("event"), exit: ref("event"),
    struckEvent: emits(), killEvent: emits(), equipEvent: emits(), pickupEvent: emits(), levelEvent: emits(), dieEvent: emits(),
    popup: ref("prefab"), portal: ref("prefab"), opened: ref("prefab"), coin: ref("prefab"), potion: ref("prefab"),
    burnKnock: num(), goldSpread: num(), gearSpread: num(), popupLift: num(), flash: num(), stunTicks: num(), scatter: num(), bossDrops: num(), potionMax: num(),
    goldChance: num(), potionChance: num(), gearChance: num(), magicChance: num(), rareChance: num(),
    gearBase: num(), gearPerLevel: num(), rarityBonus: num(), sellRate: num(), levelHp: num(), levelAtk: num(), levelXp: num(),
    weaponLabel: str(), armorLabel: str(), ringLabel: str(), goldLabel: str(), levelLabel: str(),
    hurtColor: str(), goldColor: str(), levelColor: str(), commonColor: str(), magicColor: str(), rareColor: str(),
  },
  "hurt(a=player, b=맞힌 것): max(1, b 의 dmg - (armor+aPow)/2) 만큼 hp (돌진 중엔 안 다친다) / burn(a=bolt, b=foe): 피해·bolt 삭제 / 벽 안의 missile·bolt 삭제 / " +
    "foe hp<=0: xp·kills·전리품(coin·potion·장비 프리팹 <weapon|armor|ring 그림 이름><등급>)·kill(a=foe)·삭제, chest 는 opened, warden 은 portal (깨어나면 cam 을 붙여 카메라가 함께 잡는다) / " +
    "grab(a=player, b=loot): 금화·물약, 장비는 power 가 지금보다 크면 끼우고(equip, 반지는 최대 체력) 아니면 판다 / xp>=xpNext: levelup / exit: 승리 / hp<=0: die·패배",
  (ctx, p) => {
    const v = vars(ctx.game);
    const h = heroOf(ctx);
    const hit: Hit = { popup: p.popup, flash: p.flash, stunTicks: p.stunTicks, struck: p.struckEvent };
    const rarityColors = [p.commonColor, p.magicColor, p.rareColor];
    const pop = (x: number, y: number, text: string, color: string) => {
      const n = ctx.spawn(p.popup, { pos: { x, y } });
      ctx.setField(n, "label.text", text);
      ctx.setField(n, "label.color", color);
    };
    const heroTop = () => (h ? { x: h.c.x[h.row], y: h.c.y[h.row] - p.popupLift } : { x: 0, y: 0 });
    for (const { a, b } of ctx.events(p.hurt)) {
      if (!h || v[V.dashT] > 0) continue;
      const e = ctx.get(b);
      const raw = Number(e?.components.missile?.dmg ?? e?.components.foe?.dmg ?? e?.components.blast?.dmg ?? 0);
      const dmg = Math.max(1, Math.round(raw - (v[V.armor] + v[V.aPow]) / 2));
      v[V.hp] = Math.max(0, v[V.hp] - dmg);
      pop(heroTop().x, heroTop().y, `-${dmg}`, p.hurtColor);
      if (e?.components.missile) ctx.destroy(b);
    }
    for (const { a, b } of ctx.events(p.burn)) {
      if (!ctx.alive(a)) continue;
      const e = ctx.get(a);
      damageFoe(ctx, b, Number(e?.components.bolt?.dmg ?? 0), e?.pos ?? { x: 0, y: 0 }, p.burnKnock, hit);
      ctx.destroy(a);
    }
    for (const tag of [C.missile, C.bolt])
      for (const t of ctx.tables(tag)) {
        const c = core(t);
        for (let r = 0; r < t.ids.length; r++) if (ctx.alive(t.ids[r]) && solidAt(ctx.def, c.x[r], c.y[r])) ctx.destroy(t.ids[r]);
      }
    // 죽음과 전리품
    let bossAwake = false;
    for (const { t, row: r } of ctx.rows(C.foe)) {
      const id = t.ids[r];
      if (!ctx.alive(id)) continue;
      const hp = numCol(t, F.foe.hp)?.[r] ?? 0, boss = is(t, C.warden), chest = is(t, C.chest);
      // 보스 체력 막대는 보스가 깨어난 뒤에만 (bossHp 0 이면 막대가 비어 보이지 않는다)
      if (boss && (numCol(t, F.foe.aggro)?.[r] ?? 0) > 0) {
        bossAwake = true;
        if (!is(t, C.cam)) ctx.addComponent(id, C.cam); // 깨어난 보스도 카메라가 함께 잡는다 (camera.fit 이 둘 다 보이게 줌을 줄인다)
        v[V.bossHp] = Math.max(0, hp);
        v[V.bossMax] = numCol(t, F.foe.maxHp)?.[r] ?? 1;
      }
      if (hp > 0) continue;
      const c = core(t), at = { x: c.x[r], y: c.y[r] };
      v[V.xp] += numCol(t, F.foe.xp)?.[r] ?? 0;
      if (!chest) v[V.kills] += 1;
      const gold = numCol(t, F.foe.gold)?.[r] ?? 0;
      const sure = boss || chest;
      const drops: string[] = [];
      if (gold > 0 && (sure || ctx.rng.next() < p.goldChance)) drops.push(p.coin);
      if (!chest && ctx.rng.next() < p.potionChance) drops.push(p.potion);
      for (let i = 0; i < (boss ? p.bossDrops : 1); i++) {
        if (!sure && ctx.rng.next() >= p.gearChance) continue;
        const roll = ctx.rng.next();
        const rarity = boss || roll < p.rareChance ? 2 : roll < p.rareChance + p.magicChance ? 1 : 0;
        drops.push([C.weapon, C.armor, C.ring][ctx.rng.int(0, 2)] + rarity);
      }
      drops.forEach((name, i) => {
        const [cx, sy] = cosSin((i * 360) / drops.length);
        const k = drops.length > 1 ? p.scatter : 0;
        // 벽 너머·벽 안으로 흩어지면 주울 수 없으니 그 자리에 둔다 (scatter 의 두 배까지 비어 있어야 흩는다)
        const open = !raycast(ctx.def, at, { x: at.x + cx * k * 2, y: at.y + sy * k * 2 });
        const n = ctx.spawn(name, { pos: open ? { x: at.x + cx * k, y: at.y + sy * k } : at });
        const loot = ctx.get(n)?.components.loot;
        if (name === p.coin) ctx.setField(n, F.loot.value, Math.max(1, Math.round(gold * ctx.rng.range(1 - p.goldSpread, 1 + p.goldSpread))));
        else if (name !== p.potion) {
          const power = Math.max(1, Math.round((p.gearBase + p.gearPerLevel * v[V.lvl]) * (1 + p.rarityBonus * Number(loot?.rarity ?? 0)) * ctx.rng.range(1 - p.gearSpread, 1 + p.gearSpread)));
          ctx.setField(n, F.loot.power, power);
          ctx.setField(n, F.loot.value, Math.round(power * p.sellRate));
        }
      });
      if (chest) ctx.spawn(p.opened, { at: id });
      if (boss) ctx.spawn(p.portal, { pos: at });
      ctx.emit(p.killEvent, id);
      ctx.destroy(id);
    }
    if (!bossAwake) v[V.bossHp] = 0;
    // 줍기
    for (const { b } of ctx.events(p.grab)) {
      if (!ctx.alive(b) || !h) continue;
      const e = ctx.get(b);
      if (!e) continue;
      const power = Number(e.components.loot?.power ?? 0), value = Number(e.components.loot?.value ?? 0), rarity = Number(e.components.loot?.rarity ?? 0);
      const { x, y } = heroTop();
      if (e.components.potion) {
        if (v[V.potions] >= p.potionMax) continue; // 가득 차면 두고 간다
        v[V.potions] += 1;
      } else if (e.components.coin) {
        v[V.gold] += value;
        pop(x, y, `+${value} ${p.goldLabel}`, p.goldColor);
      } else {
        const [pw, rr, label] = e.components.weapon ? [V.wPow, V.wRar, p.weaponLabel] : e.components.armor ? [V.aPow, V.aRar, p.armorLabel] : [V.rPow, V.rRar, p.ringLabel];
        if (power > v[pw]) {
          if (e.components.ring) (v[V.maxHp] += power - v[pw]), (v[V.hp] += power - v[pw]);
          v[pw] = power;
          v[rr] = rarity;
          pop(x, y, `${label} ${power}`, rarityColors[rarity]);
          ctx.emit(p.equipEvent, h.id);
        } else {
          v[V.gold] += value;
          pop(x, y, `+${value} ${p.goldLabel}`, p.goldColor);
        }
      }
      ctx.emit(p.pickupEvent, b);
      ctx.destroy(b);
    }
    while (v[V.xp] >= v[V.xpNext]) {
      v[V.xp] -= v[V.xpNext];
      v[V.lvl] += 1;
      v[V.xpNext] = Math.round(v[V.xpNext] * p.levelXp);
      v[V.maxHp] += p.levelHp;
      v[V.atk] += p.levelAtk;
      v[V.hp] = v[V.maxHp];
      if (h) pop(heroTop().x, heroTop().y, `${p.levelLabel} ${v[V.lvl]}`, p.levelColor), ctx.emit(p.levelEvent, h.id);
    }
    v[V.best] = Math.max(v[V.best], v[V.gold]);
    if (ctx.events(p.exit).length > 0) return void (ctx.game.status = "won");
    if (v[V.hp] <= 0) {
      if (h) ctx.emit(p.dieEvent, h.id), ctx.destroy(h.id);
      ctx.game.status = "lost";
    }
  },
);

/** 효과 그림: fx.grow 면 틱마다 커지고, 모두 수명이 끝나 갈수록 비친다 */
const fxFade = system({ grow: num(), fadeTicks: num() }, "fx 엔티티의 look.scale 을 fx.grow 가 1 이면 틱마다 grow 씩 키우고, lifespan.ticks 가 fadeTicks 아래면 look.alpha = 남은 틱/fadeTicks", (ctx, p) => {
  for (const t of ctx.tables(C.fx)) {
    const g = numCol(t, F.fx.grow), sc = numCol(t, F.look.scale), al = numCol(t, F.look.alpha), life = numCol(t, "lifespan.ticks");
    if (!g || !sc || !al || !life) continue;
    for (let r = 0; r < t.ids.length; r++) {
      if (g[r] > 0) sc[r] += p.grow;
      al[r] = Math.min(1, life[r] / p.fadeTicks);
    }
  }
});

/** 진행 저장 메뉴 (타이틀의 이어하기, 쉼터의 저장하기·불러오기): 슬롯 하나에 판 전체를 담고 꺼낸다 */
const saveSlot = system(
  { slot: num(), keep: opt(ref("event")), recall: ref("event"), text: str(), empty: str(), color: str(), dimColor: str() },
  "진행 저장 메뉴: keep 이벤트가 나면 지금 판을 slot 에 저장하며 이 화면을 내리고 (게임 화면으로 돌아온 판이 담긴다. 올린 씬에서만 적는다), recall 이벤트가 나면 slot 의 판을 불러온다. " +
    "슬롯 요약을 글 변수 slotInfo 에 쓴다: text 의 {이름} 을 저장된 판의 변수 값으로 채운 글, 빈 슬롯이면 empty. recall 버튼의 글자는 저장이 있으면 color, 없으면 dimColor. focus 뒤에 둔다",
  (ctx, p) => {
    const v = vars(ctx.game);
    const saved = ctx.game.saves[p.slot - 1];
    v[V.click] = 0; // 메뉴에서 누른 마우스는 게임 화면의 이동이 아니다 (heroControl)
    v[V.slotInfo] = saved ? p.text.replace(/\{(\w+)\}/g, (_, name: string) => String(saved[name] ?? "")) : p.empty;
    for (const t of ctx.tables("button", "label")) {
      const emit = fieldCol(t, "button.emit"), color = fieldCol(t, "label.color");
      if (emit && color) for (let r = 0; r < t.ids.length; r++) if (emit[r] === p.recall) color[r] = saved ? p.color : p.dimColor;
    }
    if (p.keep !== undefined && ctx.events(p.keep).length > 0) {
      v[V.notice] = 1;
      ctx.save(p.slot);
      ctx.pop();
    } else if (saved && ctx.events(p.recall).length > 0) ctx.load(p.slot);
  },
);

/** 저장·불러오기 알림: 주인공 머리 위에 글을 띄운다 */
const saveNotice = system(
  { popup: ref("prefab"), saved: str(), loaded: str(), color: str(), lift: num() },
  "주인공 위 lift px 에 popup 을 띄운다: 진행 저장을 불러온 판의 첫 틱(loaded 이벤트)이면 loaded 글, 아니고 notice 변수가 0 이 아니면(막 저장했다) saved 글. 띄우면 notice 를 0 으로",
  (ctx, p) => {
    const v = vars(ctx.game);
    const text = ctx.events(E.loaded).length > 0 ? p.loaded : v[V.notice] !== 0 ? p.saved : undefined;
    if (text === undefined) return;
    v[V.notice] = 0;
    const h = heroOf(ctx);
    if (!h) return;
    const n = ctx.spawn(p.popup, { pos: { x: h.c.x[h.row], y: h.c.y[h.row] - p.lift } });
    ctx.setField(n, "label.text", text);
    ctx.setField(n, "label.color", p.color);
  },
);

export const systems: SystemRegistry = { heroControl, foeAI, orient, combat, fxFade, saveSlot, saveNotice };
