// Relay Nine 전용 시스템 (게임 규칙): 1인칭 시점·걷기, 눈 높이 카메라, 히트스캔 무기, 로봇의 길 찾기·공격, 적 탄, 줍기, 방·웨이브·문 진행, 손에 든 총 그림, 타이틀 카메라.
import { core, fieldCol, numCol, type SystemTable } from "../../engine/sim/ecs.ts";
import { angleOf, cosSin } from "../../engine/sim/math.ts";
import { arr, dict, emits, num, obj, ref, str, system, tags } from "../../engine/sim/params.ts";
import type { Ctx, SystemRegistry } from "../../engine/sim/types.ts";
import { V, vars } from "./components.gen.ts";

type V3 = [number, number, number];
/** 바닥 사각형 × 높이 구간 (벽·로봇·과녁을 맞히는 상자) */
interface Box {
  id: number;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  z0: number;
  z1: number;
}

const boxOf = (t: SystemTable, r: number, pad = 0): Box => {
  const c = core(t), z = numCol(t, "height.z")?.[r] ?? 0;
  return { id: t.ids[r], x0: c.x[r] - c.w[r] / 2 - pad, x1: c.x[r] + c.w[r] / 2 + pad, y0: c.y[r] - c.h[r] / 2 - pad, y1: c.y[r] + c.h[r] / 2 + pad, z0: z, z1: z + (numCol(t, "height.tall")?.[r] ?? 0) };
};

/** 반직선 o + d·t 가 상자에 처음 닿는 t (안 닿으면 Infinity, 시작점이 안에 있으면 0) */
function rayBox(o: V3, d: V3, b: Box): number {
  let lo = 0, hi = Infinity;
  const slab = (p: number, v: number, a: number, z: number) => {
    if (v === 0) return p >= a && p <= z;
    let t0 = (a - p) / v, t1 = (z - p) / v;
    if (t0 > t1) [t0, t1] = [t1, t0];
    lo = Math.max(lo, t0);
    hi = Math.min(hi, t1);
    return lo <= hi;
  };
  return slab(o[0], d[0], b.x0, b.x1) && slab(o[1], d[1], b.y0, b.y1) && slab(o[2], d[2], b.z0, b.z1) ? lo : Infinity;
}

/** 이 테이블들의 상자 */
const boxes = (ctx: Ctx, tag: string | readonly string[]): Box[] => ctx.rows(tag).map(({ t, row }) => boxOf(t, row));

/** o 에서 d 방향(단위 벡터)으로 len 안에 벽이 가로막는가 */
const blocked = (walls: Box[], o: V3, d: V3, len: number) => walls.some((w) => rayBox(o, d, w) < len);

/** 보는 방향 (단위 벡터): yaw 는 바닥 평면 각도, pitch 는 내려다보는 각도 */
function aim(yaw: number, pitch: number): V3 {
  const [cy, sy] = cosSin(yaw), [cp, sp] = cosSin(pitch);
  return [cp * cy, cp * sy, -sp];
}

/** 플레이어 (첫 엔티티) */
const playerRow = (ctx: Ctx) => ctx.rows("player")[0];

function hurtPlayer(ctx: Ctx, damage: number, event: string) {
  const v = vars(ctx.game);
  if (v[V.hp] <= 0) return;
  v[V.hp] = Math.max(0, v[V.hp] - damage);
  v[V.hurt] = 24;
  ctx.emit(event);
}

const fpsLook = system(
  { sens: num(), turn: num(), pitchMax: num() },
  "마우스 시점(ctx.mouseLook, 화면 px)으로 yaw·pitch 변수를 돌린다 (px 당 sens 도, 아래로 밀면 내려다본다). lookleft·lookright 를 누르면 초당 turn 도. pitch 는 ±pitchMax",
  (ctx, p) => {
    const v = vars(ctx.game);
    const m = ctx.mouseLook;
    let yaw = v[V.yaw] + (m ? m.x * p.sens : 0);
    if (ctx.input.has("lookleft")) yaw -= p.turn * ctx.dt;
    if (ctx.input.has("lookright")) yaw += p.turn * ctx.dt;
    v[V.yaw] = ((yaw % 360) + 360) % 360;
    v[V.pitch] = Math.max(-p.pitchMax, Math.min(p.pitchMax, v[V.pitch] + (m ? m.y * p.sens : 0)));
  },
);

