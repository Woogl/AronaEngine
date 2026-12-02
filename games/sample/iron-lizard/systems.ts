// Iron Lizard 전용 시스템: 보스 단계와 게임 규칙(피해·처치와 사망 연출·한 방 사망과 리스폰·아이템·승패). 조작·순찰·밟기·사격·탄막·스폰은 기능 모듈, 수치는 game.json with.
import { core, fieldCol, numCol, type SystemTable } from "../../../engine/sim/ecs.ts";
import { arr, emits, num, ref, str, system } from "../../../engine/sim/params.ts";
import { clamp, cosSin } from "../../../engine/sim/math.ts";
import { resolvePrefab } from "../../../engine/sim/prefabs.ts";
import { solidAt } from "../../../engine/sim/tilemap.ts";
import type { SystemRegistry } from "../../../engine/sim/types.ts";
import { C, E, F, V, vars } from "./components.gen.ts";

/** 보스에 달린 포의 상태: 단계(fsm.state)는 phases 모듈이 보스에게 정하고, 포는 부모(parent.id) 보스의 상태를 따라간다 */
const gunPhase = system(
  { guns: ref("component") },
  "guns 엔티티의 fsm.state 를 부모(parent.id) 엔티티의 fsm.state 와 같게 (phases 뒤에 둔다)",
  (ctx, p) => {
    for (const g of ctx.rows(p.guns)) {
      const parent = numCol(g.t, "parent.id")?.[g.row];
      const pl = parent === undefined ? undefined : ctx.locate(parent);
      const state = pl && fieldCol(pl.t, "fsm.state")?.[pl.row];
      if (typeof state === "string") ctx.setFsm(g.t.ids[g.row], state);
    }
  },
);

/**
 * 메카 보스: 플레이어를 바라보고, 땅에서는 keepAway 거리를 두려 walkSpeed 로 다가가거나 물러난다 (집 자리에서 왼쪽으로 reach 안, 오른쪽으로는 안 감).
 * hopEveryTicks 마다 제자리에서 hopSpeed 로 쿵 뛰고, hotState(과열 단계)에서는 대신 leapEveryTicks 마다 leapSpeed 로 플레이어 쪽에 크게 뛰어든다
 * (leapTicks 동안 날아갈 가로 속도). 착지하면 quakeEvent 와 함께 발 양옆으로 wave 를 waveSpeed 로 내보낸다 (벽에 막히면 사라진다. 처음 떨어져 내릴 때 mech.air 2 는 물결 없이, 그 뒤 introTicks 동안은 쏘거나 뛰지 않는다).
 * 달린 포는 땅에 서 있고 버티는 시간이 지났을 때만 bossgun.ready=1 (shoot onlyIf).
 * hotState 에 처음 들어가면 overheatEvent. 포가 쏘면(cannon 이벤트) kickTicks 동안 쏘는 자세. 자세는 mech.pose (aim·fire·jump, 과열이면 hot_ 앞붙임) 를 animate 가 그림으로.
 */
const mech = system(
  { tag: ref("component"), walkSpeed: num(), keepAway: num(), introTicks: num(), reach: num(), hopEveryTicks: num(), hopSpeed: num(), leapEveryTicks: num(), leapSpeed: num(), leapTicks: num(), wave: ref("prefab"), waveSpeed: num(), kickTicks: num(), hotState: str(), quakeEvent: emits(), overheatEvent: emits() },
  "메카: 땅에서 keepAway 거리를 두고 걷기(집에서 왼쪽 reach 안) / hopEveryTicks 마다 제자리 쿵 (hotState 면 leapEveryTicks 마다 플레이어 쪽으로 큰 점프) / 착지하면 quakeEvent·양옆으로 wave / 처음 내려서면 물결 없이 introTicks 동안 쏘거나 뛰지 않음 / 포는 땅에 서 있을 때만 bossgun.ready=1 / 처음 hotState 면 overheatEvent / cannon 이벤트면 kickTicks 동안 fire 자세 / mech.pose = aim·fire·jump (과열이면 hot_)",
  (ctx, p) => {
    const pl = ctx.rows(C.player)[0];
    const px = pl ? core(pl.t).x[pl.row] : undefined;
    // 포의 부모(보스)가 쏘는 자세를 잡는다
    for (const { a } of ctx.events(E.cannon)) {
      const gun = ctx.locate(a);
      const boss = gun && numCol(gun.t, "parent.id")?.[gun.row];
      if (boss !== undefined) ctx.setField(boss, F.mech.kick, p.kickTicks);
    }
    const ready = new Map<number, number>(); // 보스 번호 → 포를 쏠 수 있는지
    for (const t of ctx.tables(p.tag)) {
      const c = core(t);
      const [home, timer, air, hot, kick] = [numCol(t, F.mech.home), numCol(t, F.mech.ticks), numCol(t, F.mech.air), numCol(t, F.mech.hot), numCol(t, F.mech.kick)];
      const state = fieldCol(t, "fsm.state"), pose = fieldCol(t, F.mech.pose);
      if (!home || !timer || !air || !hot || !kick || !state || !pose) continue;
      for (let r = 0; r < t.ids.length; r++) {
        const id = t.ids[r];
        if (home[r] === 0) home[r] = c.x[r]; // 처음 볼 때 집 자리를 기억한다
        const heated = state[r] === p.hotState;
        if (heated && !hot[r]) {
          hot[r] = 1;
          ctx.emit(p.overheatEvent, id);
        }
        if (kick[r] > 0) kick[r] -= 1;
        const [lo, hi] = [home[r] - p.reach, home[r]];
        if (px !== undefined) c.facing[r] = px < c.x[r] ? -1 : 1;
        if (air[r] && c.onGround[r]) {
          // 착지: 땅이 울리고 양옆 바닥으로 불꽃 물결. 처음 떨어져 내릴 때(air 2)는 땅만 울린다 (방에 막 들어온 플레이어에게 물결을 보내지 않는다)
          const arrival = air[r] === 2;
          air[r] = 0;
          c.vx[r] = 0;
          ctx.emit(p.quakeEvent, id);
          const y = c.y[r] + c.h[r] / 2 - (ctx.def.prefabs[p.wave]?.collider?.h ?? 0) / 2;
          if (arrival) timer[r] = -p.introTicks; // 내려선 뒤 introTicks 동안은 쏘거나 뛰지 않는다 (걷기는 한다)
          else for (const dir of [-1, 1]) ctx.spawn(p.wave, { pos: { x: c.x[r] + (dir * c.w[r]) / 2, y }, vel: { x: dir * p.waveSpeed, y: 0 }, facing: dir });
        } else if (c.onGround[r] && px !== undefined) {
          timer[r] += 1;
          if (timer[r] >= (heated ? p.leapEveryTicks : p.hopEveryTicks)) {
            timer[r] = 0;
            air[r] = 1;
            const target = clamp(px, lo, hi);
            c.vy[r] = -(heated ? p.leapSpeed : p.hopSpeed);
            c.vx[r] = heated ? (target - c.x[r]) / (p.leapTicks * ctx.dt) : 0;
          } else {
            const dx = px - c.x[r];
            const want = Math.abs(dx) > p.keepAway ? Math.sign(dx) : -Math.sign(dx);
            const next = c.x[r] + want * p.walkSpeed * ctx.dt;
            c.vx[r] = next < lo || next > hi ? 0 : want * p.walkSpeed;
          }
        }
        ready.set(id, !air[r] && timer[r] >= 0 ? 1 : 0);
        const now = !c.onGround[r] ? "jump" : kick[r] > 0 ? "fire" : "aim";
        pose[r] = heated ? `hot_${now}` : now;
      }
    }
    // 보스에 달린 포(bossgun)는 보스가 땅에 서 있고 등장 뒤 버티는 시간이 지났을 때만 쏜다 (bossgun.ready 를 shoot onlyIf 가 본다)
    for (const t of ctx.tables(C.bossgun)) {
      const [parent, on] = [numCol(t, "parent.id"), numCol(t, F.bossgun.ready)];
      if (parent && on) for (let r = 0; r < t.ids.length; r++) on[r] = ready.get(parent[r]) ?? 0;
    }
    // 불꽃 물결: 벽에 막혀 멈추면 사라진다
    for (const t of ctx.tables(C.wave)) {
      const c = core(t);
      for (let r = 0; r < t.ids.length; r++) if (c.vx[r] === 0) ctx.destroy(t.ids[r]);
    }
  },
);

