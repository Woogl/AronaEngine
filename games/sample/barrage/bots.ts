// 플레이테스트 봇. idle 은 하한(가만히 있으면 진다), dodger 는 숙련 플레이어 흉내 (탄을 앞질러 보고 피하며 보스 밑을 지킨다), duo 는 둘이서 하는 판 (1번·2번 기체를 함께 몬다).
import { core } from "../../../engine/sim/ecs.ts";
import type { Policy } from "../../../engine/sim/headless.ts";
import type { GameDef, State } from "../../../engine/sim/types.ts";
import { C } from "./components.gen.ts";
import { clamp, len } from "../../../engine/sim/math.ts";

/** 시작만 누르고 아무것도 안 함 */
export const idle: Policy = (s) => (s.scene === "title" ? ["start"] : []);

const MOVES: [string[], number, number][] = [
  [[], 0, 0],
  [["left"], -1, 0],
  [["right"], 1, 0],
  [["up"], 0, -1],
  [["down"], 0, 1],
  [["left", "up"], -Math.SQRT1_2, -Math.SQRT1_2],
  [["right", "up"], Math.SQRT1_2, -Math.SQRT1_2],
  [["left", "down"], -Math.SQRT1_2, Math.SQRT1_2],
  [["right", "down"], Math.SQRT1_2, Math.SQRT1_2],
];
const LOOK = [3, 6, 10, 15, 22]; // 몇 틱 뒤를 볼지
const WALL = 90; // 벽에서 이만큼 안쪽을 선호

/** 기체 하나(ship 컴포넌트를 가진 첫 엔티티)가 이번 틱에 갈 방향: 이동 후보 9개마다 몇 틱 뒤 탄 위치(직선 예측)와 거리를 재 가장 안전한 쪽으로, 비슷하면 보스 밑(에서 가로로 side 만큼 옆)·아래쪽으로. 기체가 없으면 undefined */
function pilot(s: State, def: GameDef, ship: string, side: number): string[] | undefined {
  // 이동 속도·틱 길이·머물 높이는 game.json 에서 (inputMove speed, tickRate, 플레이어 시작 y)
  const speed = Number(def.systems.find((x) => x.use === "inputMove")?.with?.speed ?? 0) / def.tickRate;
  const homeY = def.initial.find((i) => i.prefab === "player")?.pos?.y ?? def.world.height;
  // 탄은 1,000발이 넘으므로 엔티티 객체(entities)를 만들지 않고 열을 직접 읽는다
  let p: { x: number; y: number; r: number } | undefined;
  let bossX: number | undefined;
  const near: { x: number; y: number; vx: number; vy: number; r: number }[] = [];
  for (const t of s.ecs.tables) {
    const c = core(t);
    if (t.components.includes(ship)) p = { x: c.x[0], y: c.y[0], r: c.w[0] / 2 };
    if (t.components.includes(C.boss)) bossX = c.x[0];
  }
  if (!p) return undefined;
  for (const t of s.ecs.tables) {
    if (!t.components.includes(C.bullet)) continue;
    const c = core(t);
    for (let i = 0; i < t.ids.length; i++)
      if (Math.abs(c.x[i] - p.x) < 140 && Math.abs(c.y[i] - p.y) < 140) near.push({ x: c.x[i], y: c.y[i], vx: c.vx[i], vy: c.vy[i], r: c.w[i] / 2 });
  }
  const { width, height } = def.world;
  let best: string[] = [];
  let bestCost = Infinity;
  for (const [actions, mx, my] of MOVES) {
    let cost = 0;
    for (const k of LOOK) {
      const x = clamp(p.x + mx * speed * k, 0, width);
      const y = clamp(p.y + my * speed * k, 0, height);
      for (const b of near) {
        const bx = b.x + (b.vx * k) / def.tickRate;
        const by = b.y + (b.vy * k) / def.tickRate;
        const reach = b.r + p.r + 6;
        const d = len(bx - x, by - y);
        const near2 = (reach * 2 - d) / reach;
        if (d < reach * 2) cost += near2 * near2 * (k <= 6 ? 60 : 10) / k;
      }
    }
    const x = p.x + mx * speed * 6;
    const y = p.y + my * speed * 6;
    const wall = (d: number) => (d < WALL ? ((WALL - d) / WALL) * ((WALL - d) / WALL) * 60 : 0); // 벽에 몰리면 피할 곳이 없다
    cost += (bossX !== undefined ? Math.abs(bossX + side - x) * 0.02 : 0) + Math.abs(homeY - y) * 0.01 + wall(x) + wall(width - x) + wall(height - y);
    if (cost < bestCost) {
      bestCost = cost;
      best = actions;
    }
  }
  return best;
}

/** 숙련 봇 (혼자): 탄을 앞질러 보고 피하며 보스 밑을 지킨다 */
export const dodger: Policy = (s, def) => (s.scene === "title" ? ["start"] : (pilot(s, def, C.first, 0) ?? []));

const SIDE = 44; // 둘이 할 때 보스 밑에서 좌우로 벌려 서는 거리
/** 둘이서: 1번·2번 기체를 같은 방법으로 따로 몬다. 2번은 시작하자마자 끼어든다 (start 를 한 틱 걸러 눌러 새로 누른 것이 되게) */
export const duo: Policy = (s, def) => {
  if (s.scene === "title") return ["start"];
  const two = pilot(s, def, C.second, SIDE);
  return [...(pilot(s, def, C.first, -SIDE) ?? []), ...(two ?? (s.sceneTick % 2 ? ["start"] : [])).map((a) => `2:${a}`)];
};

export const bots = { idle, duo, dodger }; // 마지막이 기본 봇 (sim·썸네일): 혼자 하는 판
