// Barrage 전용 시스템: 보스 좌우 흔들기·보스 단계·게임 규칙(보스 피해·피격). 수치는 전부 game.json 파라미터.
import { core } from "../../engine/sim/ecs.ts";
import { cosSin } from "../../engine/sim/math.ts";
import { num, opt, ref, system } from "../../engine/sim/params.ts";
import { builtinSystems } from "../../engine/sim/systems.ts";
import * as inputMove from "../../modules/input-move/index.ts";
import * as followPointer from "../../modules/follow-pointer/index.ts";
import * as shoot from "../../modules/shoot/index.ts";
import * as hurt from "../../modules/hurt/index.ts";
import type { SystemRegistry } from "../../engine/sim/types.ts";
import { C, E, V } from "./components.gen.ts";

/** 보스 좌우 흔들기: x = 월드 가운데 + amplitude·sin(2π·sceneTick/periodTicks) */
const sway = system({ tag: ref("component"), amplitude: num(), periodTicks: num() }, "tag 엔티티를 월드 가운데 기준 좌우로 amplitude 만큼 periodTicks 틱 주기로 흔든다", (ctx, p) => {
  const cx = ctx.def.world.width / 2 + p.amplitude * cosSin((360 * (ctx.game.sceneTick % p.periodTicks)) / p.periodTicks)[1];
  for (const t of ctx.tables(p.tag)) {
    const c = core(t);
    for (let r = 0; r < t.ids.length; r++) c.x[r] = cx;
  }
});

/** 보스 단계: vars[var] (쌓인 피해) 가 phase2 이상이면 "phase2", phase3 이상이면 "phase3", 아니면 "phase1". 단계별 탄막은 shoot 의 states */
const bossPhase = system(
  { tag: ref("component"), var: ref("var"), phase2: num(), phase3: num() },
  "vars[var] 가 phase3 이상이면 tag 엔티티 fsm.state=phase3, phase2 이상이면 phase2, 아니면 phase1 (rules 뒤에 둔다)",
  (ctx, p) => {
    const d = ctx.game.vars[p.var];
    const name = d >= p.phase3 ? "phase3" : d >= p.phase2 ? "phase2" : "phase1";
    for (const { t, row } of ctx.rows(p.tag)) ctx.setFsm(t.ids[row], name);
  },
);

/**
 * 규칙: 플레이어 탄이 보스에 맞으면(strike, a=탄) 탄 삭제·damage·score 증가.
 * 플레이어가 탄에 맞으면(hurt 모듈이 낸 hurt, 무적은 모듈) 목숨이 줄고, 화면의 적 탄을 모두 지워 숨 돌릴 틈을 준다. best 는 score 의 최댓값. 목숨이 없으면 패배, 보스 피해가 winDamage 에 닿으면 승리.
 */
const rules = system(
  { strikeDamage: num(), strikeScore: num(), hitLives: num(), winDamage: num() },
  "strike: 탄 삭제·damage+strikeDamage·score+strikeScore / hurt: lives-hitLives·적 탄 전부 삭제 / 목숨이 없으면 패배, damage 가 winDamage 이상이면 승리",
  (ctx, p) => {
    const v = ctx.game.vars;
    let hit = false;
    for (const ev of ctx.events(E.strike, E.hurt)) {
      if (ev.type === E.strike && ev.a !== undefined && ctx.alive(ev.a) && v[V.damage] < p.winDamage) {
        ctx.destroy(ev.a);
        v[V.damage] += p.strikeDamage;
        v[V.score] += p.strikeScore;
      } else if (ev.type === E.hurt) {
        hit = true; // hurt 모듈이 한 틱에 한 번만 낸다
        v[V.lives] -= p.hitLives;
      }
    }
    if (hit) for (const t of ctx.tables(C.bullet)) for (const id of t.ids) ctx.destroy(id);
    v[V.best] = Math.max(v[V.best], v[V.score]);
    if (v[V.lives] <= 0) ctx.game.status = "lost";
    else if (v[V.damage] >= p.winDamage) ctx.game.status = "won";
  },
);

export const systems: SystemRegistry = { ...builtinSystems, ...inputMove.systems, ...followPointer.systems, ...shoot.systems, ...hurt.systems, sway, rules, bossPhase };