/**
 * 규칙. strike(a=탄, b=적): 탄 삭제·피해 1 / stomp(b=적): 피해 stompDamage. 피해는 health.hp 를 줄이고 hitFlashTicks 동안 hitFlashColor 로 번쩍이며 (보스는 번쩍이지 않고, 공격 예고로 번쩍이는 중이면 덮지 않음), 보스면 bossHp(체력 막대)도 줄인다.
 * hp 가 0 이 되면 삭제·score 증가(그 자리에 scoreText 글의 scorePop, {n} = 점수)와 사망 연출: 병사(trooper)는 downEvent 와 함께 플레이어 반대쪽으로 쓰러지는 corpse,
 * 포탑은 killEvent·boom·turretWreck·scrap 파편, 보스는 killEvent·bossWreck(chainEveryTicks 틱마다 bossBoom 연쇄 폭발, 적 탄 삭제)·bossScore.
 * bossdown(bossWreck 의 fuse 가 다 탐)이면 승리. open(문에 다가감)이면 문의 fsm.state 를 open 으로.
 * 보스방 문(gate)은 플레이어가 지나가면 닫히고(lock) 오른쪽에서 가장 가까운 도착 자리(arrival)에 boss 를 만들고 bossHp·bossMax 를 그 hp 로 채우고 bossName 을 HUD 에 적으며, 그 뒤로 플레이어를 문 앞에서 막고, 닫혀 있는 동안 camZoom = roomZoom (아니면 1) 이고 카메라 목표(cam)를 방 한가운데로. 잔해(wreck)는 땅에 닿으면 멈추고, 사라지기 fadeTicks 전부터 깜빡인다.
 * hit(적 탄·폭발·물결·적 몸통에 닿음): 한 방에 쓰러진다. life.safe(리스폰 무적)가 남아 있으면 무시. lives-1·dieEvent, 맞힌 것이 적 탄이면 삭제, 플레이어를 지우고 그 자리에 fallen(쓰러지는 몸, 카메라가 따라감)을
 *   뒤로 knockback 만큼 튕겨 만든다 (몸은 fallTurn 도씩 뒤로 넘어가고 땅에 닿으면 멈춘다). fallen 의 fuse 가 다 타면(revive) lives 가 남았으면 그 자리에 player 를 새로 (무기는 권총부터)
 *   safeTicks 동안 무적·깜빡임으로 되살리고, 없으면 패배 (보스 잔해가 타는 중이면 제외).
 * blast(수류탄 신관이 다 탐): 그 자리에 explosion (닿으면 hit). 수류탄은 착지하면 멈춘다.
 * 폭탄(frag, 플레이어가 던짐): 땅·벽에 닿거나 적에 닿으면(fraghit) 그 자리에서 fragBoom·fragEvent 와 함께 터져 fragRadius px 안(몸 상자까지 거리)의 적 모두에게 fragDamage. 던질 때(toss)마다 gun.bombs-1,
 *   bombup(B 상자): gun.bombs+bombBox (bombMax 까지). 전차를 타고 내릴 때 폭탄 수는 이어지고, 되살아나면 player 프리팹의 수부터. vars.bombs 는 HUD.
 * HUD: weapon = 지금 무기 이름 (tankName·heavyName·spreadName 의 {n} 은 남은 탄·pistolName).
 * powerup(A): 상자 삭제·gun.ammo(기관총 탄약)=heavyAmmo·부채꼴 끝, 쏠 때(burst)마다 1발. spreadup(F): gun.fanAmmo=spreadAmmo·기관총 끝, 쏠 때(fan)마다 1.
 * 둘 다 0 이면 권총 (gun.special = 둘의 합을 권총 skipIf 가 본다). vars.ammo 에 지금 무기의 남은 탄 / heal: 상자 삭제·lives+1 (maxLives 까지). best = max(best, score).
 */
