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

/** 차를 몰고 to 로 간다: 길 칸을 따라 네 방향으로만 가며, 칸마다 to 쪽 길을 고른다 (막혀 서 있으면 잠깐 뒤로) */
export function driveTo(s: State, def: GameDef, to: Pt): string[] {
  const car = entitiesWith(s, C.wheel)[0], tm = def.scenes?.[s.scene]?.tilemap ?? def.tilemap;
  if (!car || !tm || !("rows" in tm)) return [];
  // 오른쪽 차로: traffic 의 lane (가는 쪽의 오른쪽으로 칸 가운데에서)
  const lane = Number(def.scenes?.[s.scene]?.systems?.find((u) => u.use === "traffic")?.with?.lane ?? 0);
  const size = tm.tileSize, rows = tm.rows, angle = Number(car.components.look?.angle ?? 0), speed = Number(car.components.wheel?.speed ?? 0);
  const road = (x: number, y: number) => /[-|+^>v<Lr7J=:]/.test(rows[y]?.[x] ?? " ");
  const tx = Math.floor(car.pos.x / size), ty = Math.floor(car.pos.y / size);
  // 지금 칸이 길이 아니면 (주차장) 가장 가까운 길 칸 가운데로
  let aim: Pt;
  if (!road(tx, ty)) {
    let best = { x: tx, y: ty }, near = Infinity;
    for (let y = ty - 3; y <= ty + 3; y++) for (let x = tx - 3; x <= tx + 3; x++) if (road(x, y) && len(x - tx, y - ty) < near) [best, near] = [{ x, y }, len(x - tx, y - ty)];
    aim = { x: (best.x + 0.5) * size, y: (best.y + 0.5) * size };
  } else {
    // 네 방향 가운데 to 에 가까워지는 길 (돌아가기는 마지막)
    const heading = Math.round(wrapAngle(angle) / 90) * 90;
    const dirs = [0, 90, 180, 270].filter((a) => {
      const [dx, dy] = cosSin(a);
      return road(tx + Math.round(dx), ty + Math.round(dy));
    });
    const score = (a: number) => {
      const [dx, dy] = cosSin(a);
      const back = Math.abs(wrapAngle(a - heading)) > 135 ? size * 4 : 0;
      return len(to.x - (tx + 0.5 + Math.round(dx)) * size, to.y - (ty + 0.5 + Math.round(dy)) * size) + back;
    };
    const pick = dirs.sort((a, b) => score(a) - score(b))[0] ?? heading;
    const [dx, dy] = cosSin(pick);
    aim = { x: (tx + 0.5 + Math.round(dx) * 1.2) * size - Math.round(dy) * lane, y: (ty + 0.5 + Math.round(dy) * 1.2) * size + Math.round(dx) * lane };
  }
  const turn = wrapAngle(angleOf(aim.x - car.pos.x, aim.y - car.pos.y) - angle);
  // 막혀 서 있으면 (봇은 기억이 없으니 틱으로 나눠) 잠깐 돌며 물러난다
  if (Math.abs(speed) < 15 && s.tick % 150 < 45) return ["down", turn > 0 ? "left" : "right"];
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

export const bots = { idle, joyride };
