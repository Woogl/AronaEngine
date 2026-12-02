// Iron Lizard 봇. idle 은 하한(가만히 있으면 진다), commando 는 계속 쏘며 오른쪽으로 달리고,
// 몇 가지 움직임(가기·서기·숙이기·물러서기 × 점프)을 앞으로 몇 틱 굴려 보아 적 탄·적에 안 닿는 쪽(밟기는 괜찮음)을 고른다.
import { systems } from "./systems.gen.ts";
import { entities } from "../../../engine/sim/ecs.ts";
import type { Policy } from "../../../engine/sim/headless.ts";
import { has } from "../../../engine/sim/components.ts";
import { solidAt } from "../../../engine/sim/tilemap.ts";
import type { Entity, GameDef, State } from "../../../engine/sim/types.ts";
import { C } from "./components.gen.ts";

const onMenu = (s: State) => s.scene !== "mission";
const HORIZON = 45; // 몇 틱 앞을 볼지

/** 시작만 누르고 아무것도 안 함 */
export const idle: Policy = (s) => (onMenu(s) ? ["jump"] : []);

/** game.json 의 조작·중력 수치 (who: 병사 soldier 또는 전차 tank) */
function physics(def: GameDef, who: string = C.soldier) {
  const tagged = (tag: unknown, c: string) => tag === c || (Array.isArray(tag) && tag.includes(c));
  const mine = (use: string, c = who) => def.systems.find((x) => x.use === use && tagged(x.with?.tag, c))?.with ?? {};
  const grav = mine("gravity", C.player);
  const stompWith = def.systems.find((x) => x.use === "stomp")?.with ?? {};
  const headMargin = Number(stompWith.headMargin ?? systems.stomp.shape.headMargin.default);
  return { speed: Number(mine("inputMove").speed), jump: Number(mine("jump").jump), g: Number(grav.g), maxFall: Number(grav.maxFall), headMargin };
}

/** x 아래로 처음 만나는 단단한 타일 위 (수류탄 착지 예측) */
function groundBelow(def: GameDef, x: number, y: number): number {
  const ts = def.tilemap!.tileSize;
  for (let yy = y; yy < def.world.height; yy += 4) if (solidAt(def, x, yy)) return Math.floor(yy / ts) * ts - 4;
  return def.world.height;
}

/** dir(-1·0·1) 로 움직이고 jump 하면 (duck 이면 그 자리에서 숙이면) 몇 틱 뒤 처음 위험한 것에 닿는지 (안 닿으면 Infinity) */
function firstHit(def: GameDef, p: Entity, danger: Entity[], dir: number, jump: boolean, duck = false): number {
  const { speed, jump: jv, g, maxFall, headMargin } = physics(def, has(p, C.tank) ? C.tank : C.soldier);
  const dt = 1 / def.tickRate;
  const grenadeG = Number(def.systems.find((x) => x.use === "gravity" && x.with?.tag === C.grenade)?.with?.g ?? 0);
  const blast = { w: 0, h: 0, ...def.prefabs.explosion?.collider };
  const [blastW, blastH] = [blast.w, blast.h];
  const duckH = Number(def.systems.find((x) => x.use === "crouch")?.with?.duckHeight ?? p.collider.h);
  const h = duck ? duckH : p.collider.h;
  let x = p.pos.x, y = p.pos.y + (p.collider.h - h) / 2; // 숙이면 발은 그대로, 몸이 낮아진다
  let vy = jump && p.onGround ? -jv : p.vel.y;
  let ground = !!p.onGround && !jump;
  const hw = p.collider.w / 2, hh = h / 2;
  for (let k = 1; k <= HORIZON; k++) {
    const nx = x + dir * speed * dt;
    if (!solidAt(def, nx + dir * hw, y)) x = nx;
    if (!ground) {
      vy = Math.min(maxFall, vy + g * dt);
      const ny = y + vy * dt;
      if (vy > 0 && (solidAt(def, x - hw + 1, ny + hh) || solidAt(def, x + hw - 1, ny + hh))) ground = true;
      else y = ny;
    } else if (!solidAt(def, x, y + hh + 2)) ground = false;
    for (const e of danger) {
      let ex = e.pos.x + e.vel.x * dt * k, ey = e.pos.y + e.vel.y * dt * k;
      let ew = e.collider.w, eh = e.collider.h;
      if (has(e, C.grenade)) {
        // 수류탄: 중력으로 떨어지다 땅에서 멈추고, 신관이 다 타면 폭발 크기로 커진다
        const t = dt * k;
        if (e.onGround) [ex, ey] = [e.pos.x, e.pos.y];
        else ey = Math.min(e.pos.y + e.vel.y * t + 0.5 * grenadeG * t * t, groundBelow(def, ex, e.pos.y));
        const fuse = Number(e.components.fuse?.ticks ?? 0);
        if (k >= fuse - 2) [ew, eh] = [blastW + 8, blastH + 8];
      }
      if (Math.abs(ex - x) >= hw + ew / 2 + 2 || Math.abs(ey - y) >= hh + eh / 2 + 2) continue;
      // 적 몸통에 위에서 떨어지며 닿으면 밟기라 안전하다
      if (has(e, C.enemy) && vy > 0 && y + hh - vy * dt <= ey - e.collider.h / 2 + headMargin) continue;
      return k;
    }
  }
  return Infinity;
}