const rules = system(
  {
    boom: ref("prefab"),
    boss: ref("prefab"),
    bossName: str(),
    pistolName: str(),
    heavyName: str(),
    spreadName: str(),
    tankName: str(),
    roomZoom: num(),
    killEvent: emits(),
    bossBoom: ref("prefab"),
    stompDamage: num(),
    killScore: num(),
    bossScore: num(),
    hitFlashTicks: num(),
    hitFlashColor: str(),
    scorePop: ref("prefab"),
    scoreText: str(),
    heavyAmmo: num(),
    spreadAmmo: num(),
    drops: arr(ref("prefab")),
    maxLives: num(),
    player: ref("prefab"),
    fallen: ref("prefab"),
    safeTicks: num(),
    fallTurn: num(),
    dieEvent: emits(),
    tank: ref("prefab"),
    parked: ref("prefab"),
    exitHold: ref("action"),
    exitPress: ref("action"),
    ejectSpeed: num(),
    ejectBack: num(),
    boardCoolTicks: num(),
    tankSafeTicks: num(),
    boardEvent: emits(),
    wreckEvent: emits(),
    corpse: ref("prefab"),
    explosion: ref("prefab"),
    turretWreck: ref("prefab"),
    bossWreck: ref("prefab"),
    scrap: arr(ref("prefab")),
    scrapCount: num(),
    scrapSpeed: num(),
    knockback: num(),
    knockbackLift: num(),
    explosionRise: num(),
    fadeTicks: num(),
    chainEveryTicks: num(),
    downEvent: emits(),
    chainEvent: emits(),
    fragBoom: ref("prefab"),
    fragRadius: num(),
    fragDamage: num(),
    fragEvent: emits(),
    bombBox: num(),
    bombMax: num(),
  },
  "strike: 탄 삭제·적 hp-1 / stomp: 적 hp-stompDamage (보스면 bossHp 도), 살아 있으면 hitFlashTicks 동안 hitFlashColor (보스·예고 중 제외) → hp 0 이면 score·scorePop(scoreText) 과 사망 연출 (볼트봇 corpse·downEvent / 포탑 boom·turretWreck·scrap·killEvent / 보스 bossWreck 연쇄 폭발·killEvent) / bossdown: 승리 / open: 문 fsm.state=open / gate 를 지나가면 lock·가까운 arrival 자리에 boss·체력 막대 채움, 문 앞에서 막고 camZoom=roomZoom·cam 을 방 가운데로 / blast: explosion 생성, 수류탄은 착지하면 멈춤 / 잔해는 착지하면 멈추고 fadeTicks 전부터 깜빡임 / hit: life.safe 가 0 이면 한 방에 lives-1·dieEvent·맞힌 적 탄 삭제·플레이어 대신 뒤로 넘어가는 fallen / revive(fallen 의 fuse 끝): lives 가 남았으면 그 자리에 새 player (권총, safeTicks 무적·깜빡임), 없으면 패배 (보스 잔해가 타는 중이면 제외) / powerup: gun.ammo=heavyAmmo (기관총 탄약, burst 마다 -1, vars.ammo 로 표시) / spreadup: gun.fanAmmo=spreadAmmo (부채꼴, fan 마다 -1, 기관총 끝) / heal: lives+1 (maxLives 까지) / 폭탄(frag): 땅·벽·적에 닿으면 fragBoom·fragEvent, 터진 자리 fragRadius 안 적 모두 hp-fragDamage. toss 마다 gun.bombs-1, bombup: gun.bombs+bombBox (bombMax 까지) / weapon=지금 무기 이름 (HUD), bombs=남은 폭탄 / best=max(best,score)",
  (ctx, p) => {
    const v = vars(ctx.game);
    const damage = (id: number | undefined, d: number) => {
      if (id === undefined || !ctx.alive(id)) return;
      const l = ctx.locate(id);
      const hp = l && numCol(l.t, F.health.hp);
      if (!l || !hp) return;
      const boss = l.t.components.includes(C.boss);
      const dealt = Math.min(d, hp[l.row]);
      hp[l.row] -= dealt;
      if (boss) v[V.bossHp] -= dealt;
      // 맞으면 잠깐 hitFlashColor 로 번쩍인다. 큰 보스는 계속 맞으면 그 색만 보이니 불꽃만, 다른 번쩍임(공격 예고)이 켜져 있으면 덮지 않는다
      if (hp[l.row] > 0) {
        const lit = (numCol(l.t, F.flash.ticks)?.[l.row] ?? 0) > 0 && fieldCol(l.t, F.flash.color)?.[l.row] !== p.hitFlashColor;
        if (!boss && !lit) {
          ctx.setField(id, F.flash.ticks, p.hitFlashTicks);
          ctx.setField(id, F.flash.color, p.hitFlashColor);
        }
        return;
      }
      const c = core(l.t);
      // 쓰러뜨린 자리에 얻은 점수가 떠오른다
      ctx.setField(ctx.spawn(p.scorePop, { pos: { x: c.x[l.row], y: c.y[l.row] - c.h[l.row] / 2 } }), F.label.text, p.scoreText.replace("{n}", String(boss ? p.bossScore : p.killScore)));
      // 플레이어 반대쪽으로 넘어간다 (잔해는 플레이어를 바라본다)
      const pl = ctx.rows(C.player)[0];
      const away = pl && core(pl.t).x[pl.row] > c.x[l.row] ? -1 : 1;
      v[V.score] += boss ? p.bossScore : p.killScore;
      if (boss) {
        // 보스: 잔해가 연쇄 폭발하다가 bossdown 에 승리. 화면의 적 탄은 지운다
        ctx.emit(p.killEvent, id);
        ctx.spawn(p.bossWreck, { at: id, facing: c.facing[l.row] || -1 });
        for (const t of ctx.tables(C.bullet)) for (const b of t.ids) ctx.destroy(b);
      } else if (l.t.components.includes(C.trooper)) {
        // 병사: 총에 맞아 뒤로 튕기며 쓰러진다 (폭발 없음)
        ctx.emit(p.downEvent, id);
        ctx.spawn(p.corpse, { at: id, facing: -away, vel: { x: away * p.knockback, y: -p.knockback * p.knockbackLift } });
      } else {
        // 보너스 운반기: 터지며 아이템 하나 (drops 중 무작위)
        if (l.t.components.includes(C.carrier)) ctx.spawn(p.drops[ctx.rng.int(0, p.drops.length - 1)], { at: id });
        // 포탑·비행 로봇·운반기: 폭발하며 고철을 흩뿌리고 잔해가 남는다
        ctx.emit(p.killEvent, id);
        ctx.spawn(p.boom, { at: id });
        ctx.spawn(p.turretWreck, { at: id });
        for (let i = 0; i < p.scrapCount; i++)
          ctx.spawn(p.scrap[i % p.scrap.length], { at: id, vel: { x: ctx.rng.range(-p.scrapSpeed, p.scrapSpeed), y: -ctx.rng.range(p.scrapSpeed, p.scrapSpeed * 2) } });
      }
      ctx.destroy(id);
    };
    for (const { a, b } of ctx.events(E.strike)) {
      if (!ctx.alive(a)) continue; // 한 발은 한 번만 맞는다
      const shot = ctx.locate(a);
      const power = (shot && numCol(shot.t, F.cannonball.power)?.[shot.row]) || 1;
      if (power > 1) ctx.spawn(p.boom, { at: a }); // 전차 포탄(cannonball)은 power 만큼 맞히고 그 자리에서 터진다
      ctx.destroy(a);
      damage(b, power);
    }
    for (const { b } of ctx.events(E.stomp)) damage(b, p.stompDamage);
    // 전차에서 병사를 꺼낸다: 전차 뒤 ejectBack px 에서 위로 ejectSpeed 로 튀어 나오고 (다시 바로 닿지 않게) 무기 탄약은 전차가 맡아 둔 것을 돌려받는다
    const eject = (l: { t: SystemTable; row: number }) => {
      const c = core(l.t);
      const face = c.facing[l.row] || 1;
      const box = resolvePrefab(ctx.def, p.player)?.collider;
      const [w, h] = [Number(box?.w ?? 0), Number(box?.h ?? 0)];
      // 뒤가 벽이면 앞으로, 둘 다 막혔으면 전차 위로 (병사 몸이 들어갈 자리: 몸의 네 귀퉁이가 solid 가 아닌 곳)
      const feet = c.y[l.row] + c.h[l.row] / 2 - h / 2;
      const free = (x: number, y: number) => [-1, 1].every((sx) => [-1, 1].every((sy) => !solidAt(ctx.def, x + (sx * w) / 2, y + (sy * (h - 2)) / 2)));
      const side = (dir: number) => c.x[l.row] + dir * (c.w[l.row] / 2 + w / 2 + p.ejectBack);
      const pos = free(side(-face), feet) ? { x: side(-face), y: feet } : free(side(face), feet) ? { x: side(face), y: feet } : { x: c.x[l.row], y: c.y[l.row] - c.h[l.row] / 2 - h / 2 };
      const id = ctx.spawn(p.player, { pos, vel: { y: -p.ejectSpeed }, facing: face });
      ctx.setField(id, F.gun.ammo, numCol(l.t, F.gun.ammo)?.[l.row] ?? 0);
      ctx.setField(id, F.gun.fanAmmo, numCol(l.t, F.gun.fanAmmo)?.[l.row] ?? 0);
      ctx.setField(id, F.gun.bombs, numCol(l.t, F.gun.bombs)?.[l.row] ?? 0);
      const safe = numCol(l.t, F.life.safe)?.[l.row] ?? 0; // 남은 무적은 이어진다
      ctx.setField(id, F.life.safe, safe);
      ctx.setField(id, F.blink.ticks, safe);
      return id;
    };
    // 폭탄 수: 던질 때(toss) -1, B 상자(bombup) +bombBox. 같은 틱에 전차에 타도 줄어든 수가 넘어가게 타기보다 먼저
    for (const { a } of ctx.events(E.toss)) {
      const l = ctx.locate(a);
      const bombs = l && numCol(l.t, F.gun.bombs);
      if (l && bombs) bombs[l.row] = Math.max(0, bombs[l.row] - 1);
    }
    for (const { a, b } of ctx.events(E.bombup)) {
      if (!ctx.alive(b)) continue;
      ctx.destroy(b);
      const l = ctx.locate(a);
      const bombs = l && numCol(l.t, F.gun.bombs);
      if (l && bombs) bombs[l.row] = Math.min(p.bombMax, bombs[l.row] + p.bombBox);
    }
    // 타기: 병사가 세워 둔 전차(vehicle, cool 이 0)에 닿으면 올라타 조종한다 (병사의 탄약은 전차가 맡는다)
    for (const { a, b } of ctx.events(E.board)) {
      const ls = ctx.alive(a) ? ctx.locate(a) : undefined;
      const lv = ctx.alive(b) ? ctx.locate(b) : undefined;
      if (!ls || !lv || (numCol(lv.t, F.vehicle.cool)?.[lv.row] ?? 0) > 0) continue;
      const id = ctx.spawn(p.tank, { at: b, facing: core(ls.t).facing[ls.row] || 1 });
      ctx.setField(id, F.tank.hp, numCol(lv.t, F.vehicle.hp)?.[lv.row] ?? 0);
      ctx.setField(id, F.gun.ammo, numCol(ls.t, F.gun.ammo)?.[ls.row] ?? 0);
      ctx.setField(id, F.gun.fanAmmo, numCol(ls.t, F.gun.fanAmmo)?.[ls.row] ?? 0);
      ctx.setField(id, F.gun.bombs, numCol(ls.t, F.gun.bombs)?.[ls.row] ?? 0);
      const safe = numCol(ls.t, F.life.safe)?.[ls.row] ?? 0; // 리스폰 무적은 전차로 이어진다
      ctx.setField(id, F.life.safe, safe);
      ctx.setField(id, F.blink.ticks, safe);
      ctx.emit(p.boardEvent, id);
      ctx.destroy(a);
      ctx.destroy(b);
    }
    // 내리기: exitHold 를 누른 채 exitPress. 전차는 그 자리에 남아 (장갑 그대로) boardCoolTicks 뒤에 다시 탈 수 있다
    if (ctx.input.has(p.exitHold) && ctx.pressed.has(p.exitPress))
      for (const { t, row } of ctx.rows(C.tank)) {
        const id = t.ids[row];
        if (!ctx.alive(id)) continue;
        const parked = ctx.spawn(p.parked, { at: id });
        ctx.setField(parked, F.vehicle.hp, numCol(t, F.tank.hp)?.[row] ?? 0);
        ctx.setField(parked, F.vehicle.cool, p.boardCoolTicks);
        eject({ t, row });
        ctx.destroy(id);
      }
    // 한 방에 쓰러진다: 플레이어 대신 뒤로 넘어가는 몸(fallen)이 남고, 카메라는 그 몸을 따라간다
    for (const { a, b } of ctx.events(E.hit)) {
      const l = ctx.alive(a) ? ctx.locate(a) : undefined;
      if (!l || !l.t.components.includes(C.player) || (numCol(l.t, F.life.safe)?.[l.row] ?? 0) > 0) continue;
      const lb = ctx.locate(b);
      if (lb && lb.t.components.includes(C.bullet)) ctx.destroy(b);
      const armor = numCol(l.t, F.tank.hp);
      if (armor) {
        // 전차는 목숨 대신 장갑이 깎이고 잠깐 무적. 장갑이 다 깨지면 터지며 병사가 튕겨 나온다 (목숨은 그대로, 리스폰 무적)
        armor[l.row] -= 1;
        ctx.setField(a, F.life.safe, p.tankSafeTicks);
        ctx.setField(a, F.blink.ticks, p.tankSafeTicks);
        if (armor[l.row] > 0) continue;
        ctx.emit(p.wreckEvent, a);
        ctx.spawn(p.bossBoom, { at: a });
        const id = eject(l);
        ctx.setField(id, F.life.safe, p.safeTicks);
        ctx.setField(id, F.blink.ticks, p.safeTicks);
        ctx.destroy(a);
        continue;
      }
      v[V.lives] -= 1;
      ctx.emit(p.dieEvent, a, b);
      const face = core(l.t).facing[l.row] || 1;
      ctx.spawn(p.fallen, { at: a, facing: face, vel: { x: -face * p.knockback, y: -p.knockback * p.knockbackLift } });
      ctx.destroy(a);
    }
    // 쓰러지는 몸: 뒤로 넘어가며 (fallTurn 도씩 눕는다) 땅에 닿으면 멈춘다
    for (const t of ctx.tables(C.fallen)) {
      const c = core(t);
      const angle = numCol(t, "look.angle");
      for (let r = 0; r < t.ids.length; r++) {
        if (c.onGround[r]) c.vx[r] = 0;
        const lie = -(c.facing[r] || 1) * 90;
        if (angle) angle[r] = Math.abs(lie - angle[r]) <= p.fallTurn ? lie : angle[r] + Math.sign(lie - angle[r]) * p.fallTurn;
      }
    }
    // 되살아나기: 목숨이 남았으면 쓰러진 자리에서 권총을 든 새 플레이어가 일어나 safeTicks 동안 무적으로 깜빡인다
    let gameOver = false;
    for (const { a } of ctx.events(E.revive)) {
      const l = ctx.alive(a) ? ctx.locate(a) : undefined;
      if (!l) continue;
      if (v[V.lives] <= 0) {
        gameOver = true;
        continue;
      }
      const c = core(l.t);
      const h = Number(resolvePrefab(ctx.def, p.player)?.collider?.h ?? c.h[l.row]); // extends 로 물려받은 몸 크기
      const id = ctx.spawn(p.player, { pos: { x: c.x[l.row], y: c.y[l.row] + c.h[l.row] / 2 - h / 2 }, facing: c.facing[l.row] || 1 });
      ctx.setField(id, F.life.safe, p.safeTicks);
      ctx.setField(id, F.blink.ticks, p.safeTicks);
      ctx.destroy(a);
    }
    for (const { a, b } of ctx.events(E.powerup)) {
      if (!ctx.alive(b)) continue;
      ctx.destroy(b);
      const l = ctx.locate(a);
      const power = l && numCol(l.t, F.gun.ammo);
      if (l && power) power[l.row] = p.heavyAmmo;
      const spread = l && numCol(l.t, F.gun.fanAmmo);
      if (l && spread) spread[l.row] = 0; // 무기는 하나만: 기관총을 먹으면 부채꼴은 끝
    }
    for (const { b } of ctx.events(E.heal)) {
      if (!ctx.alive(b)) continue;
      ctx.destroy(b);
      v[V.lives] = Math.min(p.maxLives, v[V.lives] + 1);
    }
    // 보스 잔해: chainEveryTicks 틱마다 몸 위 무작위 자리에서 폭발, 다 타면(bossdown) 승리
    for (const { t, row } of ctx.rows(C.bosswreck)) {
      if (ctx.game.sceneTick % p.chainEveryTicks !== 0) continue;
      const c = core(t);
      ctx.spawn(p.bossBoom, { pos: { x: c.x[row] + ctx.rng.range(-c.w[row] / 2, c.w[row] / 2), y: c.y[row] + ctx.rng.range(-c.h[row] / 2, c.h[row] / 2) } });
      ctx.emit(p.chainEvent, t.ids[row]);
    }
    if (ctx.events(E.bossdown).length) ctx.game.status = "won";
    // 문: 닫혀 있을 때(shut) 플레이어가 다가오면(open) 열린다 (그림은 animate 가 fsm.state 로. 잠긴 보스방 문은 다시 열리지 않는다)
    for (const { b } of ctx.events(E.open)) {
      const door = ctx.locate(b);
      if (door && fieldCol(door.t, "fsm.state")?.[door.row] === "shut") ctx.setFsm(b, "open");
    }
    // 보스방 문은 플레이어가 지나가면 등 뒤에서 닫히고(lock) 그 뒤로는 문 앞에서 막는다. 닫혀 있는 동안 카메라를 roomZoom 으로 당겨 방 전체를 보인다
    // 문은 한 번에 하나만 잠긴다고 보지 않는다: 잠긴 문마다 그 문 오른쪽에서 가장 가까운 도착 자리에 보스가 오고, 카메라는 잠긴 문 하나(먼저 잠긴 것)를 비춘다
    const ts = ctx.def.tilemap?.tileSize ?? 0;
    let room: number | undefined; // 잠긴 방의 왼쪽 끝 (문 칸의 오른쪽 끝)
    for (const { t, row } of ctx.rows(C.gate)) {
      const edge = core(t).x[row] + ts / 2; // 문 칸의 오른쪽 끝
      const state = fieldCol(t, "fsm.state")?.[row];
      if (state === "lock") room ??= edge; // 쓰러져 플레이어가 없는 동안에도 방 연출(카메라)은 그대로
      const pl = ctx.rows(C.player)[0];
      if (!pl) continue;
      const c = core(pl.t);
      const left = edge + c.w[pl.row] / 2;
      if (state === "open" && c.x[pl.row] > left + c.w[pl.row]) {
        // 문이 닫히면 보스가 도착 자리(arrival)에 떨어져 내린다 (그 전에는 없어서 벽 너머로 쏘지 않는다). 체력 막대는 그 보스의 hp 로 채운다
        ctx.setFsm(t.ids[row], "lock");
        let near: { id: number; x: number } | undefined;
        for (const at of ctx.rows(C.arrival)) {
          const x = core(at.t).x[at.row];
          if (x > edge && (!near || x < near.x)) near = { id: at.t.ids[at.row], x };
        }
        if (near) {
          ctx.spawn(p.boss, { at: near.id });
          ctx.destroy(near.id);
          v[V.bossHp] = v[V.bossMax] = Number(ctx.def.prefabs[p.boss]?.components?.health?.hp ?? 0);
          v[V.bossName] = p.bossName;
        }
      }
      if (state === "lock" && c.x[pl.row] < left) [c.x[pl.row], c.vx[pl.row]] = [left, Math.max(0, c.vx[pl.row])];
    }
    v[V.camZoom] = room === undefined ? 1 : p.roomZoom;
    // 카메라는 플레이어에 달린 cam 을 따라간다. 문이 잠겨 있으면 cam 을 방 한가운데(문 끝 + 당긴 화면 너비의 반)에 두어 방 전체를 비춘다 (앞보기 없음)
    if (room !== undefined)
      for (const cr of ctx.rows(C.cam)) {
        const c = core(cr.t);
        c.x[cr.row] = room + (ctx.def.view?.width ?? ctx.def.world.width) / p.roomZoom / 2;
        c.facing[cr.row] = 0;
      }
    // 전차 포탄: 땅이나 벽에 닿으면 그 자리에서 터진다
    for (const t of ctx.tables(C.cannonball)) {
      const c = core(t);
      for (let r = 0; r < t.ids.length; r++)
        if (ctx.alive(t.ids[r]) && (c.onGround[r] || c.vx[r] === 0)) {
          ctx.spawn(p.boom, { at: t.ids[r] });
          ctx.destroy(t.ids[r]);
        }
    }
    // 폭탄: 땅·벽에 닿거나 적에 닿으면 터져 fragRadius 안의 적 모두에게 fragDamage (플레이어는 다치지 않는다)
    const blow = new Set<number>();
    for (const t of ctx.tables(C.frag)) {
      const c = core(t);
      for (let r = 0; r < t.ids.length; r++) if (c.onGround[r] || c.vx[r] === 0) blow.add(t.ids[r]);
    }
    for (const { a } of ctx.events(E.fraghit)) blow.add(a);
    for (const id of blow) {
      const l = ctx.alive(id) ? ctx.locate(id) : undefined;
      if (!l) continue;
      const [x, y] = [core(l.t).x[l.row], core(l.t).y[l.row]];
      ctx.spawn(p.fragBoom, { at: id });
      ctx.emit(p.fragEvent, id);
      ctx.destroy(id);
      const hurt: number[] = [];
      for (const t of ctx.tables(C.enemy)) {
        const c = core(t);
        for (let r = 0; r < t.ids.length; r++) {
          const dx = Math.max(0, Math.abs(c.x[r] - x) - c.w[r] / 2), dy = Math.max(0, Math.abs(c.y[r] - y) - c.h[r] / 2);
          if (dx * dx + dy * dy <= p.fragRadius * p.fragRadius) hurt.push(t.ids[r]);
        }
      }
      for (const e of hurt) damage(e, p.fragDamage);
    }
    // 수류탄: 땅에 닿으면 구르지 않고 멈춘다. 신관이 다 타면(blast) 그 자리에 폭발 (폭발에 닿으면 피격)
    for (const t of ctx.tables(C.grenade)) {
      const c = core(t);
      for (let r = 0; r < t.ids.length; r++) if (c.onGround[r]) c.vx[r] = 0;
    }
    for (const { x, y } of ctx.events(E.blast)) if (x !== undefined && y !== undefined) ctx.spawn(p.explosion, { pos: { x, y: y - p.explosionRise } });
    // 쓰러진 잔해는 땅에 닿으면 멈추고 (미끄러지지 않게), 사라지기 fadeTicks 전부터 깜빡인다
    for (const t of ctx.tables(C.wreck)) {
      const c = core(t);
      const fuse = numCol(t, F.fuse.ticks);
      for (let r = 0; r < t.ids.length; r++) {
        if (c.onGround[r]) c.vx[r] = 0;
        if (fuse && fuse[r] <= p.fadeTicks && fuse[r] > 0) ctx.setField(t.ids[r], F.blink.ticks, fuse[r]);
      }
    }
    // F 상자: 부채꼴 3갈래 spreadAmmo 번 (기관총은 끝), 쏠 때(fan)마다 하나씩
    for (const { a, b } of ctx.events(E.spreadup)) {
      if (!ctx.alive(b)) continue;
      ctx.destroy(b);
      const l = ctx.locate(a);
      const spread = l && numCol(l.t, F.gun.fanAmmo);
      const ammo = l && numCol(l.t, F.gun.ammo);
      if (l && spread && ammo) [spread[l.row], ammo[l.row]] = [p.spreadAmmo, 0];
    }
    for (const { a } of ctx.events(E.fan)) {
      const l = ctx.locate(a);
      const spread = l && numCol(l.t, F.gun.fanAmmo);
      if (l && spread) spread[l.row] = Math.max(0, spread[l.row] - 1);
    }
    // 기관총 탄약: 쏠 때(burst)마다 한 발
    for (const { a } of ctx.events(E.burst)) {
      const l = ctx.locate(a);
      const ammo = l && numCol(l.t, F.gun.ammo);
      if (l && ammo) ammo[l.row] = Math.max(0, ammo[l.row] - 1);
    }
    const pl = ctx.rows(C.player)[0];
    // 권총은 특수 무기 탄이 남아 있지 않을 때만 (gun.special = 기관총 + 부채꼴 탄)
    for (const t of ctx.tables(C.player)) {
      const [ammo, spread, special] = [numCol(t, F.gun.ammo), numCol(t, F.gun.fanAmmo), numCol(t, F.gun.special)];
      if (ammo && spread && special) for (let r = 0; r < t.ids.length; r++) special[r] = ammo[r] + spread[r];
    }
    v[V.ammo] = pl ? (numCol(pl.t, F.gun.special)?.[pl.row] ?? 0) : 0;
    // HUD 의 무기 이름: 전차 / 기관총·확산탄 (남은 탄 {n}) / 권총
    const heavy = pl ? (numCol(pl.t, F.gun.ammo)?.[pl.row] ?? 0) : 0;
    v[V.weapon] = pl?.t.components.includes(C.tank) ? p.tankName : heavy > 0 ? p.heavyName.replace("{n}", String(heavy)) : v[V.ammo] > 0 ? p.spreadName.replace("{n}", String(v[V.ammo])) : p.pistolName;
    v[V.bombs] = pl ? (numCol(pl.t, F.gun.bombs)?.[pl.row] ?? 0) : 0;
    v[V.tankHp] = 0; // 타고 있는 전차의 장갑 (HUD)
    for (const { t, row } of ctx.rows(C.tank)) if (ctx.alive(t.ids[row])) v[V.tankHp] = numCol(t, F.tank.hp)?.[row] ?? 0;
    v[V.best] = Math.max(v[V.best], v[V.score]);
    // 보스 잔해가 타는 동안(승리 연출)에는 지지 않는다. bossdown 틱이면 승리가 먼저
    const bossBurning = ctx.tables(C.bosswreck).some((t) => t.ids.some((id) => ctx.alive(id)));
    if (gameOver && ctx.game.status === "playing" && !bossBurning) ctx.game.status = "lost";
  },
);

