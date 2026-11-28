// Tinpot Commando 전용 시스템: 보스 단계와 게임 규칙(피해·처치·피격·아이템·승패). 조작·순찰·밟기·사격·탄막·피격·스폰은 기능 모듈, 수치는 game.json with.
import { core, numCol } from "../../engine/sim/ecs.ts";
import { emits, num, ref, system } from "../../engine/sim/params.ts";
import { builtinSystems } from "../../engine/sim/systems.ts";
import * as hurt from "../../modules/hurt/index.ts";
import * as patrol from "../../modules/patrol/index.ts";
import * as inputMove from "../../modules/input-move/index.ts";
import * as jump from "../../modules/jump/index.ts";
import * as spawner from "../../modules/spawner/index.ts";
import * as shoot from "../../modules/shoot/index.ts";
import * as stomp from "../../modules/stomp/index.ts";
import type { Ctx, SystemRegistry } from "../../engine/sim/types.ts";
import { C, E, F, V } from "./components.gen.ts";

/** 보스 단계: tag 엔티티의 health.hp 가 phase3Hp 이하면 "phase3", phase2Hp 이하면 "phase2", 아니면 "phase1". 단계별 탄막은 shoot 의 modes */
const bossPhase = system(
  { tag: ref("component"), phase2Hp: num(), phase3Hp: num() },
  "tag 엔티티의 health.hp 가 phase3Hp 이하면 mode=phase3, phase2Hp 이하면 phase2, 아니면 phase1 (rules 뒤에 둔다)",
  (ctx, p) => {
    for (const { t, row } of ctx.rows(p.tag)) {
      const hp = numCol(t, F.health.hp);
      if (hp) ctx.setMode(t.ids[row], hp[row] <= p.phase3Hp ? "phase3" : hp[row] <= p.phase2Hp ? "phase2" : "phase1");
    }
  },
);

/** 이번 틱의 type 이벤트마다 f (a, b) */
function each(ctx: Ctx, type: string, f: (a: number | undefined, b: number | undefined) => void) {
  for (const ev of ctx.state.events) if (ev.type === type) f(ev.a, ev.b);
}

/**
 * 규칙. strike(a=탄, b=적): 탄 삭제·피해 1 / stomp(b=적): 피해 stompDamage. 피해는 health.hp 를 줄이고 잠깐 깜빡이며, 보스면 bossDmg 도 쌓는다.
 * hp 가 0 이 되면 그 자리에 폭발(boom, 보스는 bossBoom)·killEvent·삭제·score 증가 (보스면 bossScore 와 승리).
 * hurt(hurt 모듈이 낸 것, 무적·넉백은 모듈): lives-1, 맞힌 것이 적 탄이면 삭제. lives 0 이면 패배.
 * powerup: 상자 삭제·gun.power=heavyTicks / heal: 상자 삭제·lives+1 (maxLives 까지). best = max(best, score).
 */
const rules = system(
  {
    boom: ref("prefab"),
    killEvent: emits(),
    bossBoom: ref("prefab"),
    stompDamage: num(),
    killScore: num(),
    bossScore: num(),
    hitBlink: num(),
    heavyTicks: num(),
    maxLives: num(),
  },
  "strike: 탄 삭제·적 hp-1 / stomp: 적 hp-stompDamage (보스면 bossDmg 도) → hp 0 이면 폭발·killEvent·score+killScore (보스는 bossScore·승리) / hurt: lives-1·맞힌 적 탄 삭제, lives 0 이면 패배 / powerup: gun.power=heavyTicks / heal: lives+1 (maxLives 까지) / best=max(best,score)",
  (ctx, p) => {
    const v = ctx.state.vars;
    const damage = (id: number | undefined, d: number) => {
      if (id === undefined || !ctx.alive(id)) return;
      const l = ctx.locate(id);
      const hp = l && numCol(l.t, F.health.hp);
      if (!l || !hp) return;
      const boss = l.t.components.includes(C.boss);
      const dealt = Math.min(d, hp[l.row]);
      hp[l.row] -= dealt;
      if (boss) v[V.bossDmg] += dealt;
      if (hp[l.row] > 0) return void ctx.setField(id, F.blink.ticks, p.hitBlink);
      const c = core(l.t);
      ctx.emit(p.killEvent, id);
      ctx.spawn(boss ? p.bossBoom : p.boom, { pos: { x: c.x[l.row], y: c.y[l.row] } });
      ctx.destroy(id);
      v[V.score] += boss ? p.bossScore : p.killScore;
      if (boss) ctx.state.status = "won";
    };
    each(ctx, E.strike, (a, b) => {
      if (a === undefined || !ctx.alive(a)) return; // 한 발은 한 번만 맞는다
      ctx.destroy(a);
      damage(b, 1);
    });
    each(ctx, E.stomp, (_a, b) => damage(b, p.stompDamage));
    each(ctx, E.hurt, (_a, b) => {
      v[V.lives] -= 1;
      const lb = b === undefined ? undefined : ctx.locate(b);
      if (b !== undefined && lb && lb.t.components.includes(C.bullet)) ctx.destroy(b);
    });
    each(ctx, E.powerup, (a, b) => {
      if (b === undefined || !ctx.alive(b)) return;
      ctx.destroy(b);
      const l = a === undefined ? undefined : ctx.locate(a);
      const power = l && numCol(l.t, F.gun.power);
      if (l && power) power[l.row] = p.heavyTicks;
    });
    each(ctx, E.heal, (_a, b) => {
      if (b === undefined || !ctx.alive(b)) return;
      ctx.destroy(b);
      v[V.lives] = Math.min(p.maxLives, v[V.lives] + 1);
    });
    v[V.best] = Math.max(v[V.best], v[V.score]);
    if (v[V.lives] <= 0 && ctx.state.status === "playing") ctx.state.status = "lost"; // 보스를 부순 틱이면 승리가 먼저
  },
);

export const systems: SystemRegistry = {
  ...builtinSystems,
  ...inputMove.systems, ...jump.systems,
  ...patrol.systems,
  ...stomp.systems,
  ...spawner.systems,
  ...shoot.systems,
  ...hurt.systems,
  rules,
  bossPhase,
};
