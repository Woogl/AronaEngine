// Tinpot Commando 봇. idle 은 하한(가만히 있으면 진다), commando 는 계속 쏘며 오른쪽으로 달리고 벽·적·날아오는 탄을 뛰어넘고 보스와는 거리를 둔다.
import { entities } from "../../engine/sim/ecs.ts";
import type { Policy } from "../../engine/sim/headless.ts";
import { has } from "../../engine/sim/components.ts";
import { solidAt } from "../../engine/sim/tilemap.ts";
import type { Entity, State } from "../../engine/sim/types.ts";
import { C } from "./components.gen.ts";

const onMenu = (s: State) => s.scene !== "mission";

/** 시작만 누르고 아무것도 안 함 */
export const idle: Policy = (s) => (onMenu(s) ? ["jump"] : []);

export const commando: Policy = (s, def) => {
  if (onMenu(s)) return ["jump"];
  const all = entities(s);
  const p = all.find((e) => has(e, C.player));
  if (!p) return [];
  const out = ["fire"];
  if (p.vel.y < 0 && !p.onGround) out.push("jump"); // 올라가는 동안 끝까지 누름
  const ts = def.tilemap!.tileSize;
  const feet = p.pos.y + p.size.y / 2;
  /** 몸 높이로 날아오는 적 탄이 range px 안에 있다 */
  const incoming = (range: number) =>
    all.some((e: Entity) => has(e, C.bullet) && Math.abs(e.pos.y - p.pos.y) < 24 && Math.abs(e.pos.x - p.pos.x) < range && e.vel.x * (p.pos.x - e.pos.x) > 0);
  const boss = all.find((e) => has(e, C.boss));
  if (boss && Math.abs(boss.pos.x - p.pos.x) < 420) {
    const dir = Math.sign(boss.pos.x - p.pos.x) || 1;
    const dist = Math.abs(boss.pos.x - p.pos.x);
    const key = dir > 0 ? "right" : "left";
    if (dist > 220 || (p.facing ?? 1) !== dir) out.push(key);
    if (p.onGround && (incoming(50) || dist < 90)) out.push("jump", key);
    return out;
  }
  const front = p.pos.x + p.size.x / 2;
  const ahead = (e: Entity, tiles: number) => e.pos.x > p.pos.x && e.pos.x - p.pos.x < ts * tiles && Math.abs(e.pos.y - p.pos.y) < ts;
  // 포탑 앞에서는 멈춰 서서 쏴 부순다
  const turretAhead = p.onGround && p.facing === 1 && all.some((e) => has(e, C.turret) && ahead(e, 3.5));
  if (!turretAhead) out.push("right");
  const wall = solidAt(def, front + ts * 0.5, feet - 4);
  const enemy = all.some((e) => has(e, C.walker) && ahead(e, 1.6));
  if (p.onGround && (wall || enemy || incoming(110))) out.push("jump");
  return out;
};

export const bots = { idle, commando };
