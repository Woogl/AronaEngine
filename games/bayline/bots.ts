// 플레이테스트 봇 (하한 → 상한 순). 타이틀에서는 start 로 시작한다.
import { entitiesWith } from "../../engine/sim/ecs.ts";
import { angleOf, cosSin, len, wrapAngle } from "../../engine/sim/math.ts";
import type { Policy } from "../../engine/sim/headless.ts";
import type { GameDef, State } from "../../engine/sim/types.ts";
import { C } from "./components.gen.ts";

/** 시작만 누르고 아무것도 안 함 */
export const idle: Policy = (s) => (s.scene === "play" ? [] : ["start"]);

type Pt = { x: number; y: number };

/** 바닥 평면의 방향 (dx, dy) 를 카메라(yaw) 기준 방향키로 (8방향) */
export function keysToward(s: State, dx: number, dy: number): string[] {
  const mag = len(dx, dy);
  if (mag < 1) return [];
  const [fx, fy] = cosSin(Number(s.vars.camYaw));
  const f = (dx * fx + dy * fy) / mag, r = (dx * -fy + dy * fx) / mag;
  const out: string[] = [];
  if (f > 0.38) out.push("up");
  else if (f < -0.38) out.push("down");
  if (r > 0.38) out.push("right");
  else if (r < -0.38) out.push("left");
  return out;
}

/** 걸어서 가장 가까운 차로 가 올라탄다 (타기는 한 틱 걸러 누른다: 새로 누른 것만 먹는다) */
export function boardNearest(s: State): string[] {
  const me = entitiesWith(s, C.player)[0];
  if (!me) return [];
  let best: Pt | undefined, near = Infinity;
  for (const c of entitiesWith(s, C.boardable)) {
    const d = len(c.pos.x - me.pos.x, c.pos.y - me.pos.y);
    if (d < near) [best, near] = [c.pos, d];
  }
  if (!best) return [];
  return near < 120 ? (s.tick % 2 ? ["ride"] : []) : keysToward(s, best.x - me.pos.x, best.y - me.pos.y);
}

/** 길 칸 사이의 가장 짧은 길 (네 방향, 너비 우선): from 칸에서 to 칸(길 아니면 가장 가까운 길 칸)까지 칸 목록, 없으면 빈 목록 */
function roadPath(rows: string[], from: Pt, to: Pt): Pt[] {
  const road = (x: number, y: number) => ROAD.test(rows[y]?.[x] ?? " ");
  const w = rows[0]?.length ?? 0, key = (x: number, y: number) => y * w + x;
  const prev = new Map<number, number>([[key(from.x, from.y), -1]]);
  const queue = [from];
  let best = from, near = Infinity;
  for (let i = 0; i < queue.length; i++) {
    const c = queue[i], d = len(c.x - to.x, c.y - to.y);
    if (d < near) [best, near] = [c, d];
    if (d === 0) break;
    for (const [dx, dy] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
      const n = { x: c.x + dx, y: c.y + dy };
      if (!road(n.x, n.y) || prev.has(key(n.x, n.y))) continue;
      prev.set(key(n.x, n.y), key(c.x, c.y));
      queue.push(n);
    }
  }
  const out: Pt[] = [];
  for (let k = key(best.x, best.y); k >= 0; k = prev.get(k) ?? -1) out.unshift({ x: k % w, y: Math.floor(k / w) });
  return out;
}
const ROAD = /[-|+^>v<Lr7J=:]/;