/**
 * 숙이기: 땅에서 downAction 을 누르고 있으면 멈춰 서서 몸(충돌 상자)을 duckHeight 로 낮춘다 (발 위치 그대로, 낮은 탄을 피하고 앉아서 낮게 쏜다).
 * 떼면 원래 높이(crouch.h 에 기억)로. inputMove 뒤, 중력·충돌 앞에 둔다.
 */
const crouch = system(
  { tag: ref("component"), downAction: ref("action"), duckHeight: num() },
  "땅에서 downAction 을 누르는 동안 가로 속도 0·충돌 높이 duckHeight (발 위치 그대로), 떼면 원래 높이. 숙인 동안 crouch.on=1. inputMove 뒤에 둔다",
  (ctx, p) => {
    const down = ctx.input.has(p.downAction);
    for (const t of ctx.tables(p.tag)) {
      const c = core(t);
      const full = numCol(t, F.crouch.h);
      const on = numCol(t, F.crouch.on);
      if (!full || !on) continue;
      for (let r = 0; r < t.ids.length; r++) {
        if (full[r] === 0) full[r] = c.h[r]; // 처음 볼 때 원래 높이를 기억한다
        const want = down && c.onGround[r] ? p.duckHeight : full[r];
        if (want !== c.h[r]) {
          c.y[r] += (c.h[r] - want) / 2; // 발(아래쪽)은 그대로
          c.h[r] = want;
        }
        on[r] = down && c.onGround[r] ? 1 : 0; // 숙인 동안 1 (shoot upSkipIf 가 위로 겨누기를 막는다)
        if (on[r]) c.vx[r] = 0;
      }
    }
  },
);

