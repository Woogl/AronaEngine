// 플레이테스트 봇. idle 은 하한(가만히 있으면 진다), clearer 는 숙련 플레이어 흉내 (마우스로 가까운 로봇을 겨눠 쏘고, 붙으면 물러나며 옆걸음으로 탄을 피하고, 다 잡으면 줍고 다음 방으로 걸어간다).
import { core, fieldCol, type SystemTable } from "../../engine/sim/ecs.ts";
import type { Policy } from "../../engine/sim/headless.ts";
import { angleOf } from "../../engine/sim/math.ts";
import type { GameDef, State } from "../../engine/sim/types.ts";
import { C, V, vars } from "./components.gen.ts";

/** 시작만 누르고 아무것도 안 함 */
export const idle: Policy = (s) => (s.scene === "play" ? [] : ["start"]);

interface Spot {
  x: number;
  y: number;
}
interface Room {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  sx: number;
  sy: number;
  dx: number;
  dy: number;
}

/** 봇의 판단 기준 (게임 규칙이 아니라 숙련 플레이어 흉내): 이 px 안으로 붙으면 물러난다, 이 도 안으로 겨눠지면 쏜다, 한 틱에 마우스를 이 px 까지 민다, 몸 반지름(벽 스침 여유), 길로 이 칸(CELL) 안의 물건만 주우러 간다, 이 px 안이면 산탄총을 꺼낸다 */
const BACK_OFF = 130;
const FIRE_WITHIN = 4;
const MOUSE_MAX = 120;
const BODY = 18;
const LOOT_STEPS = 30;
/** 길을 따라 이 칸 앞을 보고 걷는다 */
const LOOK_AHEAD = 3;
const SHOTGUN_WITHIN = 260;
/** 싸우는 동안 이 틱마다 옆걸음 방향을 바꾼다 (적 탄을 피하는 사람 흉내) */
const STRAFE_TICKS = 70;

const tables = (s: State, tag: string) => s.ecs.tables.filter((t) => t.components.includes(tag)) as unknown as SystemTable[];
const dist = (a: Spot, b: Spot) => Math.sqrt((a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y));

/** 바닥 위 선분 a→b 가 벽 상자(몸 반지름만큼 부풀림)를 지나는가 */
function hitsWall(walls: SystemTable[], a: Spot, b: Spot, pad: number): boolean {
  const dx = b.x - a.x, dy = b.y - a.y;
  for (const t of walls) {
    const c = core(t);
    for (let r = 0; r < t.ids.length; r++) {
      const x0 = c.x[r] - c.w[r] / 2 - pad, x1 = c.x[r] + c.w[r] / 2 + pad, y0 = c.y[r] - c.h[r] / 2 - pad, y1 = c.y[r] + c.h[r] / 2 + pad;
      let lo = 0, hi = 1;
      for (const [o, d, mn, mx] of [[a.x, dx, x0, x1], [a.y, dy, y0, y1]]) {
        if (d === 0) {
          if (o <= mn || o >= mx) lo = 2;
          continue;
        }
        const t0 = (mn - o) / d, t1 = (mx - o) / d;
        lo = Math.max(lo, Math.min(t0, t1));
        hi = Math.min(hi, Math.max(t0, t1));
      }
      if (lo < hi) return true;
    }
  }
  return false;
}

function roomsOf(def: GameDef): Room[] {
  const sys = def.scenes?.play?.systems?.find((x) => x.use === "rooms");
  return (sys?.with?.rooms ?? []) as unknown as Room[];
}

/** 살아 있는 적(과녁 포함)과 그 가운데 높이 */
function foes(s: State): Spot[] {
  const out: Spot[] = [];
  for (const t of tables(s, C.foe)) {
    const c = core(t), st = fieldCol(t, "fsm.state");
    for (let r = 0; r < t.ids.length; r++) if (st?.[r] !== "dead") out.push({ x: c.x[r], y: c.y[r] });
  }
  return out;
}

/** 숙련 봇: 보이는 가까운 적을 마우스로 겨눠 쏜다. 적이 없으면 가까운 물건을 줍고, 방을 되찾았으면 다음 방 출발 자리로 걷는다 (길은 봇이 벽을 보고 스스로 찾는다) */
export const clearer: Policy = (s, def) => {
  if (s.scene !== "play") return ["start"];
  const v = vars(s);
  const pt = tables(s, C.player)[0];
  if (!pt || !pt.ids.length) return [];
  const me = { x: core(pt).x[0], y: core(pt).y[0] };
  const walls = tables(s, C.wall);
  const seen = (p: Spot, pad: number) => !hitsWall(walls, me, p, pad);
  const out: string[] = [];
  const rooms = roomsOf(def);
  const n = v[V.room] as number;
  const yaw = v[V.yaw] as number;
  const sens = Number(def.scenes?.play?.systems?.find((x) => x.use === "lookAround")?.with?.sens);
  const look = (p: Spot) => {
    let d = angleOf(p.x - me.x, p.y - me.y) - yaw;
    d = ((d % 360) + 540) % 360 - 180;
    const px = Math.max(-MOUSE_MAX, Math.min(MOUSE_MAX, Math.trunc(d / sens)));
    const py = Math.trunc(-(v[V.pitch] as number) / sens);
    if (px || py) out.push(`^${px},${py}`);
    return Math.abs(d);
  };
  const enemy = foes(s).filter((f) => seen(f, 0)).sort((a, b) => dist(a, me) - dist(b, me))[0];
  if (enemy) {
    const off = look(enemy);
    const d = dist(enemy, me);
    const want = d < SHOTGUN_WITHIN && v[V.shotgunAmmo] > 0 ? "shotgun" : v[V.rifleAmmo] > 0 ? "rifle" : v[V.hasShotgun] && v[V.shotgunAmmo] > 0 ? "shotgun" : "blaster";
    if (v[V.weapon] !== want && s.tick % 2 === 0) out.push("swap");
    else if (off < FIRE_WITHIN) out.push("fire");
    if (d < BACK_OFF) out.push("down");
    out.push(Math.floor(s.tick / STRAFE_TICKS) % 2 ? "left" : "right");
    return out;
  }
  // 적이 안 보이면: 길이 가장 가까운 물건 (피가 가득하면 구급상자는 지나친다), 없으면 방을 되찾았을 때 다음 방 출발 자리, 싸우는 방이면 방 가운데
  const cur = rooms[n];
  if (!cur) return out;
  let best: Spot | undefined, bestSteps = LOOT_STEPS;
  for (const t of tables(s, C.pickup)) {
    const c = core(t), kind = fieldCol(t, "pickup.kind");
    for (let r = 0; r < t.ids.length; r++) {
      if (kind?.[r] === "health" && v[V.hp] >= v[V.maxHp]) continue;
      const p = { x: c.x[r], y: c.y[r] }, steps = stepsTo(def, walls, p, me);
      if (steps < bestSteps) [best, bestSteps] = [p, steps];
    }
  }
  const goal = best ?? ((v[V.wave] as number) < 0 ? { x: cur.sx, y: cur.sy } : { x: (cur.x0 + cur.x1) / 2, y: (cur.y0 + cur.y1) / 2 });
  if (dist(goal, me) < CELL / 2) return out;
  const next = seen(goal, BODY) ? goal : nextStep(def, walls, goal, me);
  if (look(next) < 30) out.push("up");
  return out;
};

