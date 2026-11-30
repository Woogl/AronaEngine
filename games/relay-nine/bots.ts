// 플레이테스트 봇. idle 은 하한(가만히 있으면 진다), clearer 는 숙련 플레이어 흉내 (길은 게임이 저절로 가니 마우스로 겨눠 쏘기만 한다: 날아오는 탄을 먼저, 그다음 가까운 로봇, 할 일이 없으면 보이는 보급품).
import { core, fieldCol, numCol, type SystemTable } from "../../engine/sim/ecs.ts";
import type { Policy } from "../../engine/sim/headless.ts";
import { angleOf } from "../../engine/sim/math.ts";
import type { State } from "../../engine/sim/types.ts";
import { C, V, vars } from "./components.gen.ts";

/** 시작만 누르고 아무것도 안 함 */
export const idle: Policy = (s) => (s.scene === "play" ? [] : ["start"]);

/** 겨눌 것: 바닥 자리, 가운데 높이, 맞는 폭의 절반 */
interface Aim {
  x: number;
  y: number;
  z: number;
  half: number;
}

/** 봇의 판단 기준 (게임 규칙이 아니라 숙련 플레이어 흉내): 한 틱에 마우스를 이 px 까지 민다, 맞는 폭의 이 몫 안으로 겨눠지면 쏜다, 이 px 안의 적 탄을 먼저 쏜다, 이 px 안이면 산탄총을 꺼낸다 */
const MOUSE_MAX = 120;
const AIM_SHARE = 0.6;
const ORB_WITHIN = 520;
const SHOTGUN_WITHIN = 300;

const tables = (s: State, tag: string) => s.ecs.tables.filter((t) => t.components.includes(tag)) as unknown as SystemTable[];

/** tag 엔티티를 겨눌 것으로 (keep 이 거짓인 행은 뺀다) */
function aims(s: State, tag: string, keep: (t: SystemTable, r: number) => boolean = () => true): Aim[] {
  const out: Aim[] = [];
  for (const t of tables(s, tag)) {
    const c = core(t), z = numCol(t, "height.z"), tall = numCol(t, "height.tall");
    for (let r = 0; r < t.ids.length; r++) if (keep(t, r)) out.push({ x: c.x[r], y: c.y[r], z: (z?.[r] ?? 0) + (tall?.[r] ?? 0) / 2, half: c.w[r] / 2 });
  }
  return out;
}

/** 바닥 위 선분 a→b 가 벽 상자를 지나는가 (보이나) */
function hitsWall(walls: SystemTable[], a: Aim, b: Aim): boolean {
  const dx = b.x - a.x, dy = b.y - a.y;
  for (const t of walls) {
    const c = core(t);
    for (let r = 0; r < t.ids.length; r++) {
      const x0 = c.x[r] - c.w[r] / 2, x1 = c.x[r] + c.w[r] / 2, y0 = c.y[r] - c.h[r] / 2, y1 = c.y[r] + c.h[r] / 2;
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

/** 숙련 봇: 가까운 적 탄 → 보이는 가까운 로봇·과녁 → (싸울 것이 없으면) 보이는 보급품 차례로 마우스로 겨눠 쏜다. 레일이 움직이는 동안에는 손을 놓는다 */
export const clearer: Policy = (s, def) => {
  if (s.scene !== "play") return ["start"];
  const v = vars(s);
  const pt = tables(s, C.player)[0];
  if (!pt || !pt.ids.length) return [];
  const systems = def.scenes?.play?.systems ?? [];
  const sens = Number(systems.find((x) => x.use === "lookAround")?.with?.sens);
  const eye = Number(systems.find((x) => x.use === "weapons")?.with?.eye);
  const me: Aim = { x: core(pt).x[0], y: core(pt).y[0], z: eye, half: 0 };
  const walls = tables(s, C.wall);
  const dist = (a: Aim) => Math.sqrt((a.x - me.x) * (a.x - me.x) + (a.y - me.y) * (a.y - me.y));
  const near = (list: Aim[]) => list.filter((a) => !hitsWall(walls, me, a)).sort((a, b) => dist(a) - dist(b))[0];
  const living = (t: SystemTable, r: number) => fieldCol(t, "fsm.state")?.[r] !== "dead";
  const orb = near(aims(s, C.orb).filter((a) => dist(a) < ORB_WITHIN));
  const foe = near(aims(s, C.foe, living));
  const loot = (v[V.wave] as number) >= 0 ? near(aims(s, C.pickup, (t, r) => fieldCol(t, "pickup.kind")?.[r] !== "health" || v[V.hp] < v[V.maxHp])) : undefined;
  const goal = orb ?? foe ?? loot;
  if (!goal) return [];
  const out: string[] = [];
  const d = dist(goal);
  const dy = ((((angleOf(goal.x - me.x, goal.y - me.y) - (v[V.yaw] as number)) % 360) + 540) % 360) - 180;
  const dp = angleOf(d, me.z - goal.z) - (v[V.pitch] as number);
  const mx = Math.max(-MOUSE_MAX, Math.min(MOUSE_MAX, Math.trunc(dy / sens))), my = Math.max(-MOUSE_MAX, Math.min(MOUSE_MAX, Math.trunc(dp / sens)));
  if (mx || my) out.push(`^${mx},${my}`);
  const within = angleOf(d, goal.half * AIM_SHARE); // 이 도 안이면 맞는다
  const want = goal === foe && d < SHOTGUN_WITHIN && v[V.hasShotgun] && v[V.shotgunAmmo] > 0 ? "shotgun" : v[V.rifleAmmo] > 0 ? "rifle" : "blaster";
  if (v[V.weapon] !== want && v[V.hasRifle] && s.tick % 2 === 0) out.push("swap");
  else if (Math.abs(dy) < within && Math.abs(dp) < within) out.push("fire");
  return out;
};

export const bots = { idle, clearer };
