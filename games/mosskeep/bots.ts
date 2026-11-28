// 플레이테스트 봇. 메뉴와 대화는 act 를 눌렀다 떼며 넘기고, 방에서는 타일과 막는 엔티티를 피해 한 칸씩 길을 찾는다.
import { has } from "../../engine/sim/components.ts";
import { entities } from "../../engine/sim/ecs.ts";
import type { Policy } from "../../engine/sim/headless.ts";
import { tileAt } from "../../engine/sim/tilemap.ts";
import type { Entity, GameDef, State } from "../../engine/sim/types.ts";
import { C, V } from "./components.gen.ts";

const STEPS: [string, number, number][] = [
  ["left", -1, 0],
  ["right", 1, 0],
  ["up", 0, -1],
  ["down", 0, 1],
];
/** 누르고 있으면 한 번만 먹으므로 한 틱 걸러 누른다 */
const tapAct = (s: State) => (s.tick % 2 === 0 ? ["act"] : []);

/** from 칸에서 to 칸으로 가는 첫 걸음의 액션 (길이 없거나 이미 그 칸이면 undefined). 너비 우선 탐색 */
function firstStep(def: GameDef, blocked: Set<string>, from: [number, number], to: [number, number]): string | undefined {
  const key = (x: number, y: number) => `${x},${y}`;
  const first = new Map<string, string | undefined>([[key(...from), undefined]]);
  const queue = [from];
  for (const [x, y] of queue) {
    if (x === to[0] && y === to[1]) return first.get(key(x, y));
    for (const [action, dx, dy] of STEPS) {
      const k = key(x + dx, y + dy);
      if (first.has(k) || blocked.has(k) || tileAt(def, x + dx, y + dy).solid) continue;
      first.set(k, first.get(key(x, y)) ?? action);
      queue.push([x + dx, y + dy]);
    }
  }
  return undefined;
}

/** 시작만 누르고 서 있는다 */
export const idle: Policy = (s) => (s.scene === "title" ? tapAct(s) : []);

/** 장로에게 부탁을 받고(첫 선택지), 등불을 주워 돌려준다 */
export const quester: Policy = (s, def) => {
  if (s.scene !== "play") return tapAct(s);
  const all = entities(s), cell = def.tilemap?.tileSize ?? 1;
  const at = (e: Entity): [number, number] => [Math.floor(e.pos.x / cell), Math.floor(e.pos.y / cell)];
  const me = all.find((e) => has(e, C.player)), elder = all.find((e) => e.prefab === "elder"), lantern = all.find((e) => has(e, C.lantern));
  if (!me || !elder) return [];
  const step = me.components.step;
  if (step.ready === true && (me.pos.x !== step.tx || me.pos.y !== step.ty)) return []; // 걷는 중
  const blocked = new Set(all.filter((e) => has(e, C.solid)).map((e) => at(e).join(",")));
  const [ex, ey] = at(elder);
  const seeking = s.vars[V.quest] === 1 && s.vars[V.lantern] === 0 && lantern;
  if (at(me)[0] === ex && at(me)[1] === ey + 1 && !seeking) return step.dx === 0 && step.dy === -1 ? tapAct(s) : ["up"]; // 장로 아래 칸: 위를 보고 말을 건다
  const goal: [number, number] = seeking ? at(lantern) : [ex, ey + 1];
  const walk = firstStep(def, blocked, at(me), goal);
  return walk ? [walk] : []; // 길이 없으면 서 있는다
};

export const bots = { idle, quester };
