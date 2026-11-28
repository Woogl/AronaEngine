// Iron Rumble 전용 시스템: 보스 단계와 게임 규칙(피해·처치와 사망 연출·피격·아이템·승패). 조작·순찰·밟기·사격·탄막·피격·스폰은 기능 모듈, 수치는 game.json with.
import { core, fieldCol, numCol } from "../../engine/sim/ecs.ts";
import { arr, emits, num, ref, system } from "../../engine/sim/params.ts";
import { cosSin } from "../../engine/sim/math.ts";
import { builtinSystems } from "../../engine/sim/systems.ts";
import * as hurt from "../../modules/hurt/index.ts";
import * as motionState from "../../modules/motion-state/index.ts";
import * as patrol from "../../modules/patrol/index.ts";
import * as phases from "../../modules/phases/index.ts";
import * as inputMove from "../../modules/input-move/index.ts";
import * as jump from "../../modules/jump/index.ts";
import * as spawner from "../../modules/spawner/index.ts";
import * as shoot from "../../modules/shoot/index.ts";
import * as stomp from "../../modules/stomp/index.ts";
import type { SystemRegistry } from "../../engine/sim/types.ts";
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
 * 규칙. strike(a=탄, b=적): 탄 삭제·피해 1 / stomp(b=적): 피해 stompDamage. 피해는 health.hp 를 줄이고 잠깐 깜빡이며, 보스면 bossDmg 도 쌓는다.
 * hp 가 0 이 되면 삭제·score 증가와 사망 연출: 병사(trooper)는 downEvent 와 함께 플레이어 반대쪽으로 쓰러지는 corpse,
 * 포탑은 killEvent·boom·turretWreck·scrap 파편, 보스는 killEvent·bossWreck(chainEveryTicks 틱마다 bossBoom 연쇄 폭발, 적 탄 삭제)·bossScore.
 * bossdown(bossWreck 의 fuse 가 다 탐)이면 승리. 잔해(wreck)는 땅에 닿으면 멈추고, 사라지기 fadeTicks 전부터 깜빡인다.
 * hurt(hurt 모듈이 낸 것, 무적·넉백은 모듈): lives-1, 맞힌 것이 적 탄이면 삭제. lives 0 이면 패배 (보스 잔해가 타는 중이면 제외).
 * blast(수류탄 신관이 다 탐): 그 자리에 explosion (닿으면 hit). 수류탄은 착지하면 멈춘다.
 * powerup(A): 상자 삭제·gun.ammo(기관총 탄약)=heavyAmmo·부채꼴 끝, 쏠 때(burst)마다 1발. spreadup(F): gun.fanAmmo=spreadAmmo·기관총 끝, 쏠 때(fan)마다 1.
 * 둘 다 0 이면 권총 (gun.special = 둘의 합을 권총 skipIf 가 본다). vars.ammo 에 지금 무기의 남은 탄 / heal: 상자 삭제·lives+1 (maxLives 까지). best = max(best, score).
 */
