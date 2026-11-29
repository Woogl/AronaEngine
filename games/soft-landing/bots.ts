// 플레이테스트 봇 (하한 → 상한 순). 타이틀에서는 select 로 시작한다.
import { entities } from "../../engine/sim/ecs.ts";
import type { Policy } from "../../engine/sim/headless.ts";

/** 시작만 누르고 아무것도 안 함 (외계인이 제자리에 있어 판이 끝나지 않는다) */
export const idle: Policy = (s) => (s.scene === "title" ? ["select"] : []);

/** 스테이지마다의 풀이: [씬에 들어온 뒤 틱, 누를 프리팹] (그 프리팹의 첫 엔티티 자리를 누른다) */
const PLAN: Record<string, [number, string][]> = {
  level1: [[60, "wood_sq"], [150, "wood_sq"]],
  level2: [[60, "wood_plank"]],
  level3: [[120, "wood_post"]],
  level4: [[60, "tnt_sq"]],
  level5: [[60, "wood_post"]],
};

/** 풀이대로 누른다 */
export const solver: Policy = (s) => {
  if (s.scene === "title") return ["select"];
  const step = PLAN[s.scene]?.find(([tick]) => tick === s.sceneTick);
  const target = step && entities(s).find((e) => e.prefab === step[1]);
  return target ? ["tap", `@${Math.round(target.pos.x)},${Math.round(target.pos.y)}`] : [];
};

export const bots = { idle, solver };
