// Tinpot Commando 전용 시스템: 보스 단계와 게임 규칙(피해·처치와 사망 연출·피격·아이템·승패). 조작·순찰·밟기·사격·탄막·피격·스폰은 기능 모듈, 수치는 game.json with.
import { core, numCol } from "../../engine/sim/ecs.ts";
import { arr, emits, num, ref, system } from "../../engine/sim/params.ts";
import { builtinSystems } from "../../engine/sim/systems.ts";
import * as hurt from "../../modules/hurt/index.ts";
import * as motionState from "../../modules/motion-state/index.ts";
import * as patrol from "../../modules/patrol/index.ts";
import * as inputMove from "../../modules/input-move/index.ts";
import * as jump from "../../modules/jump/index.ts";
import * as spawner from "../../modules/spawner/index.ts";
import * as shoot from "../../modules/shoot/index.ts";
import * as stomp from "../../modules/stomp/index.ts";
import type { SystemRegistry } from "../../engine/sim/types.ts";
import { C, E, F, V } from "./components.gen.ts";

/** 보스 단계 (보스에 달린 포도 같은 단계): tag 엔티티의 health.hp 가 phase3Hp 이하면 "phase3", phase2Hp 이하면 "phase2", 아니면 "phase1". 단계별 탄막은 shoot 의 states */
const bossPhase = system(
  { tag: ref("component"), guns: ref("component"), phase2Hp: num(), phase3Hp: num() },
  "tag 엔티티의 health.hp 가 phase3Hp 이하면 fsm.state=phase3, phase2Hp 이하면 phase2, 아니면 phase1. guns 엔티티(보스에 달린 포)도 같은 상태로 (rules 뒤에 둔다)",
  (ctx, p) => {
    for (const { t, row } of ctx.rows(p.tag)) {
      const hp = numCol(t, F.health.hp);
      if (!hp) continue;
      const state = hp[row] <= p.phase3Hp ? "phase3" : hp[row] <= p.phase2Hp ? "phase2" : "phase1";
      ctx.setFsm(t.ids[row], state);
      for (const g of ctx.rows(p.guns)) if (numCol(g.t, "parent.id")?.[g.row] === t.ids[row]) ctx.setFsm(g.t.ids[g.row], state); // 이 보스에 달린 포만
    }
  },
);