const fpsWalk = system(
  { tag: tags(), speed: num(), accel: num() },
  "tag 엔티티를 보는 방향(yaw) 기준으로 걷게 한다: up 앞·down 뒤·left·right 옆걸음 (스틱이면 그 세기로). 속도는 초당 accel 배로 목표에 다가가고, 손을 떼면 1px/초 아래에서 멈춘다",
  (ctx, p) => {
    const v = vars(ctx.game);
    const [cy, sy] = cosSin(v[V.yaw]);
    let fwd = (ctx.input.has("up") ? 1 : 0) - (ctx.input.has("down") ? 1 : 0);
    let side = (ctx.input.has("right") ? 1 : 0) - (ctx.input.has("left") ? 1 : 0);
    if (ctx.stick) [fwd, side] = [-ctx.stick.y, ctx.stick.x];
    const len = Math.sqrt(fwd * fwd + side * side);
    if (len > 1) [fwd, side] = [fwd / len, side / len];
    const tx = (cy * fwd - sy * side) * p.speed, ty = (sy * fwd + cy * side) * p.speed;
    const k = Math.min(1, p.accel * ctx.dt);
    for (const t of ctx.tables(p.tag)) {
      const c = core(t);
      for (let r = 0; r < t.ids.length; r++) {
        [c.vx[r], c.vy[r]] = [c.vx[r] + (tx - c.vx[r]) * k, c.vy[r] + (ty - c.vy[r]) * k];
        if (!tx && !ty && Math.abs(c.vx[r]) + Math.abs(c.vy[r]) < 1) [c.vx[r], c.vy[r]] = [0, 0]; // 손을 떼면 끝내 멈춘다 (한없이 미끄러지지 않게)
      }
    }
  },
);

const eyeFollow = system({ tag: tags(), who: ref("component"), height: num() }, "tag 엔티티(카메라가 따라가는 눈)를 who 엔티티 발 위 height 에 둔다", (ctx, p) => {
  const who = ctx.rows(p.who)[0];
  if (!who) return;
  const c = core(who.t), z = numCol(who.t, "height.z")?.[who.row] ?? 0;
  for (const t of ctx.tables(p.tag)) {
    const e = core(t), hz = numCol(t, "height.z");
    for (let r = 0; r < t.ids.length; r++) [e.x[r], e.y[r], e.vx[r], e.vy[r]] = [c.x[who.row], c.y[who.row], 0, 0];
    for (let r = 0; hz && r < t.ids.length; r++) hz[r] = z + p.height;
  }
});

const weapon = obj({ name: str(), cooldown: num(), damage: num(), pellets: num(), spread: num(), push: num(), kick: num(), ammo: str(), event: str() });

