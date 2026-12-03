// 플레이테스트 봇 (약한 봇 → 숙련 봇 순). 타이틀·설명 화면에서는 시작 버튼을 누른다.
import { has } from "../../../engine/sim/components.ts";
import { entities } from "../../../engine/sim/ecs.ts";
import type { Policy } from "../../../engine/sim/headless.ts";
import { C } from "./components.gen.ts";

const menu = (scene: string) => scene === "title" || scene === "relic" || scene === "ending";

/** 시작만 누르고 아무것도 안 함 */
export const idle: Policy = (s) => (menu(s.scene) ? (s.tick % 2 ? ["start"] : []) : []);

/** 싸움꾼: 오른쪽으로 달리며 가까운 적을 베고, 막히면 (이단) 점프한다 */
export const brawler: Policy = (s) => {
  if (menu(s.scene)) return s.tick % 2 ? ["start"] : [];
  const all = entities(s);
  const me = all.find((e) => has(e, C.hero));
  if (!me) return [];
  const out = ["right"];
  const near = all.some((e) => has(e, C.foe) && Math.abs(e.pos.x - me.pos.x) < 60 && Math.abs(e.pos.y - me.pos.y) < 50);
  if (near && s.tick % 6 === 0) out.push("attack");
  if (Math.abs(me.vel.x) < 20 || s.tick % 90 < 16) out.push("jump");
  return out;
};

export const bots = { idle, brawler };
