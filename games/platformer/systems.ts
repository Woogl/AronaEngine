// Platformer 전용 시스템: 게임 규칙(코인·밟기·죽음·재시작·골·제한 시간). 이동·충돌·적 같은 메커니즘은 빌트인. 수치·프리팹 이름은 game.json 의 with 파라미터.
import { core, numCol } from "../../engine/sim/ecs.ts";
import { num, ref, system } from "../../engine/sim/params.ts";
import { builtinSystems } from "../../engine/sim/systems.ts";
import * as inputMove from "../../modules/input-move/index.ts";
import * as jump from "../../modules/jump/index.ts";
import * as patrol from "../../modules/patrol/index.ts";
import * as stomp from "../../modules/stomp/index.ts";
import type { SystemRegistry } from "../../engine/sim/types.ts";
import { C, E, F, V } from "./components.gen.ts";

/** 움직이는 발판: shuttle 속도로 가다가 turnTicks 틱마다 되돌아온다 (위치는 뒤의 move 가 옮긴다) */
const shuttle = system({}, "shuttle 컴포넌트(vx·vy·turnTicks·ticks)의 속도를 vel 로 두고, ticks 가 turnTicks(0 이면 안 함)에 닿으면 0 으로 돌리고 방향을 뒤집는다. move 앞에 둔다", (ctx) => {
  for (const t of ctx.tables(C.shuttle)) {
    const c = core(t);
    const vx = numCol(t, F.shuttle.vx), vy = numCol(t, F.shuttle.vy), turn = numCol(t, F.shuttle.turnTicks), ticks = numCol(t, F.shuttle.ticks);
    if (!vx || !vy || !turn || !ticks) continue;
    for (let r = 0; r < t.ids.length; r++) {
      if (turn[r] > 0 && ++ticks[r] >= turn[r]) (ticks[r] = 0), (vx[r] = -vx[r]), (vy[r] = -vy[r]); // turnTicks 0 이면 돌아오지 않는다
      c.vx[r] = vx[r];
      c.vy[r] = vy[r];
    }
  }
});

/** 코인·밟기·죽음 (overlap·stomp·jump 가 낸 이벤트) */
const rules = system(
  { corpse: ref("prefab"), ghost: ref("prefab"), coinValue: num(), deathLives: num() },
  "pickup: 코인 삭제·coins+coinValue / stomp: 적 자리에 corpse·적 삭제 / hurt·spiked·fell: 플레이어 자리에 ghost·플레이어 삭제·lives-deathLives (한 틱에 여러 번 죽어도 한 번)",
  (ctx, p) => {
    const v = ctx.game.vars;
    for (const { b } of ctx.events(E.pickup)) {
      if (b !== undefined) ctx.destroy(b);
      v[V.coins] += p.coinValue;
    }
    // 지우기 전에 그 자리에 만든다 (지운 엔티티는 바로 get 에서 사라진다). 이미 지운 엔티티의 두 번째 이벤트는 무시
    for (const { b } of ctx.events(E.stomp)) {
      if (b === undefined || !ctx.alive(b)) continue;
      ctx.spawn(p.corpse, { at: b });
      ctx.destroy(b);
    }
    for (const death of [E.hurt, E.spiked, E.fell])
      for (const { a } of ctx.events(death)) {
        if (a === undefined || !ctx.alive(a)) continue;
        ctx.spawn(p.ghost, { at: a });
        ctx.destroy(a);
        v[V.lives] -= p.deathLives;
      }
  },
);

/** 스테이지 진행: 목숨이 없으면(유령 연출이 끝난 뒤) 패배, 유령 연출이 끝나면(respawn) 다시 시작, 골이면 최고 기록·승리, 시간이 흐르고 다 되면 패배 */
const stage = system(
  { ghost: ref("component"), timeEveryTicks: num(), timeStep: num() },
  "lives<=0 이고 ghost 가 없으면 패배 / respawn: 지금 씬 다시 시작 / goal: best=max(best,coins)·승리 / timeEveryTicks 틱마다 time-timeStep, time<=0 이면 패배. 목숨 패배면 그 틱의 나머지는 하지 않고, 다시 시작·승리한 틱에는 시간 패배를 보지 않는다",
  (ctx, p) => {
    const v = ctx.game.vars;
    const has = (type: string) => ctx.events(type).length > 0;
    const ghostAlive = ctx.tables(p.ghost).some((t) => t.ids.some((id) => ctx.alive(id)));
    if (v[V.lives] <= 0 && !ghostAlive) return void (ctx.game.status = "lost");
    const restart = has(E.respawn);
    if (restart) ctx.goto(ctx.game.scene);
    if (has(E.goal)) {
      v[V.best] = Math.max(v[V.best], v[V.coins]);
      ctx.game.status = "won";
    }
    if (ctx.game.tick % p.timeEveryTicks === p.timeEveryTicks - 1) v[V.time] -= p.timeStep;
    if (!restart && ctx.game.status === "playing" && v[V.time] <= 0) ctx.game.status = "lost";
  },
);

export const systems: SystemRegistry = { ...builtinSystems, ...inputMove.systems, ...jump.systems, ...patrol.systems, ...stomp.systems, shuttle, rules, stage };
