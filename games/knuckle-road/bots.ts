// 플레이테스트 봇 (하한 → 상한 순). 타이틀·결과 화면(주인공이 없는 씬)에서는 start 로 넘긴다.
import type { Policy } from "../../engine/sim/headless.ts";
import { entitiesWith } from "../../engine/sim/ecs.ts";
import { fieldOf, has } from "../../engine/sim/components.ts";
import { C, F } from "./components.gen.ts";

/** 시작만 누르고 아무것도 안 함 */
export const idle: Policy = (s) => (entitiesWith(s, C.hero).length ? [] : s.tick % 30 === 0 ? ["start"] : []);

/** 오른쪽으로 걸으며 펀치만 연타 */
export const masher: Policy = (s) => {
  if (!entitiesWith(s, C.hero).length) return s.tick % 30 === 0 ? ["start"] : [];
  return s.tick % 6 === 0 ? ["right", "attack"] : ["right"];
};

/** 싸움꾼: 가장 가까운 적과 같은 줄에 서서 그쪽을 보고 콤보를 넣는다. 같은 줄의 먼 적에게는 기공파. 둘 이상에게 둘러싸이면 회전 공격, 멀리 쏘는 적은 점프킥으로 다가가고, 적이 없으면 아이템을 줍고 오른쪽으로 */
export const brawler: Policy = (s) => {
  const hero = entitiesWith(s, C.hero)[0];
  if (!hero) return s.tick % 30 === 0 ? ["start"] : [];
  const foes = entitiesWith(s, C.foe).filter((e) => fieldOf(e.components, F.fsm.state) !== "dead" && fieldOf(e.components, F.fsm.state) !== "down");
  const hx = hero.pos.x, hy = hero.pos.y;
  const hstate = fieldOf(hero.components, F.fsm.state);
  const item = entitiesWith(s, C.pickup).sort((a, b) => Math.abs(a.pos.x - hx) - Math.abs(b.pos.x - hx))[0];
  if (!foes.length && item && item.pos.x > s.camera.x + 40 && item.pos.x < s.camera.x + 920) {
    // 적이 없으면 아이템부터 줍는다
    const go: string[] = [];
    if (Math.abs(item.pos.x - hx) > 12) go.push(item.pos.x > hx ? "right" : "left");
    if (Math.abs(item.pos.y - hy) > 8) go.push(item.pos.y > hy ? "down" : "up");
    return go;
  }
  if (!foes.length) return ["right"];
  foes.sort((a, b) => Math.abs(a.pos.x - hx) + Math.abs(a.pos.y - hy) * 2 - (Math.abs(b.pos.x - hx) + Math.abs(b.pos.y - hy) * 2));
  const f = foes[0];
  const dx = f.pos.x - hx, dy = f.pos.y - hy;
  const out: string[] = [];
  const close = foes.filter((e) => Math.abs(e.pos.x - hx) < 80 && Math.abs(e.pos.y - hy) < 26).length;
  const hp = Number(fieldOf(hero.components, F.fighter.hp));
  if (close >= 2 && hp > 30 && s.tick % 40 === 0) return ["special"];
  // 같은 줄의 먼 적에게는 기공파 (↓ → + 펀치를 두 틱 간격으로)
  const ready = hstate === "idle" || hstate === "walk";
  if (ready && Math.abs(dy) < 10 && Math.abs(dx) > 180 && Math.abs(dx) < 420 && s.tick % 40 < 5) {
    const toward = dx > 0 ? "right" : "left";
    return [["down"], [], [toward], [], ["attack"]][s.tick % 40];
  }
  if (Math.abs(dy) > 8) out.push(dy > 0 ? "down" : "up");
  const want = has(f, C.boss) ? 110 : 60;
  if (Math.abs(dx) > want + 10) out.push(dx > 0 ? "right" : "left");
  else if (Math.abs(dx) < want - 30) out.push(dx > 0 ? "left" : "right");
  else if (Math.sign(dx) !== Math.sign(Number(hero.facing) || 1) && (hstate === "idle" || hstate === "walk")) out.push(dx > 0 ? "right" : "left");
  if (Math.abs(dy) < 14 && Math.abs(dx) < want + 24 && s.tick % 5 === 0) out.push(has(f, C.brute) || has(f, C.boss) || has(f, C.thug) ? (s.tick % 60 === 0 ? "kick" : "attack") : "attack");
  if (has(f, C.imp) && Math.abs(dy) < 14 && Math.abs(dx) > 160 && Math.abs(dx) < 260 && s.tick % 50 === 0) out.push("kick");
  return out;
};

export const bots = { idle, masher, brawler };
