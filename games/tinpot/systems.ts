// Tinpot Commando 전용 시스템: 버튼 사격(바라보는 쪽·위)과 게임 규칙(피해·처치·피격·아이템·승패). 조작·순찰·밟기·탄막은 기능 모듈, 수치는 game.json with.
import { core, numCol } from "../../engine/sim/ecs.ts";
import { cosSin } from "../../engine/sim/math.ts";
import { emits, num, opt, ref, system } from "../../engine/sim/params.ts";
import { builtinSystems } from "../../engine/sim/systems.ts";
import * as bulletPattern from "../../modules/bullet-pattern/index.ts";
import * as patrol from "../../modules/patrol/index.ts";
import * as platformerControl from "../../modules/platformer-control/index.ts";
import * as stomp from "../../modules/stomp/index.ts";
import type { Ctx, SystemRegistry } from "../../engine/sim/types.ts";
import { C, E, F, V } from "./components.gen.ts";

/**
 * 버튼 사격: action 을 누르고 있고 gun.cool 이 0 이면 바라보는 쪽(aimUp 을 누르면 위)으로 shot 을 쏜다.
 * gun.power > 0 (헤비 상자) 이면 ±heavySpread 도 3갈래, 간격 heavyEvery. 쿨다운·헤비 시간은 countdown 이 줄인다.
 */
const gunFire = system(
  {
    tag: ref("component"),
    shot: ref("prefab"),
    action: ref("action"),
    aimUp: ref("action"),
    speed: num(),
    every: num(),
    heavyEvery: num(),
    heavySpread: num(),
    muzzle: num(),
    fireEvent: opt(emits()),
  },
  "action 을 누르는 동안 gun.cool 이 0 이면 바라보는 쪽(aimUp 이면 위)으로 shot 발사, gun.cool=every. gun.power > 0 이면 ±heavySpread 도 3갈래·gun.cool=heavyEvery. 쏘면 fireEvent",
  (ctx, p) => {
    if (!ctx.input.has(p.action)) return;
    const up = ctx.input.has(p.aimUp);
    for (const t of ctx.tables(p.tag)) {
      const c = core(t);
      const cool = numCol(t, F.gun.cool);
      const power = numCol(t, F.gun.power);
      if (!cool || !power) continue;
      for (let r = 0; r < t.ids.length; r++) {
        if (cool[r] > 0) continue;
        const fx = up ? 0 : c.facing[r] || 1;
        const fy = up ? -1 : 0;
        const heavy = power[r] > 0;
        for (const deg of heavy ? [-p.heavySpread, 0, p.heavySpread] : [0]) {
          const [cs, sn] = cosSin(deg);
          ctx.spawn(p.shot, {
            pos: { x: c.x[r] + fx * p.muzzle, y: c.y[r] + (up ? -p.muzzle : -2) },
            vel: { x: (fx * cs - fy * sn) * p.speed, y: (fx * sn + fy * cs) * p.speed },
          });
        }
        cool[r] = heavy ? p.heavyEvery : p.every;
        if (p.fireEvent) ctx.emit(p.fireEvent, t.ids[r]);
      }
    }
  },
);

/** 이번 틱의 type 이벤트마다 f (a, b) */
function each(ctx: Ctx, type: string, f: (a: number | undefined, b: number | undefined) => void) {
  for (const ev of ctx.state.events) if (ev.type === type) f(ev.a, ev.b);
}

/**
 * 규칙. strike(a=탄, b=적): 탄 삭제·피해 1 / stomp(b=적): 피해 stompDamage. 피해는 health.hp 를 줄이고 잠깐 깜빡이며, 보스면 bossDmg 도 쌓는다.
 * stomp 한 플레이어는 stompGrace 틱 무적 (튕겨 오르며 아직 겹친 다음 틱에 피격되지 않게).
 * hp 가 0 이 되면 그 자리에 폭발(boom, 보스는 bossBoom)·killEvent·삭제·score 증가 (보스면 bossScore 와 승리).
 * hurt(a=플레이어, b=적 탄이면 탄 삭제): 무적(blink) 아니면 lives-1·blink=hurtBlink·위로 knockback (한 틱에 한 번). lives 0 이면 패배.
 * powerup: 상자 삭제·gun.power=heavyTicks / heal: 상자 삭제·lives+1 (maxLives 까지). best = max(best, score).
 */
const rules = system(
  {
    boom: ref("prefab"),
    killEvent: emits(),
    bossBoom: ref("prefab"),
    stompDamage: num(),
    stompGrace: num(),
    killScore: num(),
    bossScore: num(),
    hurtBlink: num(),
    hitBlink: num(),
    knockback: num(),
    heavyTicks: num(),
    maxLives: num(),
  },
  "strike: 탄 삭제·적 hp-1 / stomp: 적 hp-stompDamage (보스면 bossDmg 도)·플레이어 blink≥stompGrace → hp 0 이면 폭발·killEvent·score+killScore (보스는 bossScore·승리) / hurt: 무적 아니면 lives-1·blink·knockback, lives 0 이면 패배 / powerup: gun.power=heavyTicks / heal: lives+1 (maxLives 까지) / best=max(best,score)",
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
    each(ctx, E.stomp, (a, b) => {
      damage(b, p.stompDamage);
      // 튕겨 오르는 동안 아직 겹쳐 있어도 다음 틱에 피격되지 않게 잠깐 무적
      const l = a === undefined ? undefined : ctx.locate(a);
      const blink = l && numCol(l.t, F.blink.ticks);
      if (l && blink) blink[l.row] = Math.max(blink[l.row], p.stompGrace);
    });
    let hurt = false;
    const ouch = (a: number | undefined, b: number | undefined) => {
      const lb = b === undefined ? undefined : ctx.locate(b);
      if (b !== undefined && lb && lb.t.components.includes(C.bullet)) ctx.destroy(b);
      const l = a === undefined ? undefined : ctx.locate(a);
      const blink = l && numCol(l.t, F.blink.ticks);
      if (hurt || !l || !blink || blink[l.row] > 0) return;
      hurt = true;
      v[V.lives] -= 1;
      blink[l.row] = p.hurtBlink;
      core(l.t).vy[l.row] = -p.knockback;
      core(l.t).onGround[l.row] = false;
    };
    each(ctx, E.hurt, ouch);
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
  ...platformerControl.systems,
  ...patrol.systems,
  ...stomp.systems,
  ...bulletPattern.systems,
  gunFire,
  rules,
};
