// 기능 모듈 spawner: 스포너 엔티티가 프리팹을 주기적으로 만든다 (월드 위쪽 무작위 위치나 스포너 자리에).
import { fieldCol, numCol } from "../../engine/sim/ecs.ts";
import { system } from "../../engine/sim/params.ts";
import { DEFAULT_COLLIDER, resolvePrefab } from "../../engine/sim/prefabs.ts";
import type { ComponentDecl, SystemRegistry } from "../../engine/sim/types.ts";

/** 스포너 엔티티의 설정과 상태. 스포너마다 따로라 같은 프리팹을 쓰는 스포너끼리 겹치지 않는다 */
const SPAWNER: ComponentDecl = {
  fields: { prefab: "", everyTicks: 60, minEveryTicks: 1, rampPerSpawn: 0, speedYMin: 0, speedYMax: 0, speedXMin: 0, speedXMax: 0, atSelf: false, t: 0, n: 0 },
  doc: "스포너 설정과 상태. prefab = 공백으로 나눈 프리팹 이름(그중 무작위, 예 \"rock rock rock_big\"), everyTicks 틱마다 하나, 만들 때마다 간격이 rampPerSpawn 씩 줄되 minEveryTicks 아래로는 안 줄어듦. speedY/X Min·Max 범위의 무작위 속도 (둘 다 0 이면 프리팹 속도). atSelf 면 월드 위쪽 대신 스포너 엔티티 자리에 (긴 레벨 곳곳에 스포너를 둘 때). t·n 은 내부 상태(지난 틱 수·만든 수)",
  prefabFields: ["prefab"],
};

const spawner = system(
  {},
  "spawner 컴포넌트를 가진 엔티티(스포너)마다 설정대로 월드 위쪽 무작위 x (atSelf 면 스포너 자리)에 프리팹을 만든다. 스포너 엔티티는 씬 initial 이나 타일맵 마커로 둔다 (안 보이게 하려면 collider w·h 0)",
  (ctx) => {
    for (const t of ctx.tables("spawner")) {
      const prefab = fieldCol(t, "spawner.prefab") as string[];
      const atSelf = fieldCol(t, "spawner.atSelf") as boolean[];
      const col = (f: string) => numCol(t, `spawner.${f}`)!;
      const [every, minEvery, ramp, yMin, yMax, xMin, xMax, tick, count] = ["everyTicks", "minEveryTicks", "rampPerSpawn", "speedYMin", "speedYMax", "speedXMin", "speedXMax", "t", "n"].map(col);
      for (let r = 0; r < t.ids.length; r++) {
        tick[r] += 1;
        if (tick[r] < Math.max(minEvery[r], every[r] - count[r] * ramp[r])) continue;
        tick[r] = 0;
        count[r] += 1;
        const names = prefab[r].split(/\s+/).filter(Boolean);
        const name = names.length > 1 ? names[ctx.rng.int(0, names.length - 1)] : names[0];
        const w = resolvePrefab(ctx.def, name)?.collider?.w ?? DEFAULT_COLLIDER.w;
        // 난수 순서: (위쪽이면) x → speedY → speedX
        const where = atSelf[r] ? { at: t.ids[r] } : { pos: { x: ctx.rng.range(w / 2, ctx.def.world.width - w / 2), y: -w } }; // 위쪽 가장자리에서 자기 폭만큼 위 (화면 밖)
        const vy = yMin[r] || yMax[r] ? ctx.rng.range(yMin[r], yMax[r]) : undefined;
        const vx = xMin[r] || xMax[r] ? ctx.rng.range(xMin[r], xMax[r]) : undefined;
        ctx.spawn(name, { ...where, vel: { ...(vx !== undefined ? { x: vx } : {}), ...(vy !== undefined ? { y: vy } : {}) } });
      }
    }
  },
  { components: { spawner: SPAWNER } },
);

export const systems: SystemRegistry = { spawner };
