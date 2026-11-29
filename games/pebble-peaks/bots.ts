// 플레이테스트 봇. idle 은 하한(가만히 있으면 끝나지 않는다), collector 는 숙련 플레이어 흉내 (가장 가까운 조각으로 곧장 가고, 다 모으면 수정으로 가고, 막히면 뛴다), follower 는 길잡이만 따라간다.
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

/** tag 를 가진 엔티티 위치들 (still: 거의 멈춰 있는가) */
function spots(s: State, tag: string): (Spot & { still: boolean })[] {
  const out: (Spot & { still: boolean })[] = [];
  for (const t of s.ecs.tables) {
    if (!t.components.includes(tag)) continue;
    const c = core(t);
    for (let i = 0; i < t.ids.length; i++) out.push({ x: c.x[i], y: c.y[i], still: Math.abs(c.vx[i]) + Math.abs(c.vy[i]) < STUCK_SPEED });
  }
  return out;
}

/** 봇의 판단 기준 (게임 규칙이 아님): 축마다 이 px 넘게 떨어져 있을 때만 그 방향을 누른다 */
const NEAR = 8;
/** 길잡이 봇은 축마다 이 px 넘게 떨어져 있을 때만 따라간다 */
const FOLLOW = 8;
/** 방향을 누르는데도 속도가 이보다 느리면 막힌 것으로 보고 뛴다 (px/s). 뛰기는 JUMP_EVERY 틱마다 새로 눌러 JUMP_HOLD 틱 동안 누르고 있는다 (끝까지 높이 뛴다) */
const STUCK_SPEED = 120, JUMP_EVERY = 40, JUMP_HOLD = 30;

/** 숙련 봇: 가장 가까운 조각 쪽 방향키를 누르고, 막혀서 느려지면 뛴다 */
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
  goal ??= spots(s, C.beacon)[0]; // 다 모았으면 깨어난 수정으로
  if (!goal) return [];
  const out: string[] = [];
  if (goal.x > me.x + NEAR) out.push("right");
  else if (goal.x < me.x - NEAR) out.push("left");
  if (goal.y > me.y + NEAR) out.push("down");
  else if (goal.y < me.y - NEAR) out.push("up");
  if (me.still && s.tick % JUMP_EVERY < JUMP_HOLD) out.push("jump");
  return out;
};

/** 길잡이만 따라가는 봇: 반딧불 쪽 방향키만 누른다 (뛰지 않는다). 길잡이가 걸어서 닿는 조각으로 이끄는지 본다 */
export const follower: Policy = (s) => {
  if (s.scene !== "play") return ["start"];
  const me = spots(s, C.player)[0], goal = spots(s, C.wisp)[0];
  if (!me || !goal) return [];
  const out: string[] = [];
  if (goal.x > me.x + FOLLOW) out.push("right");
  else if (goal.x < me.x - FOLLOW) out.push("left");
  if (goal.y > me.y + FOLLOW) out.push("down");
  else if (goal.y < me.y - FOLLOW) out.push("up");
  return out;
};

export const bots = { idle, follower, collector };