export const commando: Policy = (s, def) => {
  if (onMenu(s)) return ["jump"];
  const all = entities(s);
  const p = all.find((e) => has(e, C.player));
  if (!p) return [];
  const ts = def.tilemap!.tileSize;
  const near = (e: Entity, r: number) => Math.abs(e.pos.x - p.pos.x) < r && Math.abs(e.pos.y - p.pos.y) < r;
  const blinking = Number(p.components.life?.safe ?? 0) > 0; // 되살아난 뒤 무적
  // 위험: 근처 적 탄, 그리고 (무적이 아니면) 적 몸통
  const danger = all.filter((e) => ((has(e, C.bullet) || has(e, C.explosion) || has(e, C.grenade) || has(e, C.wave)) && near(e, 260)) || (!blinking && has(e, C.enemy) && near(e, 200)));
  // 하고 싶은 쪽: 보스가 가까우면 거리를 두고 마주 보며 쏘고, 포탑 앞에서는 멈춰 쏘고, 아니면 오른쪽
  const boss = all.find((e) => has(e, C.boss) && Math.abs(e.pos.x - p.pos.x) < 420);
  let want = 1;
  if (boss) {
    const toward = Math.sign(boss.pos.x - p.pos.x) || 1;
    const dist = Math.abs(boss.pos.x - p.pos.x);
    want = dist > 220 || (p.facing ?? 1) !== toward ? toward : 0;
  } else if (all.some((e) => has(e, C.trooper) && e.pos.x < p.pos.x && p.pos.x - e.pos.x < ts * 3 && Math.abs(e.pos.y - p.pos.y) < ts)) want = -1; // 등 뒤의 병사는 돌아서서 쏜다
  else if (p.facing === 1 && all.some((e) => (has(e, C.turret) || has(e, C.wallgun)) && e.pos.x > p.pos.x && e.pos.x - p.pos.x < ts * 6 && Math.abs(e.pos.y - p.pos.y) < ts * 0.4)) want = 0;
  const feet = p.pos.y + p.collider.h / 2;
  // 앞에 벽이 있거나 병사가 가까우면 뛰어 넘거나 밟는다
  const trooper = all.some((e) => has(e, C.trooper) && (e.pos.x - p.pos.x) * want > 0 && Math.abs(e.pos.x - p.pos.x) < ts * 1.6 && Math.abs(e.pos.y - p.pos.y) < ts);
  const wall = want !== 0 && (trooper || solidAt(def, p.pos.x + want * (p.collider.w / 2 + ts * 0.5), feet - 4));
  // 후보: (원하는 쪽, 점프?) 를 먼저, 그다음 서기·물러서기·(서 있고 싶을 때) 앞으로. 가장 늦게 닿는(안 닿으면 최고) 것, 같으면 앞 후보
  const inTank = has(p, C.tank);
  const back = want === 0 ? -1 : -want;
  const cands: [number, boolean, boolean][] = [[want, wall, false], [want, !wall, false], [0, false, true], [0, false, false], [0, true, false], [back, false, false], [back, true, false], [-back, false, false], [-back, true, false]];
  let best = cands[0];
  let bestT = -1;
  for (const [dir, jump, duck] of cands) {
    if (((jump || duck) && !p.onGround) || (inTank && (duck || dir * (want || 1) < 0))) continue; // 전차는 숙이지 못하고, 장갑으로 버티며 물러서지 않는다
    const t = firstHit(def, p, danger, dir, jump, duck);
    if (t > bestT) {
      best = [dir, jump, duck];
      bestT = t;
    }
    if (t === Infinity) break;
  }
  // 권총은 누를 때마다 한 발이라 손가락으로 연타하듯 한 틱씩 떼었다 누른다 (기관총은 누르고 있으면 계속 나간다)
  const out = s.tick % 2 === 0 || inTank || Number(p.components.gun?.ammo ?? 0) > 0 ? ["fire"] : []; // 전차 기관포도 누르고 있으면 계속
  if (inTank && s.tick % 30 === 0) out.push("bomb"); // 전차 포는 폭탄 버튼을 누를 때마다
  // 폭탄: 앞쪽 몇 칸 안에 포탑·벽 포대가 있으면 던진다 (같은 높이, 쉬었다가)
  else if (s.tick % 40 === 0 && Number(p.components.gun?.bombs ?? 0) > 0 && all.some((e) => (has(e, C.turret) || has(e, C.wallgun)) && (e.pos.x - p.pos.x) * (p.facing ?? 1) > ts && Math.abs(e.pos.x - p.pos.x) < ts * 4 && Math.abs(e.pos.y - p.pos.y) < ts)) out.push("bomb");
  if (best[2]) out.push("down");
  // 머리 위 비행 적(비행 로봇·운반기)은 위로 (달리는 중이면 대각선으로) 겨눈다
  // (앞에 몸 높이의 적이 가까우면 그쪽이 먼저)
  else {
    const ahead = all.some((e) => has(e, C.enemy) && !has(e, C.flyer) && Math.abs(e.pos.y - p.pos.y) < ts && (e.pos.x - p.pos.x) * (p.facing ?? 1) > 0 && Math.abs(e.pos.x - p.pos.x) < ts * 5);
    // 높은 곳(상자·발판 위)의 적이 앞에 있으면 대각선 위로 겨눈다 (키 큰 보스는 앞으로 쏴도 맞는다)
    const high = all.some((e) => has(e, C.enemy) && !has(e, C.flyer) && !has(e, C.boss) && e.pos.y < p.pos.y - ts * 0.6 && (e.pos.x - p.pos.x) * (p.facing ?? 1) > 0 && Math.abs(e.pos.x - p.pos.x) < ts * 4);
    if ((!ahead && all.some((e) => has(e, C.flyer) && e.pos.y < p.pos.y - ts && Math.abs(e.pos.x - p.pos.x) < ts * 3)) || (!ahead && high)) out.push("up");
  }
  if (best[0] > 0) out.push("right");
  if (best[0] < 0) out.push("left");
  if (best[1] || (p.vel.y < 0 && !p.onGround)) out.push("jump"); // 올라가는 동안 끝까지 누름
  return out;
};

export const bots = { idle, commando };
