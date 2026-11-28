// 플레이테스트 봇 (하한 → 상한 순). 타이틀(플레이어가 없는 씬)에서는 start 로 시작한다.
import type { Policy } from "../../engine/sim/headless.ts";
import type { Entity, GameDef, State } from "../../engine/sim/types.ts";
import { fieldOf, has } from "../../engine/sim/components.ts";
import { entities } from "../../engine/sim/ecs.ts";
import { C, F, V, vars } from "./components.gen.ts";

/** 시작만 누르고 아무것도 안 함 */
export const idle: Policy = (s) => (s.scene === "title" ? ["start"] : []);

/** 오른쪽으로만 날아가는 하한 봇 */
export const drifter: Policy = (s) => (s.scene === "title" ? ["start"] : ["right"]);

type Cell = [number, number];

/** 타일 격자 BFS: start 에서 goal 까지 다음 칸 (막힌 칸은 blocked) */
function nextCell(rows: readonly string[], solid: ReadonlySet<string>, start: Cell, goal: Cell, blocked: ReadonlySet<string>): Cell | undefined {
  const key = (c: Cell) => `${c[0]},${c[1]}`;
  const prev = new Map<string, string>();
  const queue: Cell[] = [start];
  prev.set(key(start), "");
  while (queue.length) {
    const c = queue.shift();
    if (!c) break;
    if (c[0] === goal[0] && c[1] === goal[1]) {
      let k = key(c);
      while (prev.get(k) !== key(start) && prev.get(k)) k = prev.get(k) ?? "";
      const [x, y] = k.split(",").map(Number);
      return [x, y];
    }
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const n: Cell = [c[0] + dx, c[1] + dy];
      const ch = rows[n[1]]?.[n[0]];
      if (ch === undefined || solid.has(ch) || prev.has(key(n))) continue;
      if (blocked.has(key(n)) && !(n[0] === goal[0] && n[1] === goal[1])) continue;
      prev.set(key(n), key(c));
      queue.push(n);
    }
  }
  return undefined;
}

const dist2 = (a: Entity, b: Entity) => (a.pos.x - b.pos.x) * (a.pos.x - b.pos.x) + (a.pos.y - b.pos.y) * (a.pos.y - b.pos.y);

/** 숙련 봇: 피어 있는 가장 가까운 꽃 → 가득 차면 벌집. 말벌·침 주변 칸은 돌아간다 */
export const forager: Policy = (s: State, def: GameDef) => {
  if (s.scene === "title") return ["start"];
  const map = def.scenes?.[s.scene]?.tilemap;
  const all = entities(s);
  const bee = all.find((e) => has(e, C.bee));
  if (!map || !bee) return [];
  const ts = map.tileSize;
  const solid = new Set(Object.entries(map.legend).filter(([, t]) => t.solid).map(([ch]) => ch));
  const cellOf = (e: Entity): Cell => [Math.floor(e.pos.x / ts), Math.floor(e.pos.y / ts)];
  const flowers = all.filter((e) => has(e, C.flower) && fieldOf(e.components, F.flower.regrow) === 0);
  const hive = all.find((e) => has(e, C.hive));
  const full = vars(s)[V.carry] >= vars(s)[V.cap] || (vars(s)[V.carry] > 0 && (flowers.length === 0 || vars(s)[V.carry] + vars(s)[V.honey] >= vars(s)[V.goal]));
  const target = full ? hive : flowers.sort((a, b) => dist2(bee, a) - dist2(bee, b))[0];
  if (!target) return [];
  const blocked = new Set<string>();
  for (const d of all.filter((e) => has(e, C.wasp) || has(e, C.stinger))) {
    const [cx, cy] = cellOf(d);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) blocked.add(`${cx + dx},${cy + dy}`);
  }
  const start = cellOf(bee);
  blocked.delete(`${start[0]},${start[1]}`);
  const goal = cellOf(target);
  const step = nextCell(map.rows, solid, start, goal, blocked) ?? nextCell(map.rows, solid, start, goal, new Set());
  const aim = step ? { x: (step[0] + 0.5) * ts, y: (step[1] + 0.5) * ts } : target.pos;
  const out: string[] = [];
  const dx = aim.x - bee.pos.x;
  const dy = aim.y - bee.pos.y;
  if (dx > 3) out.push("right");
  if (dx < -3) out.push("left");
  if (dy > 3) out.push("down");
  if (dy < -3) out.push("up");
  return out;
};

export const bots = { idle, drifter, forager };
