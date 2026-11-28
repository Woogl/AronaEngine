// 기능 모듈 spawner: 프리팹을 월드 위쪽 무작위 위치에 주기적으로 만든다.
import { arr, num, opt, pair, ref, system } from "../../engine/sim/params.ts";
import { resolvePrefab } from "../../engine/sim/prefabs.ts";
import type { SystemRegistry } from "../../engine/sim/types.ts";

const spawner = system(
  {
    prefab: ref("prefab"),
    prefabs: opt(arr(ref("prefab"))),
    everyTicks: num(),
    minEveryTicks: opt(num(), 1),
    rampPerSpawn: opt(num(), 0),
    y: opt(num()),
    speedY: opt(pair(num())),
    speedX: opt(pair(num())),
  },
  "상단 랜덤 x에 주기적 스폰(prefabs 가 있으면 그중 랜덤), 스폰할 때마다 간격이 rampPerSpawn 씩 줄어듦",
  (ctx, p) => {
    const key = `__spawn_${p.prefab}`;
    const vars = ctx.state.vars;
    vars[key + "_t"] = (vars[key + "_t"] ?? 0) + 1;
    const interval = Math.max(p.minEveryTicks, p.everyTicks - (vars[key + "_n"] ?? 0) * p.rampPerSpawn);
    if (vars[key + "_t"] < interval) return;
    vars[key + "_t"] = 0;
    vars[key + "_n"] = (vars[key + "_n"] ?? 0) + 1;
    const name = p.prefabs?.length ? p.prefabs[ctx.rng.int(0, p.prefabs.length - 1)] : p.prefab;
    const w = resolvePrefab(ctx.def, name)?.size?.x ?? 16;
    // 난수 순서: x → speedY → speedX (리플레이 호환)
    const x = ctx.rng.range(w / 2, ctx.def.world.width - w / 2);
    const vy = p.speedY ? ctx.rng.range(p.speedY[0], p.speedY[1]) : undefined;
    const vx = p.speedX ? ctx.rng.range(p.speedX[0], p.speedX[1]) : undefined;
    ctx.spawn(name, { pos: { x, y: p.y ?? -w }, vel: { ...(vx !== undefined ? { x: vx } : {}), ...(vy !== undefined ? { y: vy } : {}) } });
  },
);

export const systems: SystemRegistry = { spawner };
