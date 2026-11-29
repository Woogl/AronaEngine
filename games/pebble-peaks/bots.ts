// 플레이테스트 봇. idle 은 하한(가만히 있으면 끝나지 않는다), collector 는 숙련 플레이어 흉내 (가장 가까운 조각으로 곧장 간다).
import { core } from "../../engine/sim/ecs.ts";
import type { Policy } from "../../engine/sim/headless.ts";
import type { State } from "../../engine/sim/types.ts";
import { C } from "./components.gen.ts";

/** 시작만 누르고 아무것도 안 함 */
export const idle: Policy = (s) => (s.scene === "play" ? [] : ["start"]);

interface Spot {
  x: number;
  y: number;
}

/** tag 를 가진 엔티티 위치들 */
function spots(s: State, tag: string): Spot[] {
  const out: Spot[] = [];
  for (const t of s.ecs.tables) {
    if (!t.components.includes(tag)) continue;
    const c = core(t);
    for (let i = 0; i < t.ids.length; i++) out.push({ x: c.x[i], y: c.y[i] });
  }
  return out;
}

/** 봇의 판단 기준 (게임 규칙이 아님): 축마다 이 px 넘게 떨어져 있을 때만 그 방향을 누른다 */
const NEAR = 8;

/** 숙련 봇: 가장 가까운 조각 쪽 방향키를 누른다 */
export const collector: Policy = (s) => {
  if (s.scene !== "play") return ["start"];
  const me = spots(s, C.player)[0];
  if (!me) return [];
  let goal: Spot | undefined;
  let best = Infinity;
  for (const t of spots(s, C.shard)) {
    const d = (t.x - me.x) * (t.x - me.x) + (t.y - me.y) * (t.y - me.y);
    if (d < best) [best, goal] = [d, t];
  }
  if (!goal) return [];
  const out: string[] = [];
  if (goal.x > me.x + NEAR) out.push("right");
  else if (goal.x < me.x - NEAR) out.push("left");
  if (goal.y > me.y + NEAR) out.push("down");
  else if (goal.y < me.y - NEAR) out.push("up");
  return out;
};

export const bots = { idle, collector };