/**
 * 사격 자세: animate 뒤에 돌며 쏠 때의 그림으로 바꾼다. 쏘면(fire·burst·toss) kick.ticks=kickTicks 동안 반동 자세,
 * upAction 을 누르고 있으면 위로 겨눈 자세(쏘는 중이면 upShoot, 달리는 중이면 runUp). 폭탄을 던질 때(toss)도 반동 자세. 공중에서는 위·대각선 위·아래·대각선 아래로 겨눈 자세, 안 누르면 animate 그림 그대로.
 */
const pose = system(
  { tag: ref("component"), upAction: ref("action"), downAction: ref("action"), shoot: ref("picture"), up: ref("picture"), upShoot: ref("picture"), runUp: ref("picture"), duck: ref("picture"), diag: ref("picture"), runDiag: ref("picture"), downAim: ref("picture"), downDiag: ref("picture"), kickTicks: num(), runSpeed: num() },
  "쏘거나 폭탄을 던지면(toss) kick.ticks=kickTicks 동안 반동 그림(shoot), downAction 이면 숙인 그림(duck), upAction+옆이면 대각선(diag·달리면 runDiag), upAction 만이면 위로 겨눈 그림(up·쏘는 중 upShoot·|vx| > runSpeed 면 runUp). 공중에서는 위·대각선 위(up·diag)와 downAction 이면 아래(downAim)·옆과 함께면 대각선 아래(downDiag), 아무것도 안 누르면 animate 그림 그대로. animate 뒤에 둔다",
  (ctx, p) => {
    for (const ev of [...ctx.events(E.fire), ...ctx.events(E.burst), ...ctx.events(E.toss)]) {
      const l = ctx.locate(ev.a);
      const kick = l && numCol(l.t, F.kick.ticks);
      if (l && kick) kick[l.row] = p.kickTicks;
    }
    const up = ctx.input.has(p.upAction);
    const down = ctx.input.has(p.downAction);
    const sideways = ctx.input.has("left") || ctx.input.has("right");
    for (const t of ctx.tables(p.tag)) {
      const c = core(t);
      const kick = numCol(t, F.kick.ticks);
      for (let r = 0; r < t.ids.length; r++) {
        if (!c.onGround[r]) {
          // 공중: 겨눈 쪽 자세 (아무것도 안 누르면 animate 의 점프·낙하 그림)
          if (up) c.sprite[r] = sideways ? p.diag : p.up;
          else if (down) c.sprite[r] = sideways ? p.downDiag : p.downAim;
          continue;
        }
        const kicking = (kick?.[r] ?? 0) > 0;
        const running = Math.abs(c.vx[r]) > p.runSpeed;
        if (down) c.sprite[r] = p.duck;
        else if (up && sideways) c.sprite[r] = running ? p.runDiag : p.diag;
        else if (up) c.sprite[r] = kicking ? p.upShoot : running ? p.runUp : p.up;
        else if (kicking && !running) c.sprite[r] = p.shoot;
      }
    }
  },
);

