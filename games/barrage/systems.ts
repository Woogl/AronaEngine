// Barrage 전용 시스템: 자동 사격·보스 좌우 흔들기·게임 규칙(보스 피해·피격). 수치는 전부 game.json 파라미터.
import { core } from "../../engine/sim/ecs.ts";
import { cosSin } from "../../engine/sim/math.ts";
import { num, opt, ref, system } from "../../engine/sim/params.ts";
import { builtinSystems } from "../../engine/sim/systems.ts";
import * as controlVelocity from "../../modules/control-velocity/index.ts";
import * as followPointer from "../../modules/follow-pointer/index.ts";
import * as bulletPattern from "../../modules/bullet-pattern/index.ts";
import type { SystemRegistry } from "../../engine/sim/types.ts";
import { C, E, F, V } from "./components.gen.ts";

/** 플레이어 자동 사격: every 틱마다 tag 엔티티 위치에서 위로 */
const autoFire = system(
  { tag: ref("component"), shot: ref("prefab"), every: num(), speed: num(), gap: opt(num(), 0) },
  "tag 엔티티가 every 틱마다 shot 을 위로 speed 로 발사 (gap 이 있으면 좌우 두 발, 간격 gap)",
  (ctx, p) => {
    if (ctx.state.tick % p.every !== 0) return;
    for (const { t, row } of ctx.rows(p.tag)) {
      const c = core(t);
      const xs = p.gap ? [c.x[row] - p.gap / 2, c.x[row] + p.gap / 2] : [c.x[row]];
      for (const x of xs) ctx.spawn(p.shot, { pos: { x, y: c.y[row] - c.h[row] }, vel: { x: 0, y: -p.speed } });
    }
  },
);

/** 보스 좌우 흔들기: x = 월드 가운데 + amplitude·sin(2π·tick/period) */
const sway = system({ tag: ref("component"), amplitude: num(), period: num() }, "tag 엔티티를 월드 가운데 기준 좌우로 amplitude 만큼 period 틱 주기로 흔든다", (ctx, p) => {
  const cx = ctx.def.world.width / 2 + p.amplitude * cosSin((360 * (ctx.state.tick % p.period)) / p.period)[1];
  for (const t of ctx.tables(p.tag)) {
    const c = core(t);
    for (let r = 0; r < t.ids.length; r++) c.x[r] = cx;
  }
});

/**
 * 규칙: 플레이어 탄이 보스에 맞으면(strike, a=탄) 탄 삭제·damage·score 증가.
 * 플레이어가 탄에 맞으면(hit, a=플레이어) 목숨이 줄고 잠깐 무적, 화면의 적 탄을 모두 지워 숨 돌릴 틈을 준다. best 는 score 의 최댓값. 목숨이 없으면 패배, 보스 피해가 winDamage 에 닿으면 승리.
 */
const rules = system(
  { strikeDamage: num(), strikeScore: num(), hitLives: num(), blinkTicks: num(), winDamage: num() },
  "strike: 탄 삭제·damage+strikeDamage·score+strikeScore / hit: lives-hitLives·blink.ticks=blinkTicks·적 탄 전부 삭제 / 목숨이 없으면 패배, damage 가 winDamage 이상이면 승리",
  (ctx, p) => {
    const v = ctx.state.vars;
    let hit = false;
    for (const ev of ctx.state.events) {
      if (ev.type === E.strike && ev.a !== undefined && ctx.alive(ev.a) && v[V.damage] < p.winDamage) {
        ctx.destroy(ev.a);
        v[V.damage] += p.strikeDamage;
        v[V.score] += p.strikeScore;
      } else if (ev.type === E.hit && ev.a !== undefined && !hit) {
        hit = true; // 한 틱에 여러 발이 겹쳐도 한 번
        v[V.lives] -= p.hitLives;
        ctx.setField(ev.a, F.blink.ticks, p.blinkTicks);
      }
    }
    if (hit) for (const t of ctx.tables(C.bullet)) for (const id of t.ids) ctx.destroy(id);
    v[V.best] = Math.max(v[V.best], v[V.score]);
    if (v[V.lives] <= 0) ctx.state.status = "lost";
    else if (v[V.damage] >= p.winDamage) ctx.state.status = "won";
  },
);

export const systems: SystemRegistry = { ...builtinSystems, ...controlVelocity.systems, ...followPointer.systems, ...bulletPattern.systems, autoFire, sway, rules };
