// 플레이테스트 봇 (하한 → 상한 순). 타이틀에서는 start 로 시작한다.
import { entitiesWith } from "../../engine/sim/ecs.ts";
import { cosSin } from "../../engine/sim/math.ts";
import type { Policy } from "../../engine/sim/headless.ts";
import type { Entity, State } from "../../engine/sim/types.ts";
import { C } from "./components.gen.ts";

/** 시작만 누르고 아무것도 안 함 */
export const idle: Policy = (s) => (s.scene === "play" ? [] : ["start"]);

type Pt = { x: number; y: number };
const num = (e: Entity, comp: string, field: string) => Number(e.components[comp]?.[field] ?? 0);
const bool = (e: Entity, comp: string, field: string) => e.components[comp]?.[field] === true;

/** 바닥 평면의 방향 (dx, dy) 를 카메라(yaw) 기준 방향키로 (8방향) */
export function keysToward(s: State, dx: number, dy: number): string[] {
  const len = Math.sqrt(dx * dx + dy * dy);
  if (len < 1) return [];
  const [fx, fy] = cosSin(Number(s.vars.camYaw));
  const f = (dx * fx + dy * fy) / len, r = (dx * -fy + dy * fx) / len;
  const out: string[] = [];
  if (f > 0.38) out.push("up");
  else if (f < -0.38) out.push("down");
  if (r > 0.38) out.push("right");
  else if (r < -0.38) out.push("left");
  return out;
}

/** 솜씨: 줄로 가기 시작하는 거리, 다 와서 걷는 거리, 줄을 놓는 상승 속력 */
const SWING = 900, RISE = 120;

/** to (지붕 위 한 점, 높이 z) 까지 줄·활공·벽 타기로 가는 조작 */
export function flyTo(s: State, to: Pt & { z: number }): string[] {
  const me = entitiesWith(s, C.player)[0];
  if (!me) return [];
  const z = num(me, "height", "z"), vz = num(me, "height", "vz"), ground = !!me.onGround;
  const dx = to.x - me.pos.x, dy = to.y - me.pos.y, far = Math.sqrt(dx * dx + dy * dy);
  const keys = keysToward(s, dx, dy);
  const hooked = bool(me, "tether", "on");
  if (hooked) {
    // 고정점을 지나 올라가기 시작하면 놓는다 (위로 튀어 오른다)
    const ahead = dx * me.vel.x + dy * me.vel.y > 0;
    return vz > RISE && ahead ? keys : [...keys, "line"];
  }
  // 다 왔으면 줄 없이: 지붕이 높으면 벽을 기어오르고, 위면 날개로 내려앉는다
  if (far < SWING) return keys;
  if (ground) return s.tick % 2 ? [...keys, "line"] : keys;
  // 공중: 떨어지기 시작하면 다시 건다
  return vz < 0 ? [...keys, "line"] : keys;
}

/** 숙련 봇: 빛기둥(배달할 곳)으로 날아간다 */
export const courier: Policy = (s) => {
  if (s.scene !== "play") return ["start"];
  const drop = entitiesWith(s, C.drop)[0];
  return drop ? flyTo(s, { ...drop.pos, z: num(drop, "height", "z") }) : [];
};

export const bots = { idle, courier };
