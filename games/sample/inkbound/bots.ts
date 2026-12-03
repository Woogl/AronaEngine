// 플레이테스트 봇 (약한 봇 → 숙련 봇 순). idle 은 원정만 시작하고, player 는 의도를 읽고 막을지 칠지 고르며 지도·보상·휴식·상점을 지나간다.
import type { Policy } from "../../../engine/sim/headless.ts";
import { entitiesWith } from "../../../engine/sim/ecs.ts";
import { fieldOf, has } from "../../../engine/sim/components.ts";
import type { Entity, GameDef, State } from "../../../engine/sim/types.ts";
import { C, F, V, vars } from "./components.gen.ts";

/** 눌렀다 떼기: 짝수 틱에 누르고 홀수 틱에 뗀다 (새로 누른 것만 듣는 화면용) */
const tap = (s: State, actions: string[]): string[] => (s.tick % 2 === 0 ? actions : []);
const at = (e: Entity, dy = 0): string => `@${Math.round(e.pos.x)},${Math.round(e.pos.y + dy)}`;

/** 원정만 시작하고 아무것도 안 한다 */
export const idle: Policy = (s) => (s.scene === "title" ? tap(s, ["play"]) : []);

interface CardInfo {
  cost: number;
  type: string;
  target: string;
  dmg?: number;
  hits?: number;
  block?: number;
  poison?: number;
  burst?: number;
  str?: number;
  armor?: number;
  plague?: number;
  draw?: number;
  gain?: number;
  heal?: number;
  loseHp?: number;
}
interface MeetOption {
  gold?: number;
  hp?: number;
  heal?: number;
  maxHp?: number;
  card?: number;
  relic?: boolean;
  upgrade?: number;
  remove?: number;
}
type InkWith = {
  cards: Record<string, CardInfo & { up?: Partial<CardInfo> }>;
  enemies: Record<string, { moves: { dmg?: number; hits?: number }[] }>;
  npcs: Record<string, { meet: string }>;
  meetings: Record<string, { options: MeetOption[] }>;
};
const inkWith = (def: GameDef): InkWith => def.systems.find((x) => x.use === "inkRun")?.with as unknown as InkWith;
const cardInfo = (def: GameDef, id: string): CardInfo => {
  const w = inkWith(def);
  const up = id.endsWith("+");
  const base = w.cards[up ? id.slice(0, -1) : id];
  return up ? { ...base, ...base.up } : base;
};
const num = (e: Entity, path: string): number => Number(fieldOf(e.components, path) ?? 0);
const str = (e: Entity, path: string): string => String(fieldOf(e.components, path) ?? "");

/** 전투: 들어올 피해보다 방어도가 적으면 막고, 아니면 지속 카드·공격 순으로 쓴다 */
function fight(s: State, def: GameDef): string[] {
  const v = vars(s);
  if (v[V.phase] !== "hero") return [];
  const hero = entitiesWith(s, C.hero)[0];
  const foes = entitiesWith(s, C.foe).filter((f) => num(f, F.fighter.hp) > 0);
  if (!hero || !foes.length) return [];
  const w = inkWith(def);
  const incoming = foes.reduce((sum, f) => {
    const m = w.enemies[str(f, F.foe.kind)].moves[num(f, F.foe.step)];
    return sum + (m?.dmg ? (m.dmg + num(f, F.fighter.str)) * (m.hits || 1) : 0);
  }, 0);
  const need = incoming - num(hero, F.fighter.block);
  const hand = entitiesWith(s, C.card)
    .filter((c) => str(c, F.card.pile) === "hand")
    .sort((a, b) => num(a, F.card.order) - num(b, F.card.order));
  const energy = v[V.energy];
  const weakest = [...foes].sort((a, b) => num(a, F.fighter.hp) - num(b, F.fighter.hp))[0];
  const score = (c: Entity): number => {
    const k = cardInfo(def, str(c, F.card.id));
    if (k.cost > energy) return -1;
    if (k.loseHp && num(hero, F.fighter.hp) < 20) return -1;
    if (k.type === "power") return 90;
    if (k.gain) return 85;
    if (k.draw && !k.dmg && !k.block) return 70;
    if (need > 0 && k.block) return 60 + k.block;
    if (k.burst) return num(weakest, F.fighter.poison) >= 6 ? 55 : -1;
    if (k.dmg) return 30 + k.dmg * (k.hits || 1) * (k.target === "all" ? foes.length : 1) - k.cost * 4;
    if (k.poison) return 25 + k.poison;
    if (k.heal) return num(hero, F.fighter.hp) < num(hero, F.fighter.maxHp) - 8 ? 20 : -1;
    if (k.block) return 5;
    return 1;
  };
  const sel = v[V.sel];
  if (sel >= 0 && hand[sel]) {
    const k = cardInfo(def, str(hand[sel], F.card.id));
    if (s.tick % 2 === 1) return [];
    if (k.target === "enemy") return ["click", at(weakest, -80)];
    return ["click", "@480,200"];
  }
  let best = -1;
  hand.forEach((c, i) => {
    if (score(c) > 0 && (best < 0 || score(c) > score(hand[best]))) best = i;
  });
  if (best < 0) return tap(s, ["end"]);
  return tap(s, ["click", at(hand[best])]);
}

