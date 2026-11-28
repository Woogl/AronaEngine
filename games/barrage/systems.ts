// Barrage 전용 시스템: 보스 좌우 흔들기·정밀 이동(느리게·판정 점 보이기)·게임 규칙(보스 피해·스치기·단계 전환·격파·피격). 수치는 전부 game.json 파라미터.
import { core } from "../../engine/sim/ecs.ts";
import { cosSin } from "../../engine/sim/math.ts";
import { dict, emits, num, ref, stageOf, str, system, tags } from "../../engine/sim/params.ts";
import { builtinSystems } from "../../engine/sim/systems.ts";
import * as inputMove from "../../modules/input-move/index.ts";
import * as followPointer from "../../modules/follow-pointer/index.ts";
import * as shoot from "../../modules/shoot/index.ts";
import * as hurt from "../../modules/hurt/index.ts";
import * as phases from "../../modules/phases/index.ts";
import type { SystemRegistry } from "../../engine/sim/types.ts";
import { C, E, F, V, vars } from "./components.gen.ts";

/** 보스 좌우 흔들기: x = 월드 가운데 + amplitude·sin(2π·sceneTick/periodTicks) */
const sway = system({ tag: ref("component"), amplitude: num(), periodTicks: num() }, "tag 엔티티를 월드 가운데 기준 좌우로 amplitude 만큼 periodTicks 틱 주기로 흔든다", (ctx, p) => {
  const cx = ctx.def.world.width / 2 + p.amplitude * cosSin((360 * (ctx.game.sceneTick % p.periodTicks)) / p.periodTicks)[1];
  for (const t of ctx.tables(p.tag)) {
    const c = core(t);
    for (let r = 0; r < t.ids.length; r++) c.x[r] = cx;
  }
});

/** 정밀 이동: action 을 누르는 동안 tag 속도에 factor 를 곱하고, dot 엔티티(판정 점)를 보이게 한다 */
const preciseMove = system(
  { tag: tags(), action: ref("action"), factor: num(), dot: ref("component") },
  "action 을 누르는 동안 tag 엔티티 속도 ×factor (이동 시스템들 뒤, move 앞). dot 엔티티의 look.alpha 를 누르면 1, 아니면 0",
  (ctx, p) => {
    const on = ctx.input.has(p.action);
    if (on)
      for (const t of ctx.tables(p.tag)) {
        const c = core(t);
        for (let r = 0; r < t.ids.length; r++) (c.vx[r] *= p.factor), (c.vy[r] *= p.factor);
      }
    for (const t of ctx.tables(p.dot)) for (const id of t.ids) ctx.setField(id, F.look.alpha, on ? 1 : 0);
  },
  { stages: stageOf("steer") },
);

/**
 * 규칙: 플레이어 탄이 보스에 맞으면(strike, a=탄) 탄 삭제·damage·score 증가. 적 탄이 스치면(graze, b=탄) 탄마다 한 번 점수.
 * 보스 단계가 올라가면 적 탄을 모두 지우고 단계 이름을 띄운다. 피해가 winDamage 에 닿으면 보스를 잔해로 바꾸고 defeatTicks 동안 폭발한 뒤 승리.
 * 플레이어가 탄에 맞으면(hurt 모듈이 낸 hurt, 무적은 모듈) 목숨이 줄고, 화면의 적 탄을 모두 지워 숨 돌릴 틈을 준다. best 는 score 의 최댓값. 목숨이 없으면 패배.
 */
const rules = system(
  {
    strikeDamage: num(), strikeScore: num(), grazeScore: num(), hitLives: num(), winDamage: num(),
    phaseNames: dict(str()), banner: ref("prefab"), wreck: ref("prefab"), defeatTicks: num(), blastEvery: num(),
    blastEvent: emits(), defeatEvent: emits(),
  },
  "strike: 탄 삭제·damage+strikeDamage·score+strikeScore / graze(b=적 탄): 처음 스친 탄이면 graze+1·score+grazeScore / fsm(a=보스): 적 탄 전부 삭제·banner 에 phaseNames[새 상태] (없으면 글자 없이) / " +
    "hurt: lives-hitLives·적 탄 전부 삭제 / damage 가 winDamage 이상이면 damage=winDamage·보스 → wreck(blink 는 defeatTicks)·탄 삭제·defeatEvent, blastEvery 틱마다 blastEvent(a=잔해), defeatTicks 뒤 승리 / 목숨이 없으면 패배. bossHp = winDamage - damage, bossMax = winDamage (HUD 막대)",
  (ctx, p) => {
    const v = vars(ctx.game);
    const clearBullets = () => {
      for (const t of ctx.tables(C.bullet)) for (const id of t.ids) ctx.destroy(id);
    };
    const bannerText = (text: string) => {
      const n = ctx.spawn(p.banner, { pos: { x: ctx.def.world.width / 2, y: ctx.def.world.height / 2 } });
      ctx.setField(n, F.label.text, text);
    };
    // 맞은 틱에는 스치기를 세지 않는다 (hurt 모듈이 한 틱에 한 번만 낸다)
    const hit = ctx.events(E.hurt).length > 0;
    if (hit) v[V.lives] -= p.hitLives;
    for (const ev of ctx.events(E.strike, E.graze, E.fsm)) {
      if (ev.type === E.strike && ctx.alive(ev.a) && v[V.defeat] === 0) {
        ctx.destroy(ev.a);
        v[V.damage] += p.strikeDamage;
        v[V.score] += p.strikeScore;
      } else if (ev.type === E.graze && !hit && ctx.get(ev.b)?.components.bullet?.grazed === 0) {
        ctx.setField(ev.b, F.bullet.grazed, 1);
        v[V.graze] += 1;
        v[V.score] += p.grazeScore;
      } else if (ev.type === E.fsm && ctx.get(ev.a)?.components.boss) {
        // 보스 단계가 바뀌면(phases 모듈의 setFsm) 탄을 지우고 단계 이름을 띄운다
        clearBullets();
        const name = p.phaseNames[String(ctx.get(ev.a)?.components.fsm?.state)];
        if (name) bannerText(name);
      }
    }
    if (hit) clearBullets();

    v[V.best] = Math.max(v[V.best], v[V.score]);
    v[V.damage] = Math.min(v[V.damage], p.winDamage);
    v[V.bossHp] = p.winDamage - v[V.damage];
    v[V.bossMax] = p.winDamage;
    if (v[V.lives] <= 0) return void (ctx.game.status = "lost");

    // 격파: 보스를 잔해로 바꾸고 잠시 폭발한 뒤 승리
    if (v[V.defeat] === 0 && v[V.damage] >= p.winDamage) {
      for (const t of ctx.tables(C.boss))
        for (let r = 0; r < t.ids.length; r++) {
          const c = core(t), id = t.ids[r];
          ctx.emit(p.defeatEvent, id);
          ctx.setField(ctx.spawn(p.wreck, { pos: { x: c.x[r], y: c.y[r] } }), F.blink.ticks, p.defeatTicks);
          ctx.destroy(id);
        }
      clearBullets();
      v[V.defeat] = 1;
    } else if (v[V.defeat] > 0) {
      v[V.defeat] += 1;
      if (v[V.defeat] % p.blastEvery === 0) for (const t of ctx.tables(C.wreck)) for (const id of t.ids) ctx.emit(p.blastEvent, id);
      if (v[V.defeat] >= p.defeatTicks) ctx.game.status = "won";
    }
  },
);

export const systems: SystemRegistry = { ...builtinSystems, ...inputMove.systems, ...followPointer.systems, ...shoot.systems, ...hurt.systems, ...phases.systems, sway, preciseMove, rules };
