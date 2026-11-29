// 플레이테스트 봇 (하한 → 상한 순). 메뉴에서는 confirm 으로 첫 스테이지에 들어가고, 전투에서는 카드를 내고 스킬을 쓴다.
import { fieldOf } from "../../engine/sim/components.ts";
import { entitiesWith } from "../../engine/sim/ecs.ts";
import type { Policy } from "../../engine/sim/headless.ts";
import type { GameDef, State } from "../../engine/sim/types.ts";

const CARD_KEYS = ["one", "two", "three", "four"];
const SKILL_KEYS = ["q", "w", "e", "r"];
const BATTLES = new Set(["plaza", "dusk", "rift"]);

/** 메뉴 씬: 두 틱에 한 번 confirm (새로 누름이 되게) */
const menu = (s: State): string[] => (s.tick % 2 === 0 ? ["confirm"] : []);

/** deal 시스템 with 의 카드 코스트 목록 */
function cardCosts(def: GameDef): number[] {
  const deal = def.systems.find((x) => x.use === "deal");
  const cards = (deal?.with as { cards?: { cost: number }[] } | undefined)?.cards ?? [];
  return cards.map((c) => c.cost);
}

/** 손에 든 카드: 칸 번호 → 코스트 */
function hand(s: State, def: GameDef): { slot: number; cost: number }[] {
  const costs = cardCosts(def);
  return entitiesWith(s, "card").map((e) => ({ slot: Number(fieldOf(e.components, "card.slot")), cost: costs[Number(fieldOf(e.components, "card.pick"))] ?? 99 }));
}

/** 아무것도 안 함: 메뉴만 지나간다 (기지가 무너져 진다) */
export const idle: Policy = (s) => (BATTLES.has(s.scene) ? [] : menu(s));

/** 코스트가 되는 대로 왼쪽 카드부터 낸다 (스킬은 안 쓴다) */
export const spam: Policy = (s, def) => {
  if (!BATTLES.has(s.scene)) return menu(s);
  if (s.tick % 2) return [];
  const cost = Number(s.vars.cost);
  const c = hand(s, def).sort((a, b) => a.slot - b.slot).find((h) => h.cost <= cost);
  return c ? [CARD_KEYS[c.slot]] : [];
};

/** 코스트를 6 까지 모았다가 비싼 카드부터 내고, 스킬이 차면 바로 쓴다 */
export const commander: Policy = (s, def) => {
  if (!BATTLES.has(s.scene)) return menu(s);
  if (s.tick % 2) return [];
  const out: string[] = [];
  const cost = Number(s.vars.cost);
  const cards = hand(s, def).filter((h) => h.cost <= cost);
  if (cards.length && cost >= 6) out.push(CARD_KEYS[cards.sort((a, b) => b.cost - a.cost || a.slot - b.slot)[0].slot]);
  const dock = entitiesWith(s, "dock").find((e) => Number(fieldOf(e.components, "dock.unit")) > 0);
  if (dock) out.push(SKILL_KEYS[Number(fieldOf(dock.components, "dock.slot"))]);
  return out;
};

export const bots = { idle, spam, commander };
