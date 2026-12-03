// 플레이테스트 봇 (약한 봇 → 숙련 봇 순). 타이틀에서는 start 로 시작한다.
import { entitiesWith } from "../../../engine/sim/ecs.ts";
import { angleOf, cosSin, len, wrapAngle } from "../../../engine/sim/math.ts";
import type { Policy } from "../../../engine/sim/headless.ts";
import type { Entity, GameDef, State } from "../../../engine/sim/types.ts";
import { C } from "./components.gen.ts";

/** 시작만 누르고 아무것도 안 함 */
export const idle: Policy = (s) => (s.scene === "play" ? [] : ["start"]);

type Pt = { x: number; y: number };

/** 바닥 평면의 방향 (dx, dy) 를 카메라(yaw) 기준 방향키로 (8방향) */
export function keysToward(s: State, dx: number, dy: number): string[] {
  const mag = len(dx, dy);
  if (mag < 1) return [];
  const [fx, fy] = cosSin(Number(s.players[0].vars.camYaw));
  const f = (dx * fx + dy * fy) / mag, r = (dx * -fy + dy * fx) / mag;
  const out: string[] = [];
  if (f > 0.38) out.push("up");
  else if (f < -0.38) out.push("down");
  if (r > 0.38) out.push("right");
  else if (r < -0.38) out.push("left");
  return out;
}