/**
 * 공격 예고: event(shoot 의 windupEvent, a=쏠 엔티티)가 나면 그 엔티티를 ticks 동안 color 로 번쩍인다 (flash).
 * 부모(parent.id)가 있으면 부모가 번쩍인다 (보스에 달린 안 보이는 포).
 */
const telegraph = system(
  { event: ref("event"), ticks: num(), color: str() },
  "event(a=쏠 엔티티)마다 a (parent 가 있으면 부모)의 flash 를 ticks 동안 color 로",
  (ctx, p) => {
    for (const { a } of ctx.events(p.event)) {
      const l = ctx.alive(a) ? ctx.locate(a) : undefined;
      if (!l) continue;
      const who = numCol(l.t, "parent.id")?.[l.row] ?? a;
      if (!ctx.alive(who)) continue;
      ctx.setField(who, F.flash.ticks, p.ticks);
      ctx.setField(who, F.flash.color, p.color);
    }
  },
);

/** 플레이어와 가로 거리가 range 안이면 foe.awake=1 (적은 그 전까지 움직이거나 쏘지 않는다) */
const wake = system(
  { tag: ref("component"), range: num() },
  "tag 엔티티의 foe.awake 를 플레이어(player)와 가로 거리가 range 안에 들면 1 로 (한 번 깨면 계속 1)",
  (ctx, p) => {
    const pl = ctx.rows(C.player)[0] ?? ctx.rows(C.fallen)[0]; // 쓰러진 동안은 그 몸 쪽으로
    if (!pl) return;
    const px = core(pl.t).x[pl.row];
    for (const t of ctx.tables(p.tag)) {
      const c = core(t);
      const awake = numCol(t, F.foe.awake);
      if (awake) for (let r = 0; r < t.ids.length; r++) if (Math.abs(px - c.x[r]) < p.range) awake[r] = 1;
    }
  },
);