/** 차를 몰고 to 로 간다: 길 칸의 가장 짧은 길을 따라 오른쪽 차로(traffic 의 lane)로, 마지막 칸에서는 to 로 곧장 (막혀 서 있으면 잠깐 돌며 물러난다) */
export function driveTo(s: State, def: GameDef, to: Pt): string[] {
  const car = entitiesWith(s, C.wheel)[0], tm = def.scenes?.[s.scene]?.tilemap ?? def.tilemap;
  if (!car || !tm || !("rows" in tm)) return [];
  const lane = Number(def.scenes?.[s.scene]?.systems?.find((u) => u.use === "traffic")?.with?.lane ?? 0);
  const size = tm.tileSize, angle = Number(car.components.look?.angle ?? 0), speed = Number(car.components.wheel?.speed ?? 0);
  const here = { x: Math.floor(car.pos.x / size), y: Math.floor(car.pos.y / size) };
  const goal = { x: Math.floor(to.x / size), y: Math.floor(to.y / size) };
  let start = here;
  if (!ROAD.test(tm.rows[here.y]?.[here.x] ?? " ")) {
    // 주차장 등 길 밖: 가장 가까운 길 칸에서 시작
    let near = Infinity;
    for (let y = here.y - 3; y <= here.y + 3; y++) for (let x = here.x - 3; x <= here.x + 3; x++) if (ROAD.test(tm.rows[y]?.[x] ?? " ") && len(x - here.x, y - here.y) < near) [start, near] = [{ x, y }, len(x - here.x, y - here.y)];
  }
  const path = roadPath(tm.rows, start, goal);
  let aim: Pt;
  if (path.length <= 1 && start === here) aim = to;
  else {
    // 다음 칸 (지금 칸이 길 밖이면 그 길 칸) 가운데에서 가는 쪽의 오른쪽 lane
    const next = start === here ? path[1] : path[0], from = start === here ? here : { x: next.x - Math.sign(next.x - here.x), y: next.y - Math.sign(next.y - here.y) };
    const dx = Math.sign(next.x - from.x), dy = Math.sign(next.y - from.y);
    aim = { x: (next.x + 0.5) * size - dy * lane, y: (next.y + 0.5) * size + dx * lane };
  }
  const turn = wrapAngle(angleOf(aim.x - car.pos.x, aim.y - car.pos.y) - angle);
  // 막혀 서 있으면 (봇은 기억이 없으니 틱으로 나눠) 잠깐 돌며 물러난다
  if (speed < 15 && s.tick % 150 < 60) return ["down", turn > 0 ? "left" : "right"];
  const keys = [Math.abs(turn) > 100 && speed > 200 ? "down" : "up"];
  if (turn > 6) keys.push("right");
  else if (turn < -6) keys.push("left");
  return keys;
}

/** 드라이브 봇: 가장 가까운 차에 올라타 도시 가운데에서 먼 쪽 끝까지 몰고 간다 */
export const joyride: Policy = (s, def) => {
  if (s.scene !== "play") return ["start"];
  if (entitiesWith(s, C.player).length) return boardNearest(s);
  return driveTo(s, def, { x: def.world.width * 0.15, y: def.world.height * 0.15 });
};

type Step = { at?: [number, number]; stop?: boolean; tail?: string };
type Errand = { start: [number, number]; steps: Step[] };

/** 의뢰 봇: 다음 의뢰의 시작 자리로 가 단계를 차례로 해 낸다 (멀면 가까운 차를 타고 길을 따라, 세워야 하면 다가가며 늦춘다, 따라갈 차는 그 차 쪽으로) */
export const errands: Policy = (s, def) => {
  if (s.scene !== "play") return ["start"];
  const use = def.scenes?.[s.scene]?.systems?.find((u) => u.use === "missions")?.with as { list: Errand[]; radius: number; slow: number } | undefined;
  const me = entitiesWith(s, C.avatar)[0], size = def.scenes?.[s.scene]?.tilemap?.tileSize ?? 1;
  if (!use || !me) return [];
  const spot = ([tx, ty]: [number, number]) => ({ x: (tx + 0.5) * size, y: (ty + 0.5) * size });
  const mission = Number(s.vars.mission), walking = entitiesWith(s, C.player).length > 0;
  let to: Pt | undefined, stop = false;
  if (mission < 0) {
    const m = use.list[Number(s.vars.next)];
    if (!m) return [];
    to = spot(m.start);
    if (walking && len(to.x - me.pos.x, to.y - me.pos.y) < 600) return keysToward(s, to.x - me.pos.x, to.y - me.pos.y);
  } else {
    const st = use.list[mission].steps[Number(s.vars.step)];
    if (st.tail) to = entitiesWith(s, C.beacon)[0]?.pos;
    else if (st.at) [to, stop] = [spot(st.at), !!st.stop];
  }
  if (walking) return boardNearest(s);
  if (!to) return [];
  const d = len(to.x - me.pos.x, to.y - me.pos.y), speed = Math.abs(Number(me.components.wheel?.speed ?? 0));
  // 세울 곳 가까이: 닿을 때까지 천천히, 닿으면 선다 (따라가는 차는 너무 붙지 않게)
  const near = mission >= 0 && use.list[mission].steps[Number(s.vars.step)].tail ? 350 : stop ? 700 : 0;
  if (d < near) {
    if (stop && d < use.radius * 0.6) return speed > use.slow / 2 ? ["down"] : [];
    const keys = driveTo(s, def, to);
    return speed > (stop ? 220 : 320) ? keys.filter((k) => k !== "up") : keys;
  }
  return driveTo(s, def, to);
};

export const bots = { idle, joyride, errands };
