// 플레이테스트 봇. idle 은 하한(가만히 있으면 진다), slayer 는 숙련 플레이어 흉내 (마우스로 가까운 적을 눌러 베고, 몰리면 기술, 피가 적으면 물약, 전리품을 줍고, 다 잡으면 문으로).
import { core } from "../../engine/sim/ecs.ts";
import type { Policy } from "../../engine/sim/headless.ts";
import type { State } from "../../engine/sim/types.ts";
import { C, V, vars } from "./components.gen.ts";

/** 시작만 누르고 아무것도 안 함 */
export const idle: Policy = (s) => (s.scene === "play" ? [] : ["start"]);

interface Spot {
  x: number;
  y: number;
}

/** tag 를 가진 엔티티 위치들 */
function spots(s: State, tag: string, skip?: string): Spot[] {
  const out: Spot[] = [];
  for (const t of s.ecs.tables) {
    if (!t.components.includes(tag) || (skip && t.components.includes(skip))) continue;
    const c = core(t);
    for (let i = 0; i < t.ids.length; i++) out.push({ x: c.x[i], y: c.y[i] });
  }
  return out;
}

/** 봇의 판단 기준 (게임 규칙이 아니라 숙련 플레이어 흉내): 이 비율 아래로 피가 떨어지면 물약, 전리품이 적보다 이만큼 px 넘게 가까울 때만 줍기 먼저 */
const DRINK_BELOW = 0.45;
const LOOT_FIRST = 60;

const dist = (a: Spot, b: Spot) => Math.sqrt((a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y));

/** 숙련 봇: 가까운 적이나 전리품을 마우스로 누른다 (적은 몸 가운데, 땅은 발 자리). 기술·물약은 한 틱 걸러 눌렀다 뗀다 */
export const slayer: Policy = (s, def) => {
  if (s.scene !== "play") return ["start"];
  const me = spots(s, C.player)[0];
  if (!me) return [];
  const v = vars(s);
  const hc = def.systems.find((x) => x.use === "heroControl")?.with ?? {};
  const body = Number(hc.body ?? 0), whirl = Number(hc.whirlRadius ?? 0);
  const out: string[] = [];
  const tap = s.tick % 2 === 0;
  const foes = spots(s, C.foe).sort((a, b) => dist(a, me) - dist(b, me));
  const close = foes.filter((f) => dist(f, me) < whirl).length;
  if (tap && v[V.hp] < v[V.maxHp] * DRINK_BELOW && v[V.potions] > 0) out.push("drink");
  else if (tap && close >= 2 && v[V.cd1] === 0) out.push("spin");
  else if (tap && close >= 3 && v[V.cd3] === 0) out.push("flame");
  // 물약이 가득이면 물약은 주워지지 않으니 지나친다
  const potionMax = Number(def.systems.find((x) => x.use === "combat")?.with?.potionMax ?? 0);
  const loot = spots(s, C.loot, v[V.potions] >= potionMax ? C.potion : undefined).sort((a, b) => dist(a, me) - dist(b, me))[0];
  const foe = foes[0];
  // 가까이 붙은 적이 없으면 전리품부터, 적도 전리품도 없으면 문으로
  let aim: Spot | undefined;
  if (foe && (!loot || dist(foe, me) < dist(loot, me) + LOOT_FIRST)) aim = { x: foe.x, y: foe.y - body };
  else if (loot) aim = { x: loot.x, y: loot.y - body };
  else aim = spots(s, C.portal).map((p) => ({ x: p.x, y: p.y - body }))[0];
  if (!aim) return out;
  const cam = s.camera;
  out.push("move", `@${(aim.x - cam.x) * cam.zoom},${(aim.y - cam.y) * cam.zoom}`);
  return out;
};

export const bots = { idle, slayer };
