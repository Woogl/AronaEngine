// 플레이테스트 봇 (하한 → 상한 순). 타이틀에서는 start 로 시작한다.
import { entitiesWith } from "../../engine/sim/ecs.ts";
import type { Policy } from "../../engine/sim/headless.ts";
import type { Entity, GameDef, State } from "../../engine/sim/types.ts";
import { C } from "./components.gen.ts";

/** 시작만 누르고 아무것도 안 함 */
export const idle: Policy = (s) => (s.scene === "play" ? [] : ["start"]);

type Pt = { x: number; y: number };
const span = (a: Pt, b: Pt) => Math.sqrt((a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y));
/** 운전 솜씨: 차선 가운데까지 옆으로 비킬 거리, 앞을 보는 거리, 길 위라고 보는 폭, 모퉁이를 돌기 시작하는 거리, 손님 앞에 서는 거리, 모퉁이 속력, 막혔다고 보는 속력과 물러나는 주기·틱 */
const LANE = 38, AHEAD = 220, ON_ROAD = 115, TURN = 120, STOP = 70, CORNER = 150, JAM = 12, CYCLE = 150, BACK = 50;

/** 길(격자)을 따라 to (가로 길 옆의 한 점)까지 몰고 가 그 앞에 서는 조작. 유턴은 못 하니 (길이 좁다) 지나친 곳은 구역을 돌아서 간다 */
export function driveTo(s: State, def: GameDef, to: Pt): string[] {
  const cab = entitiesWith(s, C.player)[0];
  if (!cab) return [];
  const me = cab.pos, speed = Number(cab.components.car?.speed ?? 0);
  // 길은 구역(stream.cell)마다 하나: 가운데 선은 n × block + half, 0 ~ last 번
  const ts = def.tilemap && "tileSize" in def.tilemap ? def.tilemap.tileSize : 1, block = def.stream?.cell ?? ts, half = ts / 2;
  const last = Math.round((def.world.width - ts) / block);
  const line = (n: number) => n * block + half, clamp = (n: number) => Math.max(0, Math.min(last, n)), nearest = (v: number) => clamp(Math.round((v - half) / block));
  /** v 에서 dir 쪽으로 처음 만나는 길 번호 (지금 들어선 교차로 포함) */
  const ahead = (v: number, dir: number) => clamp(dir > 0 ? Math.ceil((v - half - TURN / 2) / block) : Math.floor((v - half + TURN / 2) / block));
  // 차가 보는 쪽 (tilt 의 앞 +x)
  const q = cab.components.tilt, [qx, qy, qz, qw] = q ? [Number(q.x), Number(q.y), Number(q.z), Number(q.w)] : [0, 0, 0, 1];
  const fx = 1 - 2 * (qy * qy + qz * qz), fy = 2 * (qx * qy + qw * qz);
  const row = nearest(me.y), col = nearest(me.x), rowTo = nearest(to.y);
  const onH = Math.abs(me.y - line(row)) < ON_ROAD, onV = Math.abs(me.x - line(col)) < ON_ROAD;
  let aim: Pt, left = Infinity, final = false; // left: 다음 모퉁이(또는 손님)까지 남은 거리
  if (onH && (!onV || Math.abs(fx) >= Math.abs(fy))) {
    const sx = fx >= 0 ? 1 : -1, lane = line(row) + sx * LANE;
    if (row === rowTo && (to.x - me.x) * sx > 0) [aim, left, final] = [{ x: me.x + sx * Math.min(AHEAD, Math.abs(to.x - me.x)), y: lane }, Math.abs(to.x - me.x), true];
    else {
      // 돌 모퉁이: 앞쪽 길 가운데 손님 쪽에 가장 가까운 것 (같은 길에서 지나쳤으면 바로 다음 모퉁이), 거기서 손님이 있는 길 쪽으로
      const first = ahead(me.x, sx);
      let c = first;
      if (row !== rowTo) for (let k = first; k >= 0 && k <= last; k += sx) if (Math.abs(to.x - line(k)) < Math.abs(to.x - line(c))) c = k;
      const sy = row === rowTo ? (row > 0 ? -1 : 1) : line(rowTo) > me.y ? 1 : -1;
      left = (line(c) - me.x) * sx;
      aim = left > TURN ? { x: me.x + sx * Math.min(AHEAD, left), y: lane } : { x: line(c) - sy * LANE, y: me.y + sy * AHEAD };
    }
  } else if (onV) {
    const sy = fy >= 0 ? 1 : -1, lane = line(col) - sy * LANE;
    // 손님이 있는 길이 앞이면 거기서, 뒤면 바로 다음 모퉁이에서 손님 쪽으로 돈다
    const r = (line(rowTo) - me.y) * sy > -TURN / 2 ? rowTo : ahead(me.y, sy), sx = to.x > me.x ? 1 : -1;
    left = (line(r) - me.y) * sy;
    aim = left > TURN ? { x: lane, y: me.y + sy * Math.min(AHEAD, left) } : { x: me.x + sx * AHEAD, y: line(r) + sx * LANE };
  } else aim = Math.abs(me.y - line(row)) < Math.abs(me.x - line(col)) ? { x: me.x + (fx >= 0 ? AHEAD : -AHEAD), y: line(row) } : { x: line(col), y: me.y + (fy >= 0 ? AHEAD : -AHEAD) }; // 길 밖: 가까운 길로
  const dx = aim.x - me.x, dy = aim.y - me.y, len = Math.sqrt(dx * dx + dy * dy) || 1;
  const dot = (fx * dx + fy * dy) / len, cross = (fx * dy - fy * dx) / len;
  // 막혔으면 잠깐 뒤로 빼며 반대로 꺾는다
  if (Math.abs(speed) < JAM && s.tick % CYCLE >= CYCLE - BACK && span(to, me) > STOP * 2) return ["down", cross > 0 ? "left" : "right"];
  const out: string[] = [];
  if (cross > 0.05 || (dot < 0 && cross >= 0)) out.push("right");
  else if (cross < -0.05 || dot < 0) out.push("left");
  const want = final ? (left < STOP ? 0 : Math.min(900, (left - STOP) * 1.5 + 60)) : Math.max(CORNER, (left - TURN) * 1.1);
  if (speed < want) out.push("up");
  else if (speed > want + 50) out.push("down");
  return out;
}

/** 숙련 봇: 가장 가까운 손님에게 가서 태우고 목적지에 내려 준다 */
export const cabbie: Policy = (s, def) => {
  if (s.scene !== "play") return ["start"];
  const me = entitiesWith(s, C.player)[0]?.pos, goals = entitiesWith(s, C.goal);
  const to = me && (goals.length ? goals : entitiesWith(s, C.customer)).reduce<Entity | undefined>((a, b) => (!a || span(b.pos, me) < span(a.pos, me) ? b : a), undefined);
  return to ? driveTo(s, def, to.pos) : [];
};

export const bots = { idle, cabbie };
