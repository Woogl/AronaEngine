// 플레이테스트 봇 (하한 → 상한 순). 타이틀·결과 화면에서는 start 로 넘어간다.
import { viewRow } from "../../engine/sim/ecs.ts";
import { cosSin } from "../../engine/sim/math.ts";
import { botPath, type Policy } from "../../engine/sim/headless.ts";
import type { Entity, State } from "../../engine/sim/types.ts";

/** 시작만 누르고 아무것도 안 함 */
export const idle: Policy = (s) => (s.scene === "play" ? [] : ["start"]);

/** 앞으로만 걷는다 (막히면 그대로) */
export const walker: Policy = (s) => (s.scene === "play" ? ["up"] : ["start"]);

/** 이 컴포넌트를 가진 엔티티만 읽는다 (entitiesWith 는 모든 엔티티를 읽어 걸러서, 소품이 많은 이 게임에서 매 틱 부르기엔 느리다) */
const entitiesWith = (s: State, name: string): Entity[] => s.ecs.tables.filter((t) => t.components.includes(name)).flatMap((t) => t.ids.map((_, r) => viewRow(t, r)));

const num = (e: Entity, path: string) => {
  const [c, f] = path.split(".");
  return Number(e.components[c]?.[f] ?? 0);
};
const str = (e: Entity, path: string) => {
  const [c, f] = path.split(".");
  return String(e.components[c]?.[f] ?? "");
};
const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.sqrt((a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y));

/** 월드 방향 (dx, dy) 로 가는 방향 액션 (카메라 yaw 기준) */
function steer(s: State, dx: number, dy: number): string[] {
  const [cy, sy] = cosSin(Number(s.vars.yaw));
  const n = Math.sqrt(dx * dx + dy * dy) || 1;
  const fwd = (dx * cy + dy * sy) / n, side = (-dx * sy + dy * cy) / n;
  const out: string[] = [];
  if (fwd > 0.38) out.push("up");
  if (fwd < -0.38) out.push("down");
  if (side > 0.38) out.push("right");
  if (side < -0.38) out.push("left");
  return out;
}

/** 골짜기 길 (봇이 아는 지도: 언덕을 넘지 않고 화톳불·안뜰 문을 지나 골렘 터까지) */
const WAY = [
  { x: 3000, y: 6200 },
  { x: 2500, y: 5400 },
  { x: 2350, y: 4700 },
  { x: 2600, y: 4150 },
  { x: 3300, y: 3500 },
  { x: 3250, y: 2800 },
  { x: 3000, y: 2300 },
  { x: 3000, y: 1300 },
  { x: 3000, y: 850 },
];

/** 가장 가까운 길 조각 (번호 i: WAY[i] → WAY[i+1]) */
function segment(p: { x: number; y: number }): number {
  let best = 0, bd = Infinity;
  for (let i = 0; i + 1 < WAY.length; i++) {
    const a = WAY[i], b = WAY[i + 1], ex = b.x - a.x, ey = b.y - a.y;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * ex + (p.y - a.y) * ey) / (ex * ex + ey * ey)));
    const d = dist(p, { x: a.x + ex * t, y: a.y + ey * t });
    if (d < bd) [bd, best] = [d, i];
  }
  return best;
}

/** 숙련 봇: 골짜기 길(WAY)을 따라 화톳불에 불을 붙이며 골렘에게 간다. 가까운 해골은 락온해 치고, 적이 휘두르기 시작하면 구르고, 피가 적으면 물러나 회복약을 마신다 */
export const knight: Policy = (s, def) => {
  if (s.scene !== "play") return ["start"];
  const me = entitiesWith(s, "player")[0];
  if (!me || str(me, "fsm.state") === "dead") return [];
  const v = s.vars, out: string[] = [];
  const all = entitiesWith(s, "foe");
  const foes = all.filter((f) => str(f, "fsm.state") !== "dead" && str(f, "fsm.state") !== "sleep" && Math.abs(num(f, "height.z") - num(me, "height.z")) < 200);
  const near = foes.map((f) => ({ f, d: dist(f.pos, me.pos) })).sort((a, b) => a.d - b.d)[0];
  const state = str(me, "fsm.state");
  if (near && near.d < 520) {
    const f = near.f, fs = str(f, "fsm.state"), reach = num(f, "foe.reach");
    if (!v.lock && s.tick % 2 === 0) out.push("lock");
    const danger = (fs === "atk" || fs === "slam") && near.d < Math.min(reach, 400) + 90 && num(f, "fsm.ticks") >= num(f, "foe.windup") - 14 && num(f, "fsm.ticks") < num(f, "foe.windup");
    if (danger && Number(v.st) > 20) return [...out, "roll"];
    if (Number(v.hp) < 50 && Number(v.flasks) > 0) {
      const calm = foes.every((g) => dist(g.pos, me.pos) > 260 || !["atk", "slam", "chase"].includes(str(g, "fsm.state")) || (str(g, "foe.kind") === "ma" && str(g, "fsm.state") === "chase"));
      if (calm) return state === "idle" ? [...out, "heal"] : out;
      if (state === "idle" && Number(v.st) > 25 && near.d < 160) return [...out, ...steer(s, me.pos.x - f.pos.x, me.pos.y - f.pos.y), "roll"];
      return [...out, ...steer(s, me.pos.x - f.pos.x, me.pos.y - f.pos.y)];
    }
    if (near.d > 105) return [...out, ...steer(s, f.pos.x - me.pos.x, f.pos.y - me.pos.y), ...(near.d > 300 ? ["run"] : [])];
    if (Number(v.st) > 30 && s.tick % 6 === 0) out.push(num(f, "foe.poise") > 4 && Number(v.st) > 60 ? "heavy" : "attack");
    return out;
  }
  if (v.lock && s.tick % 2 === 0) out.push("lock");
  // 길 위의 불 안 붙은 화톳불은 붙이고 간다
  const fire = entitiesWith(s, "bonfire").find((b) => num(b, "bonfire.lit") === 0 && dist(b.pos, me.pos) < 400);
  if (fire && dist(fire.pos, me.pos) < 110) return state === "idle" && s.tick % 2 === 0 ? [...out, "use"] : out;
  if (Number(v.hp) < 60 && Number(v.flasks) > 0 && state === "idle") return [...out, "heal"];
  const i = segment(me.pos), end = WAY[Math.min(WAY.length - 1, i + 1)];
  const goal = fire?.pos ?? (dist(end, me.pos) < 120 && i + 2 < WAY.length ? WAY[i + 2] : end);
  const next = botPath(def, me.pos, goal)[0] ?? goal;
  return [...out, ...steer(s, next.x - me.pos.x, next.y - me.pos.y)];
};

export const bots = { idle, walker, knight };