/** 봇의 길 찾기 (게임 규칙이 아니라 사람이 지도를 아는 흉내): CELL px 격자에서 벽(몸 반지름만큼 부풀림)을 피해 goal 까지 몇 칸인지 칸마다 센다. 벽 수·goal 이 같으면 다시 세지 않는다 */
const CELL = 24;
const flows = new Map<string, { cols: number; steps: Int32Array }>();
function flow(def: GameDef, walls: SystemTable[], goal: Spot) {
  const cols = Math.ceil(def.world.width / CELL), rows = Math.ceil(def.world.height / CELL);
  const count = walls.reduce((k, t) => k + t.ids.length, 0);
  const gc = Math.floor(goal.x / CELL), gr = Math.floor(goal.y / CELL), key = `${count}:${gc},${gr}`;
  const hit = flows.get(key);
  if (hit) return hit;
  const blocked = new Uint8Array(cols * rows);
  const pad = BODY - 4;
  for (const t of walls) {
    const c = core(t);
    for (let r = 0; r < t.ids.length; r++) {
      const c0 = Math.max(0, Math.ceil((c.x[r] - c.w[r] / 2 - pad) / CELL - 0.5)), c1 = Math.min(cols - 1, Math.floor((c.x[r] + c.w[r] / 2 + pad) / CELL - 0.5));
      const r0 = Math.max(0, Math.ceil((c.y[r] - c.h[r] / 2 - pad) / CELL - 0.5)), r1 = Math.min(rows - 1, Math.floor((c.y[r] + c.h[r] / 2 + pad) / CELL - 0.5));
      for (let y = r0; y <= r1; y++) for (let x = c0; x <= c1; x++) blocked[y * cols + x] = 1;
    }
  }
  const steps = new Int32Array(cols * rows).fill(-1);
  const queue = [gr * cols + gc];
  steps[queue[0]] = 0;
  for (let i = 0; i < queue.length; i++) {
    const at = queue[i], x = at % cols, y = (at - x) / cols;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy, k = ny * cols + nx;
      if (nx < 0 || ny < 0 || nx >= cols || ny >= rows || blocked[k] || steps[k] >= 0) continue;
      steps[k] = steps[at] + 1;
      queue.push(k);
    }
  }
  const f = { cols, steps };
  flows.set(key, f);
  return f;
}

/** me 둘레 칸(3×3) 가운데 goal 까지 가장 적은 칸 수 (못 가면 큰 수) */
function around(f: { cols: number; steps: Int32Array }, p: Spot): { k: number; n: number } {
  const x = Math.floor(p.x / CELL), y = Math.floor(p.y / CELL);
  let k = -1, n = Number.MAX_SAFE_INTEGER;
  for (let dy = -1; dy <= 1; dy++)
    for (let dx = -1; dx <= 1; dx++) {
      const at = (y + dy) * f.cols + x + dx, st = f.steps[at];
      if (st >= 0 && st < n && x + dx >= 0 && x + dx < f.cols) [k, n] = [at, st];
    }
  return { k, n };
}

const stepsTo = (def: GameDef, walls: SystemTable[], goal: Spot, me: Spot) => around(flow(def, walls, goal), me).n;

/** goal 로 가는 길에서 몇 칸 앞 칸의 가운데 */
function nextStep(def: GameDef, walls: SystemTable[], goal: Spot, me: Spot): Spot {
  const f = flow(def, walls, goal);
  let { k } = around(f, me);
  if (k < 0) return goal;
  for (let i = 0; i < LOOK_AHEAD; i++) {
    const x = k % f.cols, y = (k - x) / f.cols;
    let down = k;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const at = (y + dy) * f.cols + x + dx;
      if (x + dx >= 0 && x + dx < f.cols && f.steps[at] >= 0 && f.steps[at] < f.steps[down]) down = at;
    }
    if (down === k) break;
    k = down;
  }
  const x = k % f.cols;
  return { x: (x + 0.5) * CELL, y: ((k - x) / f.cols + 0.5) * CELL };
}

export const bots = { idle, clearer };
