// 플레이테스트 봇 (하한 → 상한 순). 타이틀·결과 화면(플레이어가 없는 씬)에서는 start 로 넘어간다.
import { has } from "../../engine/sim/components.ts";
import { entities } from "../../engine/sim/ecs.ts";
import type { Policy } from "../../engine/sim/headless.ts";
import type { Entity, GameDef, State } from "../../engine/sim/types.ts";
import { C, V, vars } from "./components.gen.ts";

/** 봇이 길 가운데에서 벗어나도 그 길 위로 보는 거리, 교차로에 다 왔다고 보는 거리, 미리 속도를 줄이는 거리와 그때의 속력 (HUD 의 km/h), 길 가운데를 따라갈 때 앞을 보는 거리, 배달 자리에 다 왔다고 보는 거리 */
const LANE = 110, ARRIVE = 100, EASE = 330, CORNER = 28, CREEP = 26, AHEAD = 220, PARK = 50;

/** 길의 교차점들: 길 조각 가운데 곧은 길이 아닌 것(모퉁이·세 갈래·네 갈래)의 자리 */
function crossings(def: GameDef, scene: string) {
  const nodes = (def.scenes?.[scene]?.initial ?? []).filter((e) => /^road_(bend|tee|cross)/.test(e.prefab)).map((e) => e.pos);
  const uniq = (list: number[]) => [...new Set(list)].sort((a, b) => a - b);
  return { nodes, xs: uniq(nodes.map((n) => n.x)), ys: uniq(nodes.map((n) => n.y)) };
}

/** 지금 향할 점: 같은 길 위면 배달 자리, 아니면 내가 선 길의 교차점 가운데 거기를 거쳐 가는 길이 가장 짧은 것 */
function aim(def: GameDef, s: State, van: Entity, goal: Entity) {
  const { nodes, xs, ys } = crossings(def, s.scene);
  const near = (list: number[], v: number) => list.find((x) => Math.abs(x - v) < LANE);
  const col = near(xs, van.pos.x), row = near(ys, van.pos.y), goalCol = near(xs, goal.pos.x), goalRow = near(ys, goal.pos.y);
  if ((row !== undefined && row === goalRow) || (col !== undefined && col === goalCol)) return goal.pos;
  const rest = (n: { x: number; y: number }) => (goalRow !== undefined ? Math.abs(n.y - goalRow) + Math.abs(n.x - goal.pos.x) : Math.abs(n.x - (goalCol ?? goal.pos.x)) + Math.abs(n.y - goal.pos.y));
  const far = (n: { x: number; y: number }) => Math.abs(n.x - van.pos.x) + Math.abs(n.y - van.pos.y);
  const onMine = nodes.filter((n) => (n.y === row || n.x === col) && far(n) > ARRIVE);
  return (onMine.length ? onMine : nodes).reduce((best, n) => (far(n) + rest(n) < far(best) + rest(best) ? n : best));
}

/** 시작만 누르고 아무것도 안 함 */
export const idle: Policy = (s) => (has2(s) ? [] : ["start"]);
const has2 = (s: State) => entities(s).some((e) => has(e, C.player));

/** 배달부: 길을 따라 다음 배달 자리로 가서 천천히 닿는다 */
export const courier: Policy = (s, def) => {
  const all = entities(s), van = all.find((e) => has(e, C.player));
  if (!van) return ["start"];
  const goal = all.filter((e) => has(e, C.stop))[vars(s)[V.done]];
  if (!goal) return [];
  const to = aim(def, s, van, goal), final = to === goal.pos, speed = vars(s)[V.speed];
  let dx = to.x - van.pos.x, dy = to.y - van.pos.y;
  const dist = Math.sqrt(dx * dx + dy * dy);
  // 길 가운데로 붙는다: 가는 쪽으로는 AHEAD 앞만 보고 옆으로 벗어난 만큼은 그대로 당긴다
  if (!final && Math.abs(dx) > Math.abs(dy)) dx = Math.sign(dx) * Math.min(Math.abs(dx), AHEAD);
  else if (!final) dy = Math.sign(dy) * Math.min(Math.abs(dy), AHEAD);
  const reach = Math.sqrt(dx * dx + dy * dy);
  if (final && dist < PARK) return ["brake"];
  if (dist < EASE && speed > (final ? CREEP : CORNER)) return dist < EASE / 2 ? ["brake"] : [];
  const keys: string[] = [];
  if (Math.abs(dx) > reach * 0.38) keys.push(dx > 0 ? "right" : "left");
  if (Math.abs(dy) > reach * 0.38) keys.push(dy > 0 ? "down" : "up");
  return keys;
};

export const bots = { idle, courier };