const weapons = system(
  {
    eye: num(),
    range: num(),
    walls: tags(),
    spark: ref("prefab"),
    guns: dict(weapon),
    order: arr(str()),
    hitEvent: emits(),
    killEvent: emits(),
    emptyEvent: emits(),
    shotEvents: arr(emits()),
  },
  "무기: swap 으로 가진 무기(order 순, hasRifle·hasShotgun)를 바꾸고, fire 를 누르고 있으면 cooldown 틱마다 쏜다. 한 발은 눈(플레이어 발 + eye)에서 보는 방향으로 range 까지 곧게 가서 처음 닿은 로봇·과녁(foe)이나 벽에 멈춘다 (pellets 발을 ±spread 도로 흩뿌림). " +
    "쏘면 무기의 event (shotEvents 에 모두 적는다). 로봇은 damage 만큼 hp 가 줄고 push 만큼 밀리며 잠깐 멈칫한다(fsm hurt, 보스 제외). 0 이 되면 쓰러진다 (fsm dead, killEvent). 과녁은 바로 사라진다. 닿은 자리에 spark, 맞히면 hitEvent·marker 변수. ammo 가 있는 무기는 그 변수를 한 발에 1 씩 쓰고 없으면 emptyEvent",
  (ctx, p) => {
    const v = vars(ctx.game);
    const me = playerRow(ctx);
    if (v[V.cool] > 0) v[V.cool] -= 1;
    if (v[V.kick] > 0) v[V.kick] = Math.max(0, v[V.kick] - 1);
    if (v[V.marker] > 0) v[V.marker] -= 1;
    const owned = p.order.filter((n) => n === "blaster" || (n === "rifle" && v[V.hasRifle]) || (n === "shotgun" && v[V.hasShotgun]));
    if (ctx.pressed.has("swap") && owned.length > 1) v[V.weapon] = owned[(owned.indexOf(v[V.weapon]) + 1) % owned.length];
    const gun = p.guns[v[V.weapon]];
    const ammoOf = (g: typeof gun) => (g.ammo === "rifleAmmo" ? v[V.rifleAmmo] : g.ammo === "shotgunAmmo" ? v[V.shotgunAmmo] : Infinity);
    v[V.ammoText] = gun && gun.ammo ? String(ammoOf(gun)) : "∞";
    v[V.gunName] = gun?.name ?? "";
    v[V.mark] = v[V.marker] > 0 ? "✕" : "";
    if (!me || !gun || v[V.hp] <= 0 || v[V.cool] > 0 || !ctx.input.has("fire")) return;
    v[V.cool] = gun.cooldown;
    if (ammoOf(gun) <= 0) return void ctx.emit(p.emptyEvent);
    if (gun.ammo === "rifleAmmo") v[V.rifleAmmo] -= 1;
    if (gun.ammo === "shotgunAmmo") v[V.shotgunAmmo] -= 1;
    v[V.ammoText] = gun.ammo ? String(ammoOf(gun)) : "∞";
    v[V.kick] = gun.kick;
    if (gun.event) ctx.emit(gun.event);
    const pc = core(me.t);
    const eye: V3 = [pc.x[me.row], pc.y[me.row], (numCol(me.t, "height.z")?.[me.row] ?? 0) + p.eye];
    const walls = boxes(ctx, p.walls);
    const foes = ctx.rows("foe").filter(({ t, row }) => ctx.alive(t.ids[row]) && fieldCol(t, "fsm.state")?.[row] !== "dead");
    for (let i = 0; i < gun.pellets; i++) {
      const d = aim(v[V.yaw] + (gun.spread ? ctx.rng.range(-gun.spread, gun.spread) : 0), v[V.pitch] + (gun.spread ? ctx.rng.range(-gun.spread, gun.spread) / 2 : 0));
      let best = p.range, target: { t: SystemTable; row: number } | undefined;
      for (const w of walls) best = Math.min(best, rayBox(eye, d, w));
      for (const f of foes) {
        if (!ctx.alive(f.t.ids[f.row]) || (numCol(f.t, "foe.hp")?.[f.row] ?? 0) <= 0) continue; // 산탄 한 방의 여러 알이 막 쓰러진 로봇을 또 세지 않게
        const t = rayBox(eye, d, boxOf(f.t, f.row));
        if (t < best) [best, target] = [t, f];
      }
      const hit: V3 = [eye[0] + d[0] * best, eye[1] + d[1] * best, eye[2] + d[2] * best];
      const spark = ctx.spawn(p.spark, { pos: { x: hit[0] - d[0] * 4, y: hit[1] - d[1] * 4 } });
      ctx.setField(spark, "height.z", Math.max(0, hit[2] - d[2] * 4));
      if (!target) continue;
      const { t, row } = target, id = t.ids[row];
      const hp = numCol(t, "foe.hp"), flash = numCol(t, "foe.flash"), kind = fieldCol(t, "foe.kind")?.[row];
      if (!hp) continue;
      hp[row] -= gun.damage;
      [v[V.marker], v[V.mark]] = [10, "✕"];
      ctx.emit(p.hitEvent, id);
      if (kind === "target") {
        if (hp[row] <= 0) (ctx.destroy(id), ctx.emit(p.killEvent, id));
        continue;
      }
      if (flash) flash[row] = 6;
      core(t).color[row] = "#ffffff";
      if (kind === "boss") v[V.bossHp] = Math.max(0, hp[row]);
      if (hp[row] <= 0) {
        ctx.setFsm(id, "dead");
        v[V.kills] += 1;
        ctx.emit(p.killEvent, id);
        continue;
      }
      if (kind !== "boss") {
        core(t).vx[row] += d[0] * gun.push;
        core(t).vy[row] += d[1] * gun.push;
        ctx.setFsm(id, "hurt");
      }
    }
  },
);

