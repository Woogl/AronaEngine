// 플레이테스트 봇 (하한 → 상한 순). 타이틀에서는 select 로 시작한다.
import { entities } from "../../engine/sim/ecs.ts";
import type { Policy } from "../../engine/sim/headless.ts";

/** 시작만 누르고 아무것도 안 함 (외계인이 제자리에 있어 판이 끝나지 않는다) */
export const idle: Policy = (s) => (s.scene === "title" ? ["select"] : []);

/** 스테이지마다의 풀이: [씬에 들어온 뒤 틱, 누를 프리팹, 그 프리팹의 몇 번째 엔티티] (그 엔티티 자리를 누른다) */
const PLAN: Record<string, [number, string, number][]> = {
  level1: [[60, "wood_sq", 0], [150, "wood_sq", 0]],
  level2: [[60, "link", 8], [300, "link", 3]], // 왼쪽 줄, 흔들림이 잦아든 뒤 남은 줄
  level3: [[80, "link", 3], [300, "link", 3]], // 윗문, 아랫문
  level4: [[80, "link", 3]],
  level5: [[60, "wood_plank", 0], [120, "link", 3]], // 고무판 위 나무를 치우고 줄을 끊는다
  level6: [[80, "link", 3], [260, "link", 3]], // 다리 줄, 외계인 줄
  level7: [[60, "wood_post", 0]],
  level8: [[60, "tnt_sq", 0]],
};

/** 풀이대로 누른다 */
export const solver: Policy = (s) => {
  if (s.scene === "title") return ["select"];
  const step = PLAN[s.scene]?.find(([tick]) => tick === s.sceneTick);
  const target = step && entities(s).filter((e) => e.prefab === step[1])[step[2]];
  return target ? ["tap", `@${Math.round(target.pos.x)},${Math.round(target.pos.y)}`] : [];
};

export const bots = { idle, solver };
