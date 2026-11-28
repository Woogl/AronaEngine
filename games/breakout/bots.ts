// 플레이테스트 봇. 타이틀(시작 화면)에서는 start 로 시작한다.
import { has } from "../../engine/sim/components.ts";
import { C } from "./components.gen.ts";
import { entities } from "../../engine/sim/ecs.ts";
import type { Policy } from "../../engine/sim/headless.ts";

/** 시작만 누르고 아무것도 안 함: 공을 놓쳐 결국 진다 */
export const idle: Policy = (s) => (s.scene === "title" ? ["start"] : []);

/** 추적 봇: 내려오는 공의 x 를 따라가되, 패들 가장자리로 받아 각도를 바꾼다 */
export const tracker: Policy = (s) => {
  if (s.scene === "title") return ["start"];
  const all = entities(s);
  const pad = all.find((e) => has(e, C.player));
  const ball = all.find((e) => has(e, C.ball));
  if (!pad || !ball) return [];
  const aim = ball.pos.x + (ball.vel.y > 0 ? [-20, 8, 20, -8][Math.floor(s.tick / 400) % 4] : 0);
  const dx = aim - pad.pos.x;
  if (Math.abs(dx) < 6) return [];
  return dx < 0 ? ["left"] : ["right"];
};

export const bots = { idle, tracker };