/** 지도: 체력이 낮으면 휴식, 넉넉하면 정예·상점도 간다 */
function walk(s: State, def: GameDef): string[] {
  const v = vars(s);
  if (v[V.walking]) return [];
  const glows = entitiesWith(s, C.halo).sort((a, b) => a.pos.y - b.pos.y);
  const ratio = v[V.hp] / v[V.maxHp];
  const kinds = glows.map((g) => {
    const node = num(g, F.room.node);
    return node < v[V.map].length ? v[V.map][node] : "B";
  });
  const want = (k: string) => (k === "R" ? (ratio < 0.6 ? 5 : 1) : k === "E" ? (ratio > 0.75 ? 3 : -2) : k === "S" ? (v[V.gold] >= 150 ? 4 : 0) : k === "T" ? 6 : 2);
  let best = 0;
  kinds.forEach((k, i) => (want(k) > want(kinds[best]) ? (best = i) : 0));
  if (v[V.pick] < best) return tap(s, ["down"]);
  if (v[V.pick] > best) return tap(s, ["up"]);
  void def;
  return tap(s, ["play"]);
}

/** 보상·상점에서 고를 카드: 희귀한 것, 공격이 적으면 공격 */
function bestOffer(s: State, def: GameDef): Entity | undefined {
  const offers = entitiesWith(s, C.card).filter((c) => has(c, "button"));
  const value = (c: Entity) => {
    const k = cardInfo(def, str(c, F.card.id));
    return (k.type === "power" ? 8 : 0) + (k.dmg ? (k.dmg * (k.hits || 1)) / 2 : 0) + (k.block ?? 0) / 2 + (k.poison ?? 0) + (k.draw ?? 0) * 2 - k.cost;
  };
  return offers.sort((a, b) => value(b) - value(a))[0];
}

/** 원정을 끝까지 하는 봇 */
export const player: Policy = (s, def) => {
  const v = vars(s);
  switch (s.scene) {
    case "title":
      return tap(s, ["play"]);
    case "map":
      return walk(s, def);
    case "battle":
      return fight(s, def);
    case "reward": {
      if (s.sceneTick < 30) return [];
      const c = bestOffer(s, def);
      const skip = entitiesWith(s, "option")[0];
      const pick = c ?? skip;
      return pick ? tap(s, ["click", at(pick)]) : [];
    }
    case "meet": {
      if (s.sceneTick < 30) return [];
      const w = inkWith(def);
      const npc = w.npcs[v[V.meetNpc]];
      const options = npc ? w.meetings[npc.meet].options : [];
      const good = (o: MeetOption) => (o.gold ?? 0) + v[V.gold] >= 0 && v[V.hp] + (o.hp ?? 0) > 30 && (o.card || o.upgrade || o.relic || o.maxHp || o.remove || (o.heal && v[V.hp] < v[V.maxHp] - 10) || (o.gold ?? 0) > 0);
      const i = Math.max(0, options.findIndex(good));
      const pick = good(options[i] ?? {}) ? i : options.length - 1;
      const b = entitiesWith(s, "option").find((e) => str(e, F.option.what) === String(pick));
      return b ? tap(s, ["click", at(b)]) : [];
    }
    case "rest": {
      if (s.sceneTick < 30) return [];
      const what = v[V.hp] < v[V.maxHp] * 0.7 ? "heal" : "upgrade";
      const b = entitiesWith(s, "option").find((e) => str(e, F.option.what) === what);
      return b ? tap(s, ["click", at(b)]) : [];
    }
    case "shop": {
      if (s.sceneTick < 30) return [];
      const buttons = entitiesWith(s, "option");
      const relic = buttons.find((e) => str(e, F.option.what) === "relic");
      const leave = buttons.find((e) => str(e, F.option.what) === "leave");
      const c = bestOffer(s, def);
      if (relic && v[V.gold] >= 150) return tap(s, ["click", at(relic)]);
      if (c && v[V.gold] >= num(c, F.card.price) + 60) return tap(s, ["click", at(c)]);
      return leave ? tap(s, ["click", at(leave)]) : [];
    }
    case "deck": {
      if (s.sceneTick < 4) return [];
      if (v[V.deckMode] !== "upgrade") return tap(s, ["back"]);
      const cards = entitiesWith(s, C.card).filter((c) => !str(c, F.card.id).endsWith("+") && cardInfo(def, str(c, F.card.id)) && c.pos.y > 80 && c.pos.y < 500);
      const pick = cards.find((c) => cardInfo(def, str(c, F.card.id)).type !== "skill") ?? cards[0];
      return pick ? tap(s, ["click", at(pick)]) : tap(s, ["back"]);
    }
    default:
      return [];
  }
};

export const bots = { idle, player };
