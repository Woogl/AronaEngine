// 플레이테스트 봇 (약한 봇 → 숙련 봇 순). 타이틀·결과 화면(공이 없는 씬)에서는 start 로 넘어간다.
import { entitiesWith } from "../../../engine/sim/ecs.ts";
import type { Policy } from "../../../engine/sim/headless.ts";
import { len } from "../../../engine/sim/math.ts";
import type { GameDef, State } from "../../../engine/sim/types.ts";
import { C, V, vars } from "./components.gen.ts";

/** 시작만 누르고 아무것도 안 함 */
export const idle: Policy = (s) => (entitiesWith(s, C.ball).length ? [] : ["start"]);

/** 치는 데 쓰는 값: 코스(홀의 길·칸 크기)와 조작·공의 값 (game.json 의 course·swing·roll) */
interface Setup {
  course: { holes: { route: { x: number; y: number; z: number }[] }[]; tile: number; level: number; cupLift: number; origin: { x: number; y: number } };
  swing: { maxSpeed: number; minPower: number };
  roll: { roll: number; drag: number; g: number; radius: number };
}
function setup(def: GameDef): Setup {
  const of = (name: string) => {
    const use = def.systems.find((x) => x.use === name);
    if (!use?.with) throw new Error(`systems 에 ${name} 이 없다`);
    return use.with as unknown;
  };
  return { course: of("course") as Setup["course"], swing: of("swing") as Setup["swing"], roll: of("roll") as Setup["roll"] };
}

/** 봇 솜씨: 겨눔 오차 한도 (겨누는 쪽과 목표 쪽의 외적), 컵에 닿을 때 남길 속력, 길목에 닿을 때 남길 속력, 길목을 지났다고 치는 거리 (칸), 힘 여유 (배) */
const SKILL = { aimError: 0.006, cupSpeed: 170, waySpeed: 60, reached: 0.12, extra: 1.04 };

/** 지금 공 자리에서 겨눌 곳: 길(route)에서 공에 가장 가까운 구간의 끝 점 (그 점에 거의 닿았으면 다음 점). 마지막 점이 컵이다 */
function target(s: State, cfg: Setup, ball: { x: number; y: number }) {
  const { tile, level, origin, holes } = cfg.course, v = vars(s);
  const route = holes[Math.min(holes.length, Math.max(1, v[V.hole])) - 1].route.map((p) => ({ x: origin.x + p.x * tile, y: origin.y + p.y * tile, z: p.z * level }));
  let best = 1, bestD = Infinity;
  for (let i = 1; i < route.length; i++) {
    const a = route[i - 1], b = route[i], dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy || 1;
    const k = Math.min(1, Math.max(0, ((ball.x - a.x) * dx + (ball.y - a.y) * dy) / l2)), d = len(ball.x - (a.x + dx * k), ball.y - (a.y + dy * k));
    if (d <= bestD) [best, bestD] = [i, d];
  }
  while (best < route.length - 1 && len(route[best].x - ball.x, route[best].y - ball.y) < tile * SKILL.reached) best++;
  return { at: route[best], last: best === route.length - 1 };
}

/** 길을 따라 치는 사람: 다음 길목(마지막은 컵)을 겨누고, 거기 닿을 만큼만 힘을 모아 친다 */
export const putter: Policy = (s, def) => {
  const ball = entitiesWith(s, C.ball)[0], v = vars(s);
  if (!ball) return ["start"];
  if (v[V.phase] !== "aim") return [];
  const cfg = setup(def), to = target(s, cfg, ball.pos);
  const dx = to.at.x - ball.pos.x, dy = to.at.y - ball.pos.y, d = len(dx, dy) || 1;
  // 겨누기: 겨누는 쪽에서 목표 쪽으로 시계 방향이면 right
  const cross = (v[V.aimX] * dy - v[V.aimY] * dx) / d, dot = (v[V.aimX] * dx + v[V.aimY] * dy) / d;
  if (v[V.charge] === 0 && (dot < 0 || Math.abs(cross) > SKILL.aimError)) return [cross > 0 || (dot < 0 && cross === 0) ? "right" : "left"];
  // 힘: 구름 마찰을 이기고 목표에 남길 속력으로 닿을 만큼
  // 길목이 더 높이 있으면 오르막을 오를 만큼 더
  const rise = Math.max(0, to.at.z + cfg.course.cupLift + cfg.roll.radius - Number(ball.components.height?.z ?? 0));
  const end = to.last ? SKILL.cupSpeed : SKILL.waySpeed, need = Math.sqrt(end * end + 2 * cfg.roll.roll * d + 2 * cfg.roll.g * rise) * SKILL.extra;
  const speed = need * (1 + (cfg.roll.drag * d) / need), power = Math.min(100, Math.max(cfg.swing.minPower + 1, (speed / cfg.swing.maxSpeed) * 100));
  return v[V.power] < power && v[V.charge] >= 0 ? ["putt"] : [];
};

export const bots = { idle, putter };
