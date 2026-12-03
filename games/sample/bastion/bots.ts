// 플레이테스트 봇 (약한 봇 → 숙련 봇 순). 타이틀에서는 build 로 시작한다. 조작은 사람과 같다: 숫자 키로 타워를 고르고 tap + 포인터 토큰으로 칸을 누른다.
import { has } from "../../../engine/sim/components.ts";
import { entities } from "../../../engine/sim/ecs.ts";
import type { Policy } from "../../../engine/sim/headless.ts";
import { tileAt } from "../../../engine/sim/tilemap.ts";
import type { GameDef } from "../../../engine/sim/types.ts";
import { C, vars } from "./components.gen.ts";

/** 봇이 지을 순서 (포탑 번호 = vars.pick: 0 기관총·1 대포·2 대공 미사일). 끝나면 처음부터 되풀이한다 */
const ORDER = [0, 0, 2, 1, 0, 2, 1, 1];
const KEYS = ["one", "two", "three"];
/** 자리 점수를 매길 때 보는 거리 (칸) */
const NEAR_TILES = 2;

/** 지을 수 있는 칸을 가까운 길 칸이 많은 순으로 (같으면 왼쪽 위부터) */
function spots(def: GameDef): { x: number; y: number }[] {
  const tm = def.tilemap;
  if (!tm) return [];
  const is = (tx: number, ty: number, tag: string) => tileAt(def, tx, ty).tags?.includes(tag) ?? false;
  const out: { x: number; y: number; score: number }[] = [];
  tm.rows.forEach((row, ty) => {
    for (let tx = 0; tx < row.length; tx++) {
      if (!is(tx, ty, "build")) continue;
      let score = 0;
      for (let dy = -NEAR_TILES; dy <= NEAR_TILES; dy++) for (let dx = -NEAR_TILES; dx <= NEAR_TILES; dx++) if (dx * dx + dy * dy <= NEAR_TILES * NEAR_TILES && is(tx + dx, ty + dy, "path")) score++;
      out.push({ x: tx * tm.tileSize + tm.tileSize / 2, y: ty * tm.tileSize + tm.tileSize / 2, score });
    }
  });
  return out.sort((a, b) => b.score - a.score);
}

/** 시작만 누르고 아무것도 짓지 않는다 (적이 기지에 닿아 진다) */
export const idle: Policy = (s) => (s.scene === "title" && s.tick % 2 === 0 ? ["build"] : []);

/** 숙련 봇: 길이 많이 닿는 자리부터, 돈이 모이는 대로 정해진 순서로 타워를 짓는다 */
export const builder: Policy = (s, def) => {
  if (s.scene !== "play") return s.tick % 2 === 0 ? ["build"] : [];
  if (s.tick % 2) return []; // 한 틱 떼야 다음 누름이 새로 누른 것이 된다
  const v = vars(s);
  const towers = entities(s).filter((e) => has(e, C.tower));
  const want = ORDER[towers.length % ORDER.length];
  if (v.money < [v.gunCost, v.cannonCost, v.missileCost][want]) return [];
  if (v.pick !== want) return [KEYS[want]];
  const spot = spots(def).find((p) => !towers.some((t) => t.pos.x === p.x && t.pos.y === p.y));
  return spot ? ["tap", `@${spot.x},${spot.y}`] : [];
};

export const bots = { idle, builder };