const robots = system(
  { who: ref("component"), walls: tags(), orb: ref("prefab"), orbSpeed: num(), stunTicks: num(), deadTicks: num(), eye: num(), hurtEvent: emits(), shootEvent: emits(), summon: ref("prefab") },
  "로봇(foe, 과녁 제외)의 머리: chase 는 길 찾기(ctx.path)로 who(플레이어)에게 달려가고, reach 안이면 attack (windup 틱 뒤에도 reach 안이면 damage, hurtEvent). range 가 있는 로봇은 벽에 가리지 않고 range 안이면 shoot (windup 틱 뒤 orb 를 플레이어 눈으로 orbSpeed 로 쏜다, 보스는 셋을 부채꼴로). " +
    "쏘거나 친 뒤 rest 틱은 다시 쏘거나 치지 않는다. hurt 는 stunTicks 동안 밀려나며 멈칫, dead 는 멈춰 쓰러졌다가 deadTicks 뒤 사라진다. 보스는 hp 가 절반 아래로 처음 떨어지면 summon 을 둘 부른다. 맞은 뒤 flash 틱 동안 하얗게, 그 뒤 tint 색. 늘 플레이어 쪽을 본다",
  (ctx, p) => {
    const v = vars(ctx.game);
    const who = ctx.rows(p.who)[0];
    if (!who) return;
    const pc = core(who.t);
    const pz = numCol(who.t, "height.z")?.[who.row] ?? 0;
    const player = { x: pc.x[who.row], y: pc.y[who.row] };
    const walls = boxes(ctx, p.walls);
    for (const t of ctx.tables("foe")) {
      const c = core(t), kind = fieldCol(t, "foe.kind"), hp = numCol(t, "foe.hp"), speed = numCol(t, "foe.speed"), reach = numCol(t, "foe.reach");
      const damage = numCol(t, "foe.damage"), windup = numCol(t, "foe.windup"), rest = numCol(t, "foe.rest"), range = numCol(t, "foe.range"), timer = numCol(t, "foe.timer");
      const flash = numCol(t, "foe.flash"), tint = fieldCol(t, "foe.tint"), state = fieldCol(t, "fsm.state"), ticks = numCol(t, "fsm.ticks"), angle = numCol(t, "look.angle"), hz = numCol(t, "height.z"), tall = numCol(t, "height.tall");
      if (!kind || !hp || !speed || !reach || !damage || !windup || !rest || !range || !timer || !flash || !tint || !state || !ticks) continue;
      for (let r = 0; r < t.ids.length; r++) {
        const id = t.ids[r];
        if (kind[r] === "target" || !ctx.alive(id)) continue;
        if (flash[r] > 0 && --flash[r] === 0) c.color[r] = String(tint[r]);
        if (timer[r] > 0) timer[r] -= 1;
        const dx = player.x - c.x[r], dy = player.y - c.y[r], dist = Math.sqrt(dx * dx + dy * dy);
        if (state[r] === "dead") {
          [c.vx[r], c.vy[r]] = [0, 0];
          if (ticks[r] >= p.deadTicks) ctx.destroy(id);
          continue;
        }
        if (angle && dist > 1) angle[r] = angleOf(dx, dy);
        if (state[r] === "hurt") {
          [c.vx[r], c.vy[r]] = [c.vx[r] * 0.85, c.vy[r] * 0.85];
          if (ticks[r] >= p.stunTicks) ctx.setFsm(id, "chase");
          continue;
        }
        if (v[V.hp] <= 0) {
          [c.vx[r], c.vy[r]] = [0, 0];
          ctx.setFsm(id, "idle");
          continue;
        }
        const boss = kind[r] === "boss";
        if (boss && hp[r] * 2 < v[V.bossMax] && v[V.bossPhase] === 0) {
          v[V.bossPhase] = 1;
          for (const s of [-1, 1]) ctx.spawn(p.summon, { pos: { x: c.x[r] + s * 30, y: c.y[r] } }); // 보스 발밑에서 (벽 속에 생기지 않게), 서로 밀어내며 퍼진다
        }
        const head: V3 = [c.x[r], c.y[r], (hz?.[r] ?? 0) + (tall?.[r] ?? 0) * 0.7];
        const eye: V3 = [player.x, player.y, pz + p.eye];
        const to: V3 = [eye[0] - head[0], eye[1] - head[1], eye[2] - head[2]];
        const len = Math.sqrt(to[0] * to[0] + to[1] * to[1] + to[2] * to[2]) || 1;
        const dir: V3 = [to[0] / len, to[1] / len, to[2] / len];
        if (state[r] === "attack") {
          [c.vx[r], c.vy[r]] = [0, 0];
          if (ticks[r] === windup[r] && dist < reach[r] + 24 && pz < (tall?.[r] ?? 90)) hurtPlayer(ctx, damage[r], p.hurtEvent);
          if (ticks[r] >= windup[r] + 18) (ctx.setFsm(id, "chase"), (timer[r] = rest[r]));
          continue;
        }
        if (state[r] === "shoot") {
          [c.vx[r], c.vy[r]] = [0, 0];
          if (ticks[r] === windup[r]) {
            for (const turn of boss ? [-14, 0, 14] : [0]) {
              const [ct, st] = cosSin(turn);
              const d: V3 = [dir[0] * ct - dir[1] * st, dir[0] * st + dir[1] * ct, dir[2]];
              const orb = ctx.spawn(p.orb, { pos: { x: head[0] + d[0] * 30, y: head[1] + d[1] * 30 }, vel: { x: d[0] * p.orbSpeed, y: d[1] * p.orbSpeed } });
              ctx.setField(orb, "height.z", head[2] - 7);
              ctx.setField(orb, "orb.vz", d[2] * p.orbSpeed);
              ctx.setField(orb, "orb.damage", boss ? damage[r] / 2 : damage[r]);
            }
            ctx.emit(p.shootEvent, id);
          }
          if (ticks[r] >= windup[r] + 16) (ctx.setFsm(id, "chase"), (timer[r] = rest[r]));
          continue;
        }
        // chase (그리고 idle·막 생긴 로봇)
        if (state[r] !== "chase") ctx.setFsm(id, "chase");
        if (timer[r] <= 0 && dist < reach[r]) {
          ctx.setFsm(id, "attack");
          [c.vx[r], c.vy[r]] = [0, 0];
          continue;
        }
        if (timer[r] <= 0 && range[r] > 0 && dist < range[r] && dist > reach[r] && !blocked(walls, head, dir, len)) {
          ctx.setFsm(id, "shoot");
          [c.vx[r], c.vy[r]] = [0, 0];
          continue;
        }
        const next = ctx.path({ x: c.x[r], y: c.y[r] }, player)[0];
        const nx = next ? next.x - c.x[r] : 0, ny = next ? next.y - c.y[r] : 0, nd = Math.sqrt(nx * nx + ny * ny);
        const stop = dist < reach[r] * 0.8;
        [c.vx[r], c.vy[r]] = nd > 0.5 && !stop ? [(nx / nd) * speed[r], (ny / nd) * speed[r]] : [0, 0];
      }
    }
    // 로봇끼리 겹치지 않게 살짝 떼어 놓는다
    const all = ctx.rows("foe").filter(({ t, row }) => fieldCol(t, "fsm.state")?.[row] !== "dead" && fieldCol(t, "foe.kind")?.[row] !== "target");
    for (let i = 0; i < all.length; i++)
      for (let k = i + 1; k < all.length; k++) {
        const a = core(all[i].t), b = core(all[k].t), ra = all[i].row, rb = all[k].row;
        const dx = b.x[rb] - a.x[ra], dy = b.y[rb] - a.y[ra], min = (a.w[ra] + b.w[rb]) / 2, d2 = dx * dx + dy * dy;
        if (d2 >= min * min || d2 === 0) continue;
        const d = Math.sqrt(d2), push = ((min - d) / d) * 4;
        [a.vx[ra], a.vy[ra], b.vx[rb], b.vy[rb]] = [a.vx[ra] - dx * push, a.vy[ra] - dy * push, b.vx[rb] + dx * push, b.vy[rb] + dy * push];
      }
  },
);