/** 플레이어 쪽을 바라본다 (돔 포탑: 그림이 플레이어 쪽으로 돈다) */
const watch = system(
  { tag: ref("component") },
  "tag 엔티티의 facing 을 플레이어(player) 쪽으로",
  (ctx, p) => {
    const pl = ctx.rows(C.player)[0] ?? ctx.rows(C.fallen)[0]; // 쓰러진 동안은 그 몸 쪽으로
    if (!pl) return;
    const px = core(pl.t).x[pl.row];
    for (const t of ctx.tables(p.tag)) {
      const c = core(t);
      for (let r = 0; r < t.ids.length; r++) c.facing[r] = px < c.x[r] ? -1 : 1;
    }
  },
);

/**
 * 병사: 깨면(foe.awake) 플레이어 쪽으로 달리다가(run) 가로 거리 stopRange 안에 들면 멈춰 서서(aim) 또는 숙여서(duck, duckChance 확률) holdTicks 동안 쏜다.
 * 쏜 뒤에는 runTicks 동안 다시 달린다. 달리다 벽에 막히면(제자리) 뛰어넘는다(jump). 상태는 fsm.state (wait·run·aim·duck·jump),
 * 쏘기는 shoot 의 states, 그림은 animate. 숙이면 충돌 높이 duckHeight (발 위치 그대로).
 */