const rules = system(
  {
    boom: ref("prefab"),
    killEvent: emits(),
    bossBoom: ref("prefab"),
    stompDamage: num(),
    killScore: num(),
    bossScore: num(),
    hitBlinkTicks: num(),
    heavyAmmo: num(),
    spreadAmmo: num(),
    drops: arr(ref("prefab")),
    maxLives: num(),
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
  },
  "strike: 탄 삭제·적 hp-1 / stomp: 적 hp-stompDamage (보스면 bossDmg 도) → hp 0 이면 score 와 사망 연출 (볼트봇 corpse·downEvent / 포탑 boom·turretWreck·scrap·killEvent / 보스 bossWreck 연쇄 폭발·killEvent) / bossdown: 승리 / blast: explosion 생성, 수류탄은 착지하면 멈춤 / 잔해는 착지하면 멈추고 fadeTicks 전부터 깜빡임 / hurt: lives-1·맞힌 적 탄 삭제, lives 0 이면 패배 (보스 잔해가 타는 중이면 제외) / powerup: gun.ammo=heavyAmmo (기관총 탄약, burst 마다 -1, vars.ammo 로 표시) / spreadup: gun.fanAmmo=spreadAmmo (부채꼴, fan 마다 -1, 기관총 끝) / heal: lives+1 (maxLives 까지) / best=max(best,score)",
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
      if (boss) v[V.bossDmg] += dealt;
      if (hp[l.row] > 0) return void ctx.setField(id, F.blink.ticks, p.hitBlinkTicks);
      const c = core(l.t);
      // 플레이어 반대쪽으로 넘어간다 (잔해는 플레이어를 바라본다)
      const pl = ctx.rows(C.player)[0];
      const away = pl && core(pl.t).x[pl.row] > c.x[l.row] ? -1 : 1;
      v[V.score] += boss ? p.bossScore : p.killScore;
      if (boss) {
        // 보스: 잔해가 연쇄 폭발하다가 bossdown 에 승리. 화면의 적 탄은 지운다
        ctx.emit(p.killEvent, id);
        ctx.spawn(p.bossWreck, { at: id, facing: c.facing[l.row] || -1 });
        for (const t of ctx.tables(C.bullet)) for (const b of t.ids) ctx.destroy(b);
        // 달린 포도 같은 틱에 지운다 (followParent 가 다음 틱에 지우기 전에 한 번 더 쏘지 않게)
        for (const g of ctx.rows(C.bossgun)) if (numCol(g.t, "parent.id")?.[g.row] === id) ctx.destroy(g.t.ids[g.row]);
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
      if (a === undefined || !ctx.alive(a)) continue; // 한 발은 한 번만 맞는다
      ctx.destroy(a);
      damage(b, 1);
    }
    for (const { b } of ctx.events(E.stomp)) damage(b, p.stompDamage);
    for (const { b } of ctx.events(E.hurt)) {
      v[V.lives] -= 1;
      const lb = b === undefined ? undefined : ctx.locate(b);
      if (b !== undefined && lb && lb.t.components.includes(C.bullet)) ctx.destroy(b);
    }
    for (const { a, b } of ctx.events(E.powerup)) {
      if (b === undefined || !ctx.alive(b)) continue;
      ctx.destroy(b);
      const l = a === undefined ? undefined : ctx.locate(a);
      const power = l && numCol(l.t, F.gun.ammo);
      if (l && power) power[l.row] = p.heavyAmmo;
      const spread = l && numCol(l.t, F.gun.fanAmmo);
      if (l && spread) spread[l.row] = 0; // 무기는 하나만: 기관총을 먹으면 부채꼴은 끝
    }
    for (const { b } of ctx.events(E.heal)) {
      if (b === undefined || !ctx.alive(b)) continue;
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
      if (b === undefined || !ctx.alive(b)) continue;
      ctx.destroy(b);
      const l = a === undefined ? undefined : ctx.locate(a);
      const spread = l && numCol(l.t, F.gun.fanAmmo);
      const ammo = l && numCol(l.t, F.gun.ammo);
      if (l && spread && ammo) [spread[l.row], ammo[l.row]] = [p.spreadAmmo, 0];
    }
    for (const { a } of ctx.events(E.fan)) {
      const l = a === undefined ? undefined : ctx.locate(a);
      const spread = l && numCol(l.t, F.gun.fanAmmo);
      if (l && spread) spread[l.row] = Math.max(0, spread[l.row] - 1);
    }
    // 기관총 탄약: 쏠 때(burst)마다 한 발
    for (const { a } of ctx.events(E.burst)) {
      const l = a === undefined ? undefined : ctx.locate(a);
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
    v[V.best] = Math.max(v[V.best], v[V.score]);
    // 보스 잔해가 타는 동안(승리 연출)에는 지지 않는다. bossdown 틱이면 승리가 먼저
    const bossBurning = ctx.tables(C.bosswreck).some((t) => t.ids.some((id) => ctx.alive(id)));
    if (v[V.lives] <= 0 && ctx.game.status === "playing" && !bossBurning) ctx.game.status = "lost";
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
 * 사격 자세: animate 뒤에 돌며 쏠 때의 그림으로 바꾼다. 쏘면(fire·burst) kick.ticks=kickTicks 동안 반동 자세,
 * upAction 을 누르고 있으면 위로 겨눈 자세(쏘는 중이면 upShoot, 달리는 중이면 runUp). 점프·낙하 중에는 animate 그림을 그대로 둔다.
 */
const pose = system(
  { tag: ref("component"), upAction: ref("action"), downAction: ref("action"), shoot: ref("picture"), up: ref("picture"), upShoot: ref("picture"), runUp: ref("picture"), duck: ref("picture"), diag: ref("picture"), runDiag: ref("picture"), kickTicks: num(), runSpeed: num() },
  "쏘면 kick.ticks=kickTicks 동안 반동 그림(shoot), downAction 이면 숙인 그림(duck), upAction+옆이면 대각선(diag·달리면 runDiag), upAction 만이면 위로 겨눈 그림(up·쏘는 중 upShoot·|vx| > runSpeed 면 runUp). 땅에 있을 때만, animate 뒤에 둔다",
  (ctx, p) => {
    for (const ev of [...ctx.events(E.fire), ...ctx.events(E.burst)]) {
      const l = ev.a === undefined ? undefined : ctx.locate(ev.a);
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
        if (!c.onGround[r]) continue;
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

/** 날아가는 쪽을 향해 그린다: look.angle 을 속도 방향(정수 도)으로. atan 대신 cosSin 표에서 가장 가까운 각을 고른다 (결정론) */
const faceVelocity = system(
  { tag: ref("component") },
  "tag 엔티티의 look.angle 을 속도 방향(시계 방향 도, 정수)으로. 멈춰 있으면 그대로",
  (ctx, p) => {
    for (const t of ctx.tables(p.tag)) {
      const c = core(t);
      const angle = numCol(t, "look.angle");
      if (!angle) continue;
      for (let r = 0; r < t.ids.length; r++) {
        const len = Math.sqrt(c.vx[r] * c.vx[r] + c.vy[r] * c.vy[r]);
        if (len === 0) continue;
        let best = 0, err = Infinity;
        for (let d = -179; d <= 180; d++) {
          const [cs, sn] = cosSin(d);
          const ex = cs - c.vx[r] / len, ey = sn - c.vy[r] / len, e = ex * ex + ey * ey;
          if (e < err) [best, err] = [d, e];
        }
        angle[r] = best;
      }
    }
  },
);

/** 플레이어와 가로 거리가 range 안이면 foe.awake=1 (적은 그 전까지 움직이거나 쏘지 않는다) */
const wake = system(
  { tag: ref("component"), range: num() },
  "tag 엔티티의 foe.awake 를 플레이어(player)와 가로 거리가 range 안이면 1, 아니면 0 으로. 한 번 깨면 계속 1",
  (ctx, p) => {
    const pl = ctx.rows(C.player)[0];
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
    const pl = ctx.rows(C.player)[0];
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
  "병사 행동: wait(깨기 전) → run(플레이어 쪽으로) → stopRange 안이면 aim 또는 duck(duckChance) 으로 holdTicks 멈춤 → runTicks 달리기. 막히면 jump. 숙이면 높이 duckHeight",
  (ctx, p) => {
    const pl = ctx.rows(C.player)[0];
    if (!pl) return;
    const px = core(pl.t).x[pl.row];
    for (const t of ctx.tables(p.tag)) {
      const c = core(t);
      const awake = numCol(t, F.foe.awake), left = numCol(t, F.trooper.ticks), lastX = numCol(t, F.trooper.lastX), full = numCol(t, F.trooper.h);
      const state = fieldCol(t, "fsm.state");
      if (!awake || !left || !lastX || !full || !state) continue;
      for (let r = 0; r < t.ids.length; r++) {
        const id = t.ids[r];
        if (full[r] === 0) full[r] = c.h[r];
        const stand = () => {
          if (c.h[r] !== full[r]) [c.y[r], c.h[r]] = [c.y[r] + (c.h[r] - full[r]) / 2, full[r]];
        };
        const dx = px - c.x[r];
        const face = dx < 0 ? -1 : 1;
        const now = String(state[r]);
        if (left[r] > 0) left[r] -= 1;
        if (!awake[r]) continue;
        if (now === "aim" || now === "duck") {
          c.vx[r] = 0;
          c.facing[r] = face;
          if (left[r] === 0) {
            stand();
            ctx.setFsm(id, "run");
            left[r] = p.runTicks;
          }
          continue;
        }
        if (!c.onGround[r]) {
          if (now !== "jump") ctx.setFsm(id, "jump");
          continue;
        }
        // 땅 위: 달린다. 막혀서 제자리면 뛰어넘는다
        const stuck = now === "run" && Math.abs(c.x[r] - lastX[r]) < 0.01;
        lastX[r] = c.x[r];
        if (left[r] === 0 && Math.abs(dx) < p.stopRange) {
          const duck = ctx.rng.next() < p.duckChance;
          ctx.setFsm(id, duck ? "duck" : "aim");
          left[r] = p.holdTicks;
          c.vx[r] = 0;
          c.facing[r] = face;
          if (duck) [c.y[r], c.h[r]] = [c.y[r] + (c.h[r] - p.duckHeight) / 2, p.duckHeight];
          continue;
        }
        if (now !== "run") ctx.setFsm(id, "run");
        c.facing[r] = face;
        c.vx[r] = face * p.runSpeed;
        if (stuck) c.vy[r] = -p.jumpSpeed;
      }
    }
  },
);

/**
 * 하늘에 뜬 적 (비행 로봇·보너스 운반기): 깨면 처음 높이 둘레를 bob px 로 bobTicks 주기로 오르내리고,
 * chase 면 플레이어 위로 speed 로 따라가고 아니면 바라보는 쪽으로 speed 로 흘러간다. 플레이어 위 overRange 안이면 flyer.over=1 (폭탄을 떨어뜨린다)
 */
const hover = system(
  { tag: ref("component"), speed: num(), chase: num(), bob: num(), bobTicks: num(), overRange: num() },
  "flyer: 깨면(foe.awake) 처음 높이(flyer.baseY)에서 bob px·bobTicks 주기로 오르내림, chase 면 플레이어 쪽으로 아니면 facing 쪽으로 speed. 플레이어 위 overRange 안이면 flyer.over=1",
  (ctx, p) => {
    const pl = ctx.rows(C.player)[0];
    if (!pl) return;
    const px = core(pl.t).x[pl.row];
    const [, sn] = cosSin((ctx.game.sceneTick * 360) / p.bobTicks);
    for (const t of ctx.tables(p.tag)) {
      const c = core(t);
      const awake = numCol(t, F.foe.awake), base = numCol(t, F.flyer.baseY), over = numCol(t, F.flyer.over);
      if (!awake || !base || !over) continue;
      for (let r = 0; r < t.ids.length; r++) {
        if (base[r] === 0) base[r] = c.y[r];
        if (!awake[r]) continue;
        const dx = px - c.x[r];
        if (p.chase > 0) {
          const face = dx < 0 ? -1 : 1;
          c.facing[r] = face;
          c.vx[r] = Math.abs(dx) < 4 ? 0 : face * p.speed;
        } else c.vx[r] = (c.facing[r] || -1) * p.speed;
        c.vy[r] = (base[r] + sn * p.bob - c.y[r]) * 4;
        over[r] = Math.abs(dx) < p.overRange ? 1 : 0;
      }
    }
  },
);

export const systems: SystemRegistry = {
  ...builtinSystems,
  ...inputMove.systems, ...jump.systems,
  ...motionState.systems,
  ...patrol.systems,
  ...stomp.systems,
  ...spawner.systems,
  ...phases.systems,
  ...shoot.systems,
  ...hurt.systems,
  rules,
  gunPhase,
  pose,
  crouch,
  wake,
  watch,
  trooper,
  hover,
  faceVelocity,
};