const orbs = system(
  { tag: tags(), who: ref("component"), walls: tags(), spark: ref("prefab"), hurtEvent: emits() },
  "tag 엔티티(적 탄)를 orb.vz 로 오르내리게 하고, 벽·바닥에 닿으면 spark 를 남기고 사라진다. who(플레이어)의 몸에 닿으면 orb.damage 만큼 hp 를 깎고 hurtEvent",
  (ctx, p) => {
    const who = ctx.rows(p.who)[0];
    const walls = boxes(ctx, p.walls);
    const body = who ? boxOf(who.t, who.row, 4) : undefined;
    for (const t of ctx.tables(p.tag)) {
      const c = core(t), z = numCol(t, "height.z"), vz = numCol(t, "orb.vz"), dmg = numCol(t, "orb.damage");
      if (!z || !vz || !dmg) continue;
      for (let r = 0; r < t.ids.length; r++) {
        z[r] += vz[r] * ctx.dt;
        const x = c.x[r], y = c.y[r], h = z[r] + 7;
        const inside = (b: Box) => x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1 && h >= b.z0 && h <= b.z1;
        if (body && inside(body)) {
          hurtPlayer(ctx, dmg[r], p.hurtEvent);
          ctx.destroy(t.ids[r]);
          continue;
        }
        if (z[r] <= 0 || walls.some(inside)) {
          const s = ctx.spawn(p.spark, { pos: { x, y } });
          ctx.setField(s, "height.z", Math.max(0, z[r]));
          ctx.destroy(t.ids[r]);
        }
      }
    }
  },
);