const trooper = system(
  { tag: ref("component"), runSpeed: num(), stopRange: num(), holdTicks: num(), runTicks: num(), duckChance: num(), duckHeight: num(), jumpSpeed: num() },
  "병사 행동: wait(깨기 전) → run(플레이어 쪽으로) → stopRange 안이면 aim 또는 duck(duckChance) 으로 holdTicks 멈춤 → 적어도 runTicks 달리기. 달리는데 제자리면 jump. 숙이면 높이 duckHeight. 시간은 fsm.ticks",
  (ctx, p) => {
    const pl = ctx.rows(C.player)[0] ?? ctx.rows(C.fallen)[0]; // 쓰러진 동안은 그 몸 쪽으로
    if (!pl) return;
    const px = core(pl.t).x[pl.row];
    for (const t of ctx.tables(p.tag)) {
      const c = core(t);
      const awake = numCol(t, F.foe.awake), lastX = numCol(t, F.trooper.lastX), full = numCol(t, F.trooper.h);
      const state = fieldCol(t, "fsm.state"), ticks = numCol(t, "fsm.ticks");
      if (!awake || !lastX || !full || !state || !ticks) continue;
      for (let r = 0; r < t.ids.length; r++) {
        const id = t.ids[r];
        if (full[r] === 0) full[r] = c.h[r];
        if (!awake[r]) continue;
        const dx = px - c.x[r];
        const face = dx < 0 ? -1 : 1;
        const now = String(state[r]);
        c.facing[r] = face;
        if (now === "aim" || now === "duck") {
          c.vx[r] = 0;
          if (ticks[r] >= p.holdTicks) {
            if (c.h[r] !== full[r]) [c.y[r], c.h[r]] = [c.y[r] + (c.h[r] - full[r]) / 2, full[r]]; // 일어선다 (발은 그대로)
            ctx.setFsm(id, "run");
          }
          continue;
        }
        if (!c.onGround[r]) {
          if (now !== "jump") ctx.setFsm(id, "jump");
          continue;
        }
        // 멈춰 쏘기: 깬 직후나 착지 직후, 또는 runTicks 넘게 달렸을 때 가까우면
        if (Math.abs(dx) < p.stopRange && (now !== "run" || ticks[r] >= p.runTicks)) {
          const duck = ctx.rng.next() < p.duckChance;
          ctx.setFsm(id, duck ? "duck" : "aim");
          c.vx[r] = 0;
          if (duck) [c.y[r], c.h[r]] = [c.y[r] + (c.h[r] - p.duckHeight) / 2, p.duckHeight];
          continue;
        }
        // 달린다. 달린 지 한 틱 넘었는데 제자리면 막힌 것이라 뛰어넘는다
        const stuck = now === "run" && ticks[r] > 1 && Math.abs(c.x[r] - lastX[r]) < 0.01;
        lastX[r] = c.x[r];
        if (now !== "run") ctx.setFsm(id, "run");
        c.vx[r] = face * p.runSpeed;
        if (stuck) c.vy[r] = -p.jumpSpeed;
      }
    }
  },
);

/**
 * 하늘에 뜬 적 (비행 로봇·보너스 운반기): 깨면 bob px 로 bobTicks 주기로 오르내리고,
 * chase 면 플레이어 위로 speed 로 따라가고 아니면 바라보는 쪽으로 speed 로 흘러간다. 플레이어 위 overRange 안이면 flyer.over=1 (폭탄을 떨어뜨린다)
 */
const hover = system(
  { tag: ref("component"), speed: num(), chase: num(), bob: num(), bobTicks: num(), overRange: num() },
  "flyer: 깨면(foe.awake) bob px·bobTicks 주기로 오르내림, chase 면 플레이어 쪽으로 아니면 facing 쪽으로 speed. 플레이어 위 overRange 안이면 flyer.over=1",
  (ctx, p) => {
    const pl = ctx.rows(C.player)[0] ?? ctx.rows(C.fallen)[0]; // 쓰러진 동안은 그 몸 쪽으로
    if (!pl) return;
    const px = core(pl.t).x[pl.row];
    // 오르내림: y = 기준 + bob·sin(θ) 의 속도 (θ 는 sceneTick 으로 bobTicks 주기)
    const [cs] = cosSin((ctx.game.sceneTick * 360) / p.bobTicks);
    const bobVy = (p.bob * cs * 2 * Math.PI) / (p.bobTicks * ctx.dt);
    for (const t of ctx.tables(p.tag)) {
      const c = core(t);
      const awake = numCol(t, F.foe.awake), over = numCol(t, F.flyer.over);
      if (!awake || !over) continue;
      for (let r = 0; r < t.ids.length; r++) {
        if (!awake[r]) continue;
        const dx = px - c.x[r];
        if (p.chase > 0) {
          const face = dx < 0 ? -1 : 1;
          c.facing[r] = face;
          c.vx[r] = Math.abs(dx) < p.speed * ctx.dt ? 0 : face * p.speed; // 바로 위면 멈춘다 (지나쳐 떨리지 않게)
        } else c.vx[r] = (c.facing[r] || -1) * p.speed;
        c.vy[r] = bobVy;
        over[r] = Math.abs(dx) < p.overRange ? 1 : 0;
      }
    }
  },
);

export const systems: SystemRegistry = {
  rules,
  telegraph,
  gunPhase,
  mech,
  pose,
  crouch,
  wake,
  watch,
  trooper,
  hover,
};
