// 기능 모듈 spawner: 스포너 엔티티가 프리팹을 주기적으로 자기 상자 안에 만든다.
import { core, fieldCol, numCol } from "../../engine/sim/ecs.ts";
import { system } from "../../engine/sim/params.ts";
import type { ComponentDecl, SystemRegistry } from "../../engine/sim/types.ts";

/** 스포너 엔티티의 설정과 상태. 스포너마다 따로라 같은 프리팹을 쓰는 스포너끼리 겹치지 않는다 */
const SPAWNER: ComponentDecl = {
  fields: { prefab: "", everyTicks: 60, minEveryTicks: 1, rampPerSpawn: 0, speedYMin: 0, speedYMax: 0, speedXMin: 0, speedXMax: 0, t: 0, n: 0 },
  doc: "스포너 설정과 상태. prefab = 공백으로 나눈 프리팹 이름(그중 무작위), everyTicks 틱마다 하나, 만들 때마다 간격이 rampPerSpawn 씩 줄되 minEveryTicks 아래로는 안 줄어듦. speedY/X Min·Max 범위의 무작위 속도 (둘 다 0 이면 프리팹 속도). t·n 은 내부 상태(지난 틱 수·만든 수)",
  prefabFields: ["prefab"],
};

const spawner = system(
  {},
  "spawner 컴포넌트를 가진 엔티티(스포너)마다 설정대로 스포너 상자(collider w·h) 안 무작위 자리에 프리팹을 만든다 (collider w·h 0 이면 스포너 자리 그대로. 안 적으면 기본 상자). 스포너는 씬 initial 이나 타일맵 마커로 둔다 (위에서 쏟아지게 하려면 월드 폭의 상자를 위쪽 밖에)",
  (ctx) => {
    for (const t of ctx.tables("spawner")) {
      const prefab = fieldCol(t, "spawner.prefab") as string[];
      const c = core(t), col = (f: string) => numCol(t, `spawner.${f}`)!;
      const [every, minEvery, ramp, yMin, yMax, xMin, xMax, tick, count] = ["everyTicks", "minEveryTicks", "rampPerSpawn", "speedYMin", "speedYMax", "speedXMin", "speedXMax", "t", "n"].map(col);
      for (let r = 0; r < t.ids.length; r++) {
        tick[r] += 1;
        if (tick[r] < Math.max(minEvery[r], every[r] - count[r] * ramp[r])) continue;
        tick[r] = 0;
        count[r] += 1;
        const names = prefab[r].split(/\s+/).filter(Boolean);
        const name = names.length > 1 ? names[ctx.rng.int(0, names.length - 1)] : names[0];
        // 난수 순서: (상자가 있으면) x → y → speedY → speedX
        const hw = c.w[r] / 2, hh = c.h[r] / 2;
        const where = hw > 0 || hh > 0 ? { pos: { x: hw > 0 ? ctx.rng.range(c.x[r] - hw, c.x[r] + hw) : c.x[r], y: hh > 0 ? ctx.rng.range(c.y[r] - hh, c.y[r] + hh) : c.y[r] } } : { at: t.ids[r] };
        const vy = yMin[r] || yMax[r] ? ctx.rng.range(yMin[r], yMax[r]) : undefined;
        const vx = xMin[r] || xMax[r] ? ctx.rng.range(xMin[r], xMax[r]) : undefined;
        ctx.spawn(name, { ...where, vel: { ...(vx !== undefined ? { x: vx } : {}), ...(vy !== undefined ? { y: vy } : {}) } });
      }
    }
  },
  { components: { spawner: SPAWNER } },
);

export const systems: SystemRegistry = { spawner };