const pickups = system(
  { tag: tags(), who: ref("component"), reach: num(), event: emits(), spin: num() },
  "who(플레이어)가 reach 안에 오면 tag 엔티티(줍는 것)를 줍는다: health 는 hp 를 amount 만큼 (가득이면 안 줍는다), rifle·shotgun 은 그 무기를 얻고 탄을 amount 만큼 (바로 든다), ammo 는 소총 탄 amount·산탄 amount/4. 주우면 event 와 안내 글(msg). 줍는 것은 초당 spin 도로 돈다",
  (ctx, p) => {
    const v = vars(ctx.game);
    const who = ctx.rows(p.who)[0];
    for (const t of ctx.tables(p.tag)) {
      const c = core(t), kind = fieldCol(t, "pickup.kind"), amount = numCol(t, "pickup.amount"), angle = numCol(t, "look.angle");
      if (!kind || !amount) continue;
      for (let r = 0; r < t.ids.length; r++) {
        if (angle) angle[r] = (ctx.game.sceneTick * p.spin * ctx.dt) % 360;
        if (!who) continue;
        const dx = core(who.t).x[who.row] - c.x[r], dy = core(who.t).y[who.row] - c.y[r];
        if (dx * dx + dy * dy > p.reach * p.reach) continue;
        const k = kind[r], n = amount[r];
        if (k === "health") {
          if (v[V.hp] >= v[V.maxHp]) continue;
          v[V.hp] = Math.min(v[V.maxHp], v[V.hp] + n);
          say(ctx, `수리 키트 +${n}`);
        } else if (k === "rifle") {
          [v[V.hasRifle], v[V.rifleAmmo], v[V.weapon]] = [true, v[V.rifleAmmo] + n, "rifle"];
          say(ctx, "연사 소총! (무기 바꾸기: 휠·X)");
        } else if (k === "shotgun") {
          [v[V.hasShotgun], v[V.shotgunAmmo], v[V.weapon]] = [true, v[V.shotgunAmmo] + n, "shotgun"];
          say(ctx, "산탄총!");
        } else {
          v[V.rifleAmmo] += n;
          v[V.shotgunAmmo] += Math.floor(n / 4);
          say(ctx, "탄약 보급");
        }
        ctx.destroy(t.ids[r]);
        ctx.emit(p.event, t.ids[r]);
      }
    }
  },
);

/** 화면 가운데 안내 글 (잠깐 보인다) */
function say(ctx: Ctx, text: string, ticks = 150) {
  const v = vars(ctx.game);
  [v[V.msg], v[V.msgTicks]] = [text, ticks];
}

const foe = obj({ kind: str(), x: num(), y: num() });
const room = obj({ x0: num(), y0: num(), x1: num(), y1: num(), sx: num(), sy: num(), dx: num(), dy: num(), waves: arr(arr(foe)), name: str() });

