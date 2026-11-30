// 기능 모듈 healthBar: 체력 막대 자식의 너비를 부모 체력 비율만큼 줄인다.
import { core, numCol } from "../../engine/sim/ecs.ts";
import { opt, ref, system } from "../../engine/sim/params.ts";
import { resolvePrefab } from "../../engine/sim/prefabs.ts";
import type { ComponentDecl, GameDef, SystemRegistry } from "../../engine/sim/types.ts";
import { clamp } from "../../engine/sim/math.ts";

/** 이 모듈 전용 컴포넌트: 막대가 가득 찼을 때 너비 (프리팹에 적는다) */
const METER: ComponentDecl = { fields: { w: 0 }, doc: "healthBar 막대: 가득 찼을 때 너비 w (부모 따라가기 자식으로 붙인다)" };

/** 프리팹(extends 를 펼친)에 적힌 숫자 필드 처음 값 (없으면 0) */
function prefabNum(def: GameDef, prefab: string, component: string, field: string): number {
  const v = resolvePrefab(def, prefab)?.components?.[component]?.[field];
  return typeof v === "number" ? v : 0;
}

const healthBar = system(
  { of: ref("numberField"), max: opt(ref("numberField")) },
  "meter 막대(parent 로 붙은 자식)의 너비를 부모의 of ÷ 최대 체력(max 필드, 없으면 부모 프리팹에 적힌 of 의 처음 값)만큼 meter.w 에서 줄인다. 왼쪽 끝은 그대로, 0 이하면 너비 0",
  (ctx, p) => {
    const [component, field] = p.of.split(".");
    for (const t of ctx.tables("meter", "parent")) {
      const c = core(t), full = numCol(t, "meter.w"), parent = numCol(t, "parent.id"), ox = numCol(t, "parent.ox");
      if (!full || !parent || !ox) continue;
      for (let r = 0; r < t.ids.length; r++) {
        const l = ctx.locate(parent[r]);
        const now = l && numCol(l.t, p.of)?.[l.row];
        if (!l || now === undefined) continue;
        const max = p.max !== undefined ? (numCol(l.t, p.max)?.[l.row] ?? 0) : prefabNum(ctx.def, core(l.t).prefab[l.row], component, field);
        const w = max > 0 ? full[r] * clamp(now / max, 0, 1) : full[r];
        c.w[r] = w;
        ox[r] = (w - full[r]) / 2;
      }
    }
  },
  { components: { meter: METER } },
);

export const systems: SystemRegistry = { healthBar };
