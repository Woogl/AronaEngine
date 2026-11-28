// Platformer 전용 시스템: 게임 규칙(코인·밟기·죽음·재시작·골·제한 시간). 이동·충돌·적 같은 메커니즘은 빌트인. 수치·프리팹 이름은 game.json 의 with 파라미터.
import { num, ref, system } from "../../engine/sim/params.ts";
import { builtinSystems } from "../../engine/sim/systems.ts";
import * as inputMove from "../../modules/input-move/index.ts";
import * as jump from "../../modules/jump/index.ts";
import * as patrol from "../../modules/patrol/index.ts";
import * as stomp from "../../modules/stomp/index.ts";
import type { Ctx, SystemRegistry } from "../../engine/sim/types.ts";
import { E, V } from "./components.gen.ts";

/** id 엔티티 자리(위치·방향)에 prefab 생성 */
function spawnAt(ctx: Ctx, prefab: string, id: number) {
  const src = ctx.get(id);
  ctx.spawn(prefab, src ? { pos: { ...src.pos }, facing: src.facing ?? 1 } : {});
}

/** 이번 틱의 type 이벤트마다 f (a=플레이어, b=부딪힌 것) */
function each(ctx: Ctx, type: string, f: (a: number | undefined, b: number | undefined) => void) {
  for (const ev of ctx.state.events) if (ev.type === type) f(ev.a, ev.b);
}

/** 코인·밟기·죽음 (overlap·stomp·jump 가 낸 이벤트) */
const rules = system(
  { corpse: ref("prefab"), ghost: ref("prefab"), coinValue: num(), deathLives: num() },
  "pickup: 코인 삭제·coins+coinValue / stomp: 적 자리에 corpse·적 삭제 / hurt·spiked·fell: 플레이어 자리에 ghost·플레이어 삭제·lives-deathLives (한 틱에 여러 번 죽어도 한 번)",
  (ctx, p) => {
    const v = ctx.state.vars;
    each(ctx, E.pickup, (_a, b) => {
      if (b !== undefined) ctx.destroy(b);
      v[V.coins] += p.coinValue;
    });
    // 지우기 전에 그 자리에 만든다 (지운 엔티티는 바로 get 에서 사라진다). 이미 지운 엔티티의 두 번째 이벤트는 무시
    each(ctx, E.stomp, (_a, b) => {
      if (b === undefined || !ctx.alive(b)) return;
      spawnAt(ctx, p.corpse, b);
      ctx.destroy(b);
    });
    for (const death of [E.hurt, E.spiked, E.fell])
      each(ctx, death, (a) => {
        if (a === undefined || !ctx.alive(a)) return;
        spawnAt(ctx, p.ghost, a);
        ctx.destroy(a);
        v[V.lives] -= p.deathLives;
      });
  },
);

/** 스테이지 진행: 목숨이 없으면(유령 연출이 끝난 뒤) 패배, 유령 연출이 끝나면(respawn) 다시 시작, 골이면 최고 기록·승리, 시간이 흐르고 다 되면 패배 */
const stage = system(
  { ghost: ref("component"), timeEvery: num(), timeStep: num() },
  "lives<=0 이고 ghost 가 없으면 패배 / respawn: 지금 씬 다시 시작 / goal: best=max(best,coins)·승리 / timeEvery 틱마다 time-timeStep, time<=0 이면 패배. 목숨 패배면 그 틱의 나머지는 하지 않고, 다시 시작·승리한 틱에는 시간 패배를 보지 않는다",
  (ctx, p) => {
    const v = ctx.state.vars;
    const has = (type: string) => ctx.state.events.some((e) => e.type === type);
    const ghostAlive = ctx.tables(p.ghost).some((t) => t.ids.some((id) => ctx.alive(id)));
    if (v[V.lives] <= 0 && !ghostAlive) return void (ctx.state.status = "lost");
    const restart = has(E.respawn);
    if (restart) ctx.goto(ctx.state.scene);
    if (has(E.goal)) {
      v[V.best] = Math.max(v[V.best], v[V.coins]);
      ctx.state.status = "won";
    }
    if (ctx.state.tick % p.timeEvery === p.timeEvery - 1) v[V.time] -= p.timeStep;
    if (!restart && ctx.state.status === "playing" && v[V.time] <= 0) ctx.state.status = "lost";
  },
);

export const systems: SystemRegistry = { ...builtinSystems, ...inputMove.systems, ...jump.systems, ...patrol.systems, ...stomp.systems, rules, stage };
