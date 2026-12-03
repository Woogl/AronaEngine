// 플레이테스트 봇 (약한 봇 → 숙련 봇 순). 타이틀에서는 select 로 시작한다.
import { entities } from "../../../engine/sim/ecs.ts";
import type { Policy } from "../../../engine/sim/headless.ts";

/** 시작만 누르고 아무것도 안 함 (외계인이 제자리에 있어 판이 끝나지 않는다) */
export const idle: Policy = (s) => (s.scene === "title" ? ["select"] : []);

/** 스테이지마다의 풀이: [씬에 들어온 뒤 틱, 벨 프리팹, 그 프리팹의 몇 번째 엔티티] (그 엔티티를 가로로 긋는다) */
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

/** 엔티티를 가로로 긋는 두 틱: 왼쪽에서 누르고 (i = 0) 다음 틱에 오른쪽으로 끈다 (i = 1, 이 틱에 벤다) */
export function swipeAt(x: number, y: number, i: number): string[] {
  return ["tap", `@${Math.round(x + (i === 0 ? -SWIPE : SWIPE))},${Math.round(y)}`];
}
const SWIPE = 28; // 가운데에서 좌우로 px

/** 풀이대로 벤다 */
export const solver: Policy = (s) => {
  if (s.scene === "title") return ["select"];
  const step = PLAN[s.scene]?.find(([tick]) => s.sceneTick === tick || s.sceneTick === tick + 1);
  const target = step && entities(s).filter((e) => e.prefab === step[1])[step[2]];
  return target ? swipeAt(target.pos.x, target.pos.y, s.sceneTick - step[0]) : [];
};

export const bots = { idle, solver };