/** 걸어서 막혀 서 있을 때 (봇은 기억이 없으니 틱으로 나눠) 가려던 쪽 (dx, dy) 의 옆으로 비켜 걷는다: 왼쪽·오른쪽을 번갈아 (한쪽도 막혔으면 다른 쪽으로. 선 차·사람을 돌아간다) */
function aside(s: State, dx: number, dy: number): string[] {
  const side = Math.floor(s.tick / 120) % 2 ? 1 : -1;
  return keysToward(s, -dy * side, dx * side);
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
  if (near < 120) return s.tick % 2 ? ["ride"] : [];
  const [dx, dy] = [best.x - me.pos.x, best.y - me.pos.y];
  return len(me.vel.x, me.vel.y) < 20 && s.tick % 120 < 40 ? aside(s, dx, dy) : keysToward(s, dx, dy);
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
/** 봇이 꺾을 칸 앞에서 늦추는 속도 */
const CORNER = 300;

/** 차를 몰고 to 로 간다: 길 칸의 가장 짧은 길을 따라 오른쪽 차로(traffic 의 lane)로 (pass 면 앞에 선 차를 맞은편 차로로 앞지른다), 마지막 칸에서는 to 로 곧장 (막혀 서 있으면 잠깐 돌며 물러난다) */
export function driveTo(s: State, def: GameDef, to: Pt, pass = false): string[] {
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
  // pass 면: 바로 앞 차로에 같은 쪽으로 가다 선 차가 있을 때 맞은편 차로로 비켜 앞지른다 (따라가는 차를 놓치지 않게)
  const [fx, fy] = cosSin(angle);
  const blocked = pass && entitiesWith(s, C.driver).some((e) => {
    const [rx, ry] = [e.pos.x - car.pos.x, e.pos.y - car.pos.y], ahead = rx * fx + ry * fy, [ex, ey] = cosSin(Number(e.components.look?.angle ?? 0));
    return Math.abs(speed) < 60 && e.id !== car.id && ex * fx + ey * fy > 0 && ahead > 0 && ahead < size && Math.abs(rx * fy - ry * fx) < lane;
  });
  const side = blocked ? -lane : lane;
  let aim: Pt;
  if (path.length <= 1 && start === here) aim = to;
  else {
    // 다음 칸 (지금 칸이 길 밖이면 그 길 칸) 가운데에서 가는 쪽의 오른쪽 lane
    const next = start === here ? path[1] : path[0], from = start === here ? here : { x: next.x - Math.sign(next.x - here.x), y: next.y - Math.sign(next.y - here.y) };
    const dx = Math.sign(next.x - from.x), dy = Math.sign(next.y - from.y);
    aim = { x: (next.x + 0.5) * size - dy * side, y: (next.y + 0.5) * size + dx * side };
  }
  aim = around(s, car, aim);
  const turn = wrapAngle(angleOf(aim.x - car.pos.x, aim.y - car.pos.y) - angle);
  // 막혀 서 있으면 (봇은 기억이 없으니 틱으로 나눠) 잠깐 돌며 물러난다
  // 돌 쪽은 번갈아 바꾼다 (같은 쪽으로만 물러나면 같은 자리에 다시 박힌다)
  // 가끔 내렸다가 가까운 차에 다시 탄다 (끼었는지는 모른다: 다시 타며 방향·자리가 조금 바뀌어 풀릴 때가 있다. 제대로 된 빠져나오기는 월드 QA 봇에서)
  if (speed < 15 && s.held.includes("up") && s.tick % 900 === 0) return ["ride"];
  if (speed < 15 && s.tick % 150 < 60) return ["down", (turn > 0) !== (Math.floor(s.tick / 150) % 3 === 2) ? "left" : "right"];
  // 다음 칸에서 꺾는 길이면 미리 늦춘다 (빠르게 들어가면 모퉁이 건물에 박힌다)
  const i = start === here ? 1 : 0, corner = path.length > i + 1 && (path[i + 1].x - path[i].x !== Math.sign(path[i].x - here.x) || path[i + 1].y - path[i].y !== Math.sign(path[i].y - here.y));
  const keys = [(Math.abs(turn) > 100 || corner) && speed > CORNER ? "down" : "up"];
  if (turn > 6) keys.push("right");
  else if (turn < -6) keys.push("left");
  return keys;
}

/** 이만큼 (px) 앞까지 가는 길을 막은 차를 본다 */
const AVOID = 260;
/** me(모는 차·걷는 주인공)가 겨눈 곳으로 가는 곧은 길 앞 AVOID 안에 선 차(세워 둔 차, 서 있거나 마주 오는 교통 차)가 있으면 그 차 옆을 겨눈다:
 *  길 오른쪽에 있으면 왼쪽으로, 아니면 오른쪽으로 내 몸 반 + 그 차 몸 반 + 여유만큼 비킨다 (앞에 선 차를 들이받고 서로 기다리지 않게) */
function around(s: State, me: Entity, aim: Pt): Pt {
  const d = len(aim.x - me.pos.x, aim.y - me.pos.y);
  if (d < 1) return aim;
  const [ux, uy] = [(aim.x - me.pos.x) / d, (aim.y - me.pos.y) / d], mine = Math.max(me.collider.w, me.collider.h) / 2;
  let hit: { o: Entity; side: number; reach: number } | undefined, near = Math.min(d + mine, AVOID);
  for (const o of entitiesWith(s, C.boardable)) {
    if (o.id === me.id || o.components.beacon || o.vel.x * ux + o.vel.y * uy > 60) continue; // 따라갈 차(beacon)·같은 쪽으로 달려가는 차는 따라간다
    const [rx, ry] = [o.pos.x - me.pos.x, o.pos.y - me.pos.y], along = rx * ux + ry * uy, side = ry * ux - rx * uy;
    const reach = Math.abs(uy) * (o.collider.w / 2) + Math.abs(ux) * (o.collider.h / 2) + mine + 12;
    if (along > 0 && along < near && Math.abs(side) < reach) [hit, near] = [{ o, side, reach }, along];
  }
  if (!hit) return aim;
  const way = hit.side > 0 ? -1 : 1; // 오른쪽(+)에 있으면 왼쪽으로
  return { x: hit.o.pos.x - uy * way * hit.reach, y: hit.o.pos.y + ux * way * hit.reach };
}

/** 걸어서 to 로 간다: 길 칸의 가장 짧은 길을 따라 다음 칸 가운데로 (마지막 칸에서는 곧장) */
export function walkTo(s: State, def: GameDef, to: Pt): string[] {
  const me = entitiesWith(s, C.player)[0], tm = def.scenes?.[s.scene]?.tilemap ?? def.tilemap;
  if (!me || !tm || !("rows" in tm)) return [];
  const size = tm.tileSize, here = { x: Math.floor(me.pos.x / size), y: Math.floor(me.pos.y / size) };
  const path = roadPath(tm.rows, here, { x: Math.floor(to.x / size), y: Math.floor(to.y / size) });
  const next = around(s, me, path.length > 1 ? { x: (path[1].x + 0.5) * size, y: (path[1].y + 0.5) * size } : to);
  const [dx, dy] = [next.x - me.pos.x, next.y - me.pos.y];
  if (len(me.vel.x, me.vel.y) < 20 && s.tick % 120 < 40) return aside(s, dx, dy);
  return keysToward(s, dx, dy);
}

/** 드라이브 봇: 가장 가까운 차에 올라타 도시 가운데에서 먼 쪽 끝까지 몰고 간다 */
export const joyride: Policy = (s, def) => {
  if (s.scene !== "play") return ["start"];
  if (entitiesWith(s, C.player).length) return boardNearest(s);
  return driveTo(s, def, { x: def.world.width * 0.15, y: def.world.height * 0.15 });
};

/** 순회 봇의 들를 곳 간격 (칸) 과 한 곳에 주는 시간 (초: QA 의 stuck 기준 30초보다 짧게, 일찍 닿아 기다려도 끼임으로 잡히지 않게) */
const TOUR_STEP = 16, TOUR_SLOT = 25;

/** 도시 순회 봇 (월드 QA, npm run sim -- bayline --bot tour --qa): 도시를 TOUR_STEP 칸 격자로 나눈 들를 곳(가장 가까운 길 칸)을
 *  뱀 꼴 순서로 TOUR_SLOT 초씩 차례로 몰고 간다 (기억 없이 틱으로 지금 들를 곳을 정한다. 일찍 닿으면 그 자리에서 기다린다) */
export const tour: Policy = (s, def) => {
  if (s.scene !== "play") return ["start"];
  const tm = def.scenes?.[s.scene]?.tilemap ?? def.tilemap;
  if (!tm || !("rows" in tm)) return [];
  if (entitiesWith(s, C.player).length) return boardNearest(s);
  const stops = tourStops(tm.rows, tm.tileSize);
  const to = stops[Math.floor(s.tick / (TOUR_SLOT * def.tickRate)) % stops.length], me = entitiesWith(s, C.avatar)[0];
  if (!to || !me) return [];
  return len(to.x - me.pos.x, to.y - me.pos.y) < tm.tileSize ? (Number(me.components.wheel?.speed ?? 0) > 30 ? ["down"] : []) : driveTo(s, def, to);
};

/** 순회 봇이 들를 곳 (타일맵마다 한 번만 구한다) */
const tourCache = new WeakMap<readonly string[], Pt[]>();
function tourStops(rows: readonly string[], size: number): Pt[] {
  const hit = tourCache.get(rows);
  if (hit) return hit;
  const tm = { rows, tileSize: size };
  const stops: Pt[] = [];
  for (let gy = TOUR_STEP / 2, row = 0; gy < tm.rows.length; gy += TOUR_STEP, row++)
    for (let i = 0; i * TOUR_STEP + TOUR_STEP / 2 < tm.rows[0].length; i++) {
      const gx = (row % 2 ? Math.floor((tm.rows[0].length - TOUR_STEP / 2 - 1) / TOUR_STEP) - i : i) * TOUR_STEP + TOUR_STEP / 2;
      let best: Pt | undefined, near = Infinity;
      for (let y = gy - 4; y <= gy + 4; y++) for (let x = gx - 4; x <= gx + 4; x++) if (ROAD.test(tm.rows[y]?.[x] ?? " ") && len(x - gx, y - gy) < near) [best, near] = [{ x, y }, len(x - gx, y - gy)];
      if (best) stops.push({ x: (best.x + 0.5) * tm.tileSize, y: (best.y + 0.5) * tm.tileSize });
    }
  tourCache.set(rows, stops);
  return stops;
}

type Step = { at?: [number, number]; stop?: boolean; tail?: string; foot?: boolean };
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
    if (walking && len(to.x - me.pos.x, to.y - me.pos.y) < 600) return walkTo(s, def, to);
  } else {
    const st = use.list[mission].steps[Number(s.vars.step)];
    if (st.foot && st.at) {
      // 걸어서 가는 단계: 차에서 서서 내리고, 길 칸을 따라 걷는다
      if (!walking) return Math.abs(Number(me.components.wheel?.speed ?? 0)) > use.slow / 2 ? ["down"] : s.tick % 2 ? ["ride"] : [];
      return walkTo(s, def, spot(st.at));
    }
    if (st.tail) to = entitiesWith(s, C.beacon)[0]?.pos;
    else if (st.at) [to, stop] = [spot(st.at), !!st.stop];
  }
  if (walking) return boardNearest(s);
  if (!to) return [];
  const d = len(to.x - me.pos.x, to.y - me.pos.y), speed = Math.abs(Number(me.components.wheel?.speed ?? 0));
  // 세울 곳 가까이: 닿을 때까지 천천히, 닿으면 선다 (따라가는 차는 너무 붙지 않게)
  const tail = mission >= 0 && !!use.list[mission].steps[Number(s.vars.step)].tail, near = tail ? 350 : stop ? 700 : 0;
  if (d < near) {
    if (stop && d < use.radius * 0.6) return speed > use.slow / 2 ? ["down"] : [];
    const keys = driveTo(s, def, to, tail);
    // 따라가는 차 바로 뒤: 들이받지 않게 밟지 않고 방향만 맞춘다 (빠르면 늦춘다)
    if (tail && d < near * 0.7) return [...(speed > 150 ? ["down"] : []), ...keys.filter((k) => k === "left" || k === "right")];
    return speed > (stop ? 220 : 320) ? keys.filter((k) => k !== "up") : keys;
  }
  return driveTo(s, def, to, tail);
};

export const bots = { idle, joyride, tour, errands }; // 마지막(errands)이 썸네일·sim 기본 봇
