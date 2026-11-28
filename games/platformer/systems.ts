// Platformer 전용 시스템: 게임 규칙(코인·밟기·죽음·재시작·골·제한 시간). 이동·충돌·적 같은 메커니즘은 빌트인. 수치·프리팹 이름은 game.json 의 with 파라미터.
import { num, ref, system } from "../../engine/sim/params.ts";
import { builtinSystems } from "../../engine/sim/systems.ts";
import type { Ctx, SystemRegistry } from "../../engine/sim/types.ts";

/** id 엔티티 자리(위치·방향)에 prefab 생성 */
function spawnAt(ctx: Ctx, prefab: string, id: number | undefined) {
  const src = id !== undefined ? ctx.get(id) : undefined;
  ctx.spawn(prefab, src ? { pos: { ...src.pos }, facing: src.facing ?? 1 } : {});
}

/** 이번 틱의 type 이벤트마다 f (a=플레이어, b=부딪힌 것) */
function each(ctx: Ctx, type: string, f: (a: number | undefined, b: number | undefined) => void) {
  for (const ev of ctx.state.events) if (ev.type === type) f(ev.a, ev.b);
}

/** 코인·밟기·죽음 (collide·stomp·platformerControl 이 낸 이벤트) */
const rules = system(
  { corpse: ref("prefab"), ghost: ref("prefab") },
  "pickup: 코인 삭제·coins+1 / stomp: 적 자리에 corpse·적 삭제 / hurt·spiked·fell: 플레이어 자리에 ghost·플레이어 삭제·lives-1",
  (ctx, p) => {
    const v = ctx.state.vars;
    each(ctx, "pickup", (_a, b) => {
      if (b !== undefined) ctx.destroy(b);
      v.coins += 1;
    });
    each(ctx, "stomp", (_a, b) => {
      spawnAt(ctx, p.corpse, b); // 지우기 전에 (지운 엔티티는 바로 get 에서 사라진다)
      if (b !== undefined) ctx.destroy(b);
    });
    for (const death of ["hurt", "spiked", "fell"])
      each(ctx, death, (a) => {
        spawnAt(ctx, p.ghost, a);
        if (a !== undefined) ctx.destroy(a);
        v.lives -= 1;
      });
  },
);

/** 스테이지 진행: 유령 연출이 끝나면(respawn) 다시 시작, 골이면 최고 기록·승리, 1초마다 시간 감소 */
const stage = system({ timeEvery: num() }, "respawn: 지금 씬 다시 시작 / goal: best=max(best,coins)·승리 / timeEvery 틱마다 time-1", (ctx, p) => {
  const v = ctx.state.vars;
  each(ctx, "respawn", () => ctx.goto(ctx.state.scene));
  each(ctx, "goal", () => {
    v.best = Math.max(v.best, v.coins);
    ctx.state.status = "won";
  });
  if (ctx.state.tick % p.timeEvery === p.timeEvery - 1) v.time -= 1;
});

export const systems: SystemRegistry = { ...builtinSystems, rules, stage };