const rooms = system(
  {
    rooms: arr(room),
    kinds: dict(ref("prefab")),
    who: ref("component"),
    pause: num(),
    near: num(),
    barrier: ref("prefab"),
    openPicture: ref("picture"),
    fieldPicture: ref("picture"),
    gatePicture: ref("picture"),
    waveEvent: emits(),
    openEvent: emits(),
    fieldEvent: emits(),
    bossEvent: emits(),
    winScene: ref("scene"),
    winTicks: num(),
  },
  "방 진행: 플레이어가 지금 방(room 변수) 안에 들어서면 웨이브를 하나씩 부른다 (waves 의 kind 는 kinds 의 프리팹, 웨이브 사이 pause 틱, waveEvent). 방 안의 살아 있는 foe 가 모두 쓰러지면 다음 웨이브, 마지막 웨이브까지 끝나면 방의 문(dx, dy 에서 near 안의 door·bar)을 연다 (openPicture, bar 를 지운다, openEvent). " +
    "레이저 문(lasers)이 있는 방은 들어서면 레이저를 켜 (fieldPicture + barrier, fieldEvent) 가두고, 끝나면 끈다 (gatePicture). 마지막 방을 끝내면 winTicks 뒤 winScene. hp 가 0 이 되면 방의 출발 자리(sx, sy)에서 hp 를 채워 다시 하고, 방의 로봇은 지우고 웨이브는 처음부터. 시간(seconds)·남은 적(foesLeft)·안내 글 시간도 센다",
  (ctx, p) => {
    const v = vars(ctx.game);
    if (v[V.msgTicks] > 0 && --v[V.msgTicks] === 0) v[V.msg] = "";
    if (v[V.hurt] > 0) v[V.hurt] -= 1;
    if (ctx.game.sceneTick % 60 === 59 && v[V.room] < p.rooms.length) v[V.seconds] += 1;
    const who = ctx.rows(p.who)[0];
    const n = v[V.room];
    if (n >= p.rooms.length) {
      if (v[V.pause] > 0 && --v[V.pause] === 0) ctx.goto(p.winScene);
      return;
    }
    const cur = p.rooms[n];
    const inRoom = (x: number, y: number) => x > cur.x0 && x < cur.x1 && y > cur.y0 && y < cur.y1;
    const near = (x: number, y: number) => Math.abs(x - cur.dx) < p.near && Math.abs(y - cur.dy) < p.near;
    // 방 입구(출발 자리 둘레 near*2)의 레이저 문
    const lasers = ctx.rows("lasers").filter(({ t, row }) => Math.abs(core(t).x[row] - cur.sx) < p.near * 2 && Math.abs(core(t).y[row] - cur.sy) < p.near * 2);
    const living = ctx.rows("foe").filter(({ t, row }) => ctx.alive(t.ids[row]) && fieldCol(t, "fsm.state")?.[row] !== "dead" && inRoom(core(t).x[row], core(t).y[row]));
    // 쓰러짐: 방 처음으로
    if (who && v[V.hp] <= 0) {
      v[V.deaths] += 1;
      [v[V.hp], v[V.wave], v[V.pause], v[V.bossPhase]] = [v[V.maxHp], -1, 0, 0];
      for (const { t, row } of living) if (fieldCol(t, "foe.kind")?.[row] !== "target") ctx.destroy(t.ids[row]);
      for (const { t, row } of ctx.rows("orb")) ctx.destroy(t.ids[row]);
      const c = core(who.t);
      [c.x[who.row], c.y[who.row], c.vx[who.row], c.vy[who.row]] = [cur.sx, cur.sy, 0, 0];
      setLasers(ctx, lasers, false, p);
      v[V.bossBar] = "";
      say(ctx, "쓰러졌다… 이 방을 처음부터 다시");
      return;
    }
    if (v[V.wave] < 0) {
      v[V.foesLeft] = 0;
      if (!who || !inRoom(core(who.t).x[who.row], core(who.t).y[who.row])) return;
      v[V.wave] = 0;
      v[V.pause] = cur.waves.length ? p.pause : 0;
      if (lasers.length) setLasers(ctx, lasers, true, p);
      if (cur.name) say(ctx, cur.name, 180);
      return;
    }
    v[V.zone] = `구역 ${n + 1}/${p.rooms.length} · 남은 로봇 ${v[V.foesLeft]}`;
    v[V.foesLeft] = living.length + (cur.waves[v[V.wave]] && v[V.pause] > 0 ? cur.waves[v[V.wave]].length : 0) + cur.waves.slice(v[V.wave] + 1).reduce((s, w) => s + w.length, 0);
    if (v[V.pause] > 0) {
      if (--v[V.pause] > 0) return;
      const wave = cur.waves[v[V.wave]] ?? [];
      for (const f of wave) {
        const id = ctx.spawn(p.kinds[f.kind], { pos: { x: f.x, y: f.y } });
        if (f.kind === "boss") {
          const hp = ctx.get(id)?.components.foe?.hp;
          [v[V.bossHp], v[V.bossMax], v[V.bossBar]] = [Number(hp), Number(hp), "코어 수호기"];
          ctx.emit(p.bossEvent, id);
        }
      }
      if (wave.length) ctx.emit(p.waveEvent);
      return;
    }
    if (living.length) return;
    if (v[V.wave] + 1 < cur.waves.length) {
      v[V.wave] += 1;
      v[V.pause] = p.pause;
      say(ctx, `다음 무리가 온다 (${v[V.wave] + 1}/${cur.waves.length})`, 90);
      return;
    }
    // 방을 되찾았다: 문을 연다
    for (const { t, row } of ctx.rows("door")) {
      if (!near(core(t).x[row], core(t).y[row])) continue;
      core(t).sprite[row] = p.openPicture;
      core(t).animStart[row] = ctx.game.sceneTick;
      ctx.setField(t.ids[row], "door.open", true);
    }
    for (const { t, row } of ctx.rows("bar")) if (near(core(t).x[row], core(t).y[row])) ctx.destroy(t.ids[row]);
    if (lasers.length) setLasers(ctx, lasers, false, p);
    ctx.emit(p.openEvent);
    v[V.bossBar] = "";
    [v[V.room], v[V.wave], v[V.cleared], v[V.foesLeft]] = [n + 1, -1, v[V.cleared] + 1, 0];
    if (n + 1 >= p.rooms.length) {
      v[V.pause] = p.winTicks;
      say(ctx, "기지를 되찾았다!", p.winTicks);
    } else say(ctx, n === 0 ? "문이 열렸다. 다음 방으로!" : "방을 되찾았다. 문이 열렸다", 150);
  },
);