/**
 * 규칙. strike(a=탄, b=적): 탄 삭제·피해 1 / stomp(b=적): 피해 stompDamage. 피해는 health.hp 를 줄이고 잠깐 깜빡이며, 보스면 bossDmg 도 쌓는다.
 * hp 가 0 이 되면 삭제·score 증가와 사망 연출: 볼트봇(walker)은 downEvent 와 함께 플레이어 반대쪽으로 쓰러지는 corpse,
 * 포탑은 killEvent·boom·turretWreck·scrap 파편, 보스는 killEvent·bossWreck(chainEveryTicks 틱마다 bossBoom 연쇄 폭발, 적 탄 삭제)·bossScore.
 * bossdown(bossWreck 의 fuse 가 다 탐)이면 승리. 잔해(wreck)는 땅에 닿으면 멈추고, 사라지기 fadeTicks 전부터 깜빡인다.
 * hurt(hurt 모듈이 낸 것, 무적·넉백은 모듈): lives-1, 맞힌 것이 적 탄이면 삭제. lives 0 이면 패배 (보스 잔해가 타는 중이면 제외).
 * blast(수류탄 신관이 다 탐): 그 자리에 explosion (닿으면 hit). 수류탄은 착지하면 멈춘다.
 * powerup: 상자 삭제·gun.ammo(기관총 탄약)=heavyAmmo, 기관총이 쏠 때(burst)마다 1발 줄고 0 이면 권총. vars.ammo 에 남은 탄약 / heal: 상자 삭제·lives+1 (maxLives 까지). best = max(best, score).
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
    maxLives: num(),
    corpse: ref("prefab"),
    explosion: ref("prefab"),
    turretWreck: ref("prefab"),
    bossWreck: ref("prefab"),
    scrap: arr(ref("prefab")),
    scrapCount: num(),
    scrapSpeed: num(),
    knockback: num(),
    fadeTicks: num(),
    chainEveryTicks: num(),
    downEvent: emits(),
    chainEvent: emits(),
  },
  "strike: 탄 삭제·적 hp-1 / stomp: 적 hp-stompDamage (보스면 bossDmg 도) → hp 0 이면 score 와 사망 연출 (볼트봇 corpse·downEvent / 포탑 boom·turretWreck·scrap·killEvent / 보스 bossWreck 연쇄 폭발·killEvent) / bossdown: 승리 / blast: explosion 생성, 수류탄은 착지하면 멈춤 / 잔해는 착지하면 멈추고 fadeTicks 전부터 깜빡임 / hurt: lives-1·맞힌 적 탄 삭제, lives 0 이면 패배 (보스 잔해가 타는 중이면 제외) / powerup: gun.ammo=heavyAmmo (기관총 탄약, burst 마다 -1, vars.ammo 로 표시) / heal: lives+1 (maxLives 까지) / best=max(best,score)",
  (ctx, p) => {
    const v = ctx.game.vars;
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
      } else if (l.t.components.includes(C.walker)) {
        // 볼트봇: 총에 맞아 뒤로 튕기며 쓰러진다 (폭발 없음)
        ctx.emit(p.downEvent, id);
        ctx.spawn(p.corpse, { at: id, facing: -away, vel: { x: away * p.knockback, y: -p.knockback * 1.6 } });
      } else {
        // 포탑: 폭발하며 고철을 흩뿌리고 잔해가 남는다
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
    for (const { x, y } of ctx.events(E.blast)) if (x !== undefined && y !== undefined) ctx.spawn(p.explosion, { pos: { x, y: y - 8 } });
    // 쓰러진 잔해는 땅에 닿으면 멈추고 (미끄러지지 않게), 사라지기 fadeTicks 전부터 깜빡인다
    for (const t of ctx.tables(C.wreck)) {
      const c = core(t);
      const fuse = numCol(t, F.fuse.ticks);
      for (let r = 0; r < t.ids.length; r++) {
        if (c.onGround[r]) c.vx[r] = 0;
        if (fuse && fuse[r] <= p.fadeTicks && fuse[r] > 0) ctx.setField(t.ids[r], F.blink.ticks, fuse[r]);
      }
    }
    // 기관총 탄약: 쏠 때마다 한 발, HUD 용으로 vars.ammo 에 남은 수
    for (const { a } of ctx.events(E.burst)) {
      const l = a === undefined ? undefined : ctx.locate(a);
      const ammo = l && numCol(l.t, F.gun.ammo);
      if (l && ammo) ammo[l.row] = Math.max(0, ammo[l.row] - 1);
    }
    const pl = ctx.rows(C.player)[0];
    v[V.ammo] = pl ? (numCol(pl.t, F.gun.ammo)?.[pl.row] ?? 0) : 0;
    v[V.best] = Math.max(v[V.best], v[V.score]);
    // 보스 잔해가 타는 동안(승리 연출)에는 지지 않는다. bossdown 틱이면 승리가 먼저
    const bossBurning = ctx.tables(C.bosswreck).some((t) => t.ids.some((id) => ctx.alive(id)));
    if (v[V.lives] <= 0 && ctx.game.status === "playing" && !bossBurning) ctx.game.status = "lost";
  },
);

/**
 * 사격 자세: animate 뒤에 돌며 쏠 때의 그림으로 바꾼다. 쏘면(fire·burst) kick.ticks=kickTicks 동안 반동 자세,
 * upAction 을 누르고 있으면 위로 겨눈 자세(쏘는 중이면 upShoot, 달리는 중이면 runUp). 점프·낙하 중에는 animate 그림을 그대로 둔다.
 */
const pose = system(
  { tag: ref("component"), upAction: ref("action"), shoot: ref("picture"), up: ref("picture"), upShoot: ref("picture"), runUp: ref("picture"), kickTicks: num() },
  "쏘면 kick.ticks=kickTicks 동안 반동 그림(shoot), upAction 을 누르면 위로 겨눈 그림(up·쏘는 중 upShoot·달리면 runUp). 땅에 있을 때만, animate 뒤에 둔다",
  (ctx, p) => {
    for (const ev of [...ctx.events(E.fire), ...ctx.events(E.burst)]) {
      const l = ev.a === undefined ? undefined : ctx.locate(ev.a);
      const kick = l && numCol(l.t, F.kick.ticks);
      if (l && kick) kick[l.row] = p.kickTicks;
    }
    const up = ctx.input.has(p.upAction);
    for (const t of ctx.tables(p.tag)) {
      const c = core(t);
      const kick = numCol(t, F.kick.ticks);
      for (let r = 0; r < t.ids.length; r++) {
        if (!c.onGround[r]) continue;
        const kicking = (kick?.[r] ?? 0) > 0;
        const running = Math.abs(c.vx[r]) > 20;
        if (up) c.sprite[r] = kicking ? p.upShoot : running ? p.runUp : p.up;
        else if (kicking && !running) c.sprite[r] = p.shoot;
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
  ...shoot.systems,
  ...hurt.systems,
  rules,
  bossPhase,
  pose,
};