function setLasers(ctx: Ctx, lasers: { t: SystemTable; row: number }[], on: boolean, p: { barrier: string; fieldPicture: string; gatePicture: string; fieldEvent: string }) {
  for (const { t, row } of lasers) {
    const c = core(t), id = t.ids[row];
    if (fieldCol(t, "lasers.on")?.[row] === on) continue;
    ctx.setField(id, "lasers.on", on);
    c.sprite[row] = on ? p.fieldPicture : p.gatePicture;
    if (on) {
      ctx.spawn(p.barrier, { pos: { x: c.x[row], y: c.y[row] } });
      ctx.emit(p.fieldEvent, id);
    } else for (const b of ctx.rows("field")) if (Math.abs(core(b.t).x[b.row] - c.x[row]) < 80 && Math.abs(core(b.t).y[b.row] - c.y[row]) < 80) ctx.destroy(b.t.ids[b.row]);
  }
}

const viewGun = system(
  { tag: tags(), x: num(), y: num(), bob: num(), kick: num(), pictures: dict(ref("picture")), fire: dict(ref("picture")) },
  "tag 엔티티(화면 아래 손에 든 총, 화면 좌표)를 (x, y) 에 두고 지금 무기(weapon)의 그림 pictures 로 (쏜 직후 kick 동안은 fire 그림). 걸으면 bob px 만큼 흔들리고 쏘면 kick 변수만큼 아래로 튄다",
  (ctx, p) => {
    const v = vars(ctx.game);
    const me = playerRow(ctx);
    const moving = me ? Math.abs(core(me.t).vx[me.row]) + Math.abs(core(me.t).vy[me.row]) > 40 : false;
    const [c2, s2] = cosSin((ctx.game.sceneTick * 9) % 360);
    for (const t of ctx.tables(p.tag)) {
      const c = core(t);
      for (let r = 0; r < t.ids.length; r++) {
        c.x[r] = p.x + (moving ? c2 * p.bob : 0);
        c.y[r] = p.y + (moving ? Math.abs(s2) * p.bob : 0) + v[V.kick] * p.kick;
        const picture = (v[V.kick] > 2 ? p.fire : p.pictures)[v[V.weapon]];
        if (picture && c.sprite[r] !== picture) c.sprite[r] = picture;
      }
    }
  },
);

const hurtTint = system({ tag: tags(), alpha: num() }, "tag 엔티티(화면을 덮는 붉은 막)의 투명도를 hurt 변수에 맞춘다 (맞은 직후 alpha, 점점 사라짐)", (ctx, p) => {
  const v = vars(ctx.game);
  for (const t of ctx.tables(p.tag)) {
    const a = numCol(t, "look.alpha");
    for (let r = 0; a && r < t.ids.length; r++) a[r] = (v[V.hurt] / 24) * p.alpha;
  }
});

const turnCamera = system({ var: ref("numberVar"), speed: num() }, "var(카메라 yaw 를 담은 변수)를 초당 speed 도씩 돌린다", (ctx, p) => {
  ctx.game.vars[p.var] = (Number(ctx.game.vars[p.var]) + p.speed * ctx.dt) % 360;
});

export const systems: SystemRegistry = { eyeFollow, fpsLook, fpsWalk, hurtTint, orbs, pickups, robots, rooms, turnCamera, viewGun, weapons };
