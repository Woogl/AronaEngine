// Relay Nine 전용 시스템 (게임 규칙): 방에서 방으로 저절로 가는 길(레일), 눈 높이 카메라, 히트스캔 무기, 로봇의 길 찾기·공격, 적 탄, 줍기, 방·웨이브·문 진행, 손에 든 총 그림, 타이틀 카메라.
import { core, fieldCol, numCol, type SystemTable } from "../../engine/sim/ecs.ts";
import { angleOf, clamp, cosSin, len } from "../../engine/sim/math.ts";
import { rayHit, type RowRef } from "../../engine/sim/spatial.ts";
import { arr, dict, emits, num, obj, opt, ref, str, system, tags } from "../../engine/sim/params.ts";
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

/** 이 테이블들의 상자 (적 탄이 몸·벽 안에 들었나) */
const boxes = (ctx: Ctx, tag: string | readonly string[]): Box[] => ctx.rows(tag).map(({ t, row }) => boxOf(t, row));

/** 엔진 rayHit 에 넘길 점·방향 */
const v3 = (a: V3) => ({ x: a[0], y: a[1], z: a[2] });

/** o 에서 d 방향으로 len 안에 벽(walls 행)이 가로막는가 */
const blocked = (walls: readonly RowRef[], o: V3, d: V3, len: number) => rayHit(v3(o), v3(d), len, walls) !== undefined;

/** 보는 방향 (단위 벡터): yaw 는 바닥 평면 각도, pitch 는 내려다보는 각도 */
function aim(yaw: number, pitch: number): V3 {
  const [cy, sy] = cosSin(yaw), [cp, sp] = cosSin(pitch);
  return [cp * cy, cp * sy, -sp];
}

/** 플레이어 (첫 엔티티) */
const playerRow = (ctx: Ctx) => ctx.rows("player")[0];

/** 플레이어가 맞는다. 레일로 가는 동안(웨이브 전, 되찾은 방에서 나가는 중)은 맞지 않는다: 그동안 쓰러지면 갈 길을 건너뛰게 된다 */
function hurtPlayer(ctx: Ctx, damage: number, event: string) {
  const v = vars(ctx.game);
  if (v[V.hp] <= 0 || v[V.wave] < 0) return;
  v[V.hp] = Math.max(0, v[V.hp] - damage);
  v[V.hurt] = v[V.hurtTicks];
  ctx.emit(event);
}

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

const weapon = obj({ name: str(), cooldown: num(), damage: num(), pellets: num(), spread: num(), push: num(), kick: num(), owned: opt(ref("var")), ammo: opt(ref("numberVar")), event: str(), tracer: ref("prefab") });

/** 궤적: from 에서 to 로 초당 speed px 로 날아가 닿을 때 사라지는 tracer 엔티티 (그림의 +x 를 날아가는 쪽으로 눕힌다, 높이는 bolts 시스템이 bolt.vz 로) */
function tracer(ctx: Ctx, prefab: string, from: V3, to: V3, speed: number) {
  const d: V3 = [to[0] - from[0], to[1] - from[1], to[2] - from[2]], len = Math.sqrt(d[0] * d[0] + d[1] * d[1] + d[2] * d[2]);
  if (len < 1) return;
  const u: V3 = [d[0] / len, d[1] / len, d[2] / len];
  const id = ctx.spawn(prefab, { pos: { x: from[0], y: from[1] }, vel: { x: u[0] * speed, y: u[1] * speed } });
  ctx.setField(id, "height.z", from[2] - Number(ctx.get(id)?.components.height?.tall ?? 0) / 2);
  ctx.setField(id, "bolt.vz", u[2] * speed);
  ctx.setField(id, "lifespan.ticks", Math.max(1, Math.round(len / speed / ctx.dt)));
  const [qy, qz, qw] = u[0] < -0.9999 ? [0, 1, 0] : [-u[2], u[1], 1 + u[0]], q = Math.sqrt(qy * qy + qz * qz + qw * qw); // +x 를 u 로 돌리는 쿼터니언
  for (const [k, n] of [["x", 0], ["y", qy / q], ["z", qz / q], ["w", qw / q]] as const) ctx.setField(id, `tilt.${k}`, n);
}

const bolts = system({ tag: tags() }, "tag 엔티티(날아가는 궤적)의 높이를 초당 bolt.vz 만큼 바꾼다 (바닥 평면 움직임은 move)", (ctx, p) => {
  for (const t of ctx.tables(p.tag)) {
    const z = numCol(t, "height.z"), vz = numCol(t, "bolt.vz");
    for (let r = 0; z && vz && r < t.ids.length; r++) z[r] += vz[r] * ctx.dt;
  }
});

const weapons = system(
  {
    eye: num(),
    muzzle: obj({ forward: num(), right: num(), down: num() }),
    boltSpeed: num(),
    range: num(),
    walls: tags(),
    orbs: tags(),
    pickups: tags(),
    spark: ref("prefab"),
    guns: dict(weapon),
    order: arr(str()),
    hitEvent: emits(),
    killEvent: emits(),
    emptyEvent: emits(),
    popEvent: emits(),
    impactEvent: emits(),
    shotEvents: arr(emits()),
    markTicks: num(),
    flashTicks: num(),
  },
  "무기: swap 으로 가진 무기(order 순, owned 가 빈 글이거나 그 불 변수가 참인 것)를 바꾸고, fire 를 누르고 있으면 cooldown 틱마다 쏜다. 한 발은 눈(플레이어 발 + eye)에서 보는 방향으로 range 까지 곧게 가서 처음 닿은 로봇·과녁(foe)·적 탄(orbs)이나 벽에 멈춘다 (pellets 발을 ±spread 도로 흩뿌림). 적 탄은 맞으면 터져 사라진다. 줍는 것(pickups)은 탄을 막지 않고, 로봇에 닿지 않은 탄이 지나가면 pickup.shot 이 참이 된다 (pickups 시스템이 줍는다). " +
    "쏘면 무기의 event (shotEvents 에 모두 적는다). 로봇은 damage 만큼 hp 가 줄고 push 만큼 밀리며 잠깐 멈칫한다(fsm hurt, 보스 제외). 0 이 되면 쓰러진다 (fsm dead, killEvent). 과녁은 바로 사라진다. 닿은 자리에 spark, 맞히면 hitEvent·markTicks 동안 marker, 맞은 로봇은 flashTicks 동안 하얗다. 탄마다 총구(눈에서 muzzle 만큼 앞·오른쪽·아래)에서 닿은 자리로 무기의 tracer 를 초당 boltSpeed px 로 날리고, 닿은 자리의 spark 로 impactEvent (적 탄을 맞혔으면 popEvent 도 spark 로). ammo 가 있는 무기는 그 변수를 한 발에 1 씩 쓰고 없으면 emptyEvent",
  (ctx, p) => {
    const v = vars(ctx.game);
    const me = playerRow(ctx);
    if (v[V.cool] > 0) v[V.cool] -= 1;
    if (v[V.kick] > 0) v[V.kick] = Math.max(0, v[V.kick] - 1);
    if (v[V.marker] > 0) v[V.marker] -= 1;
    const owned = p.order.filter((n) => p.guns[n] && (!p.guns[n].owned || ctx.game.vars[p.guns[n].owned] === true));
    if (ctx.pressed.has("swap") && owned.length > 1) v[V.weapon] = owned[(owned.indexOf(v[V.weapon]) + 1) % owned.length];
    const gun = p.guns[v[V.weapon]];
    const ammoOf = (g: typeof gun) => (g.ammo ? Number(ctx.game.vars[g.ammo]) : Infinity);
    v[V.ammoText] = gun && gun.ammo ? String(ammoOf(gun)) : "∞";
    v[V.gunName] = gun?.name ?? "";
    v[V.mark] = v[V.marker] > 0 ? "✕" : "";
    if (!me || !gun || v[V.hp] <= 0 || v[V.cool] > 0 || !ctx.input.has("fire")) return;
    v[V.cool] = gun.cooldown;
    if (ammoOf(gun) <= 0) return void ctx.emit(p.emptyEvent);
    if (gun.ammo) ctx.game.vars[gun.ammo] = ammoOf(gun) - 1;
    v[V.ammoText] = gun.ammo ? String(ammoOf(gun)) : "∞";
    v[V.kick] = gun.kick;
    if (gun.event) ctx.emit(gun.event);
    const pc = core(me.t);
    const eye: V3 = [pc.x[me.row], pc.y[me.row], (numCol(me.t, "height.z")?.[me.row] ?? 0) + p.eye];
    const walls = ctx.rows(p.walls);
    for (let i = 0; i < gun.pellets; i++) {
      const d = aim(v[V.yaw] + (gun.spread ? ctx.rng.range(-gun.spread, gun.spread) : 0), v[V.pitch] + (gun.spread ? ctx.rng.range(-gun.spread, gun.spread) / 2 : 0));
      // 벽을 앞에 두어 같은 거리면 벽이 막는다. 산탄 한 방의 여러 알이 막 쓰러진 로봇을 또 세지 않게 알마다 다시 거른다
      const foes = ctx.rows("foe").filter(({ t, row }) => ctx.alive(t.ids[row]) && fieldCol(t, "fsm.state")?.[row] !== "dead" && (numCol(t, "foe.hp")?.[row] ?? 0) > 0);
      const live = (tag: string | readonly string[]) => ctx.rows(tag).filter(({ t, row }) => ctx.alive(t.ids[row]));
      const orbs = live(p.orbs), loot = live(p.pickups);
      const shot = rayHit(v3(eye), v3(d), p.range, [...walls, ...foes, ...orbs]);
      const best = shot?.dist ?? p.range, is = (rows: readonly RowRef[]) => shot !== undefined && rows.some((f) => f.t === shot.t && f.row === shot.row);
      const hit: V3 = [eye[0] + d[0] * best, eye[1] + d[1] * best, eye[2] + d[2] * best];
      const spark = ctx.spawn(p.spark, { pos: { x: hit[0] - d[0] * 4, y: hit[1] - d[1] * 4 } });
      ctx.setField(spark, "height.z", Math.max(0, hit[2] - d[2] * 4));
      ctx.emit(p.impactEvent, spark);
      const [cy, sy] = cosSin(v[V.yaw]); // 총구: 보는 쪽(바닥 평면)으로 forward, 오른쪽으로 right, 아래로 down
      tracer(ctx, gun.tracer, [eye[0] + cy * p.muzzle.forward - sy * p.muzzle.right, eye[1] + sy * p.muzzle.forward + cy * p.muzzle.right, eye[2] - p.muzzle.down], hit, p.boltSpeed);
      if (shot && is(orbs)) {
        ctx.destroy(shot.t.ids[shot.row]);
        [v[V.marker], v[V.mark]] = [p.markTicks, "✕"];
        ctx.emit(p.popEvent, spark);
        continue;
      }
      const target = shot && is(foes) ? shot : undefined;
      // 보급품은 탄을 막지 않는다: 로봇을 노린 탄이 앞의 보급품을 지나가면 줍지 않고, 로봇이 아닌 곳(벽·허공)을 노린 탄만 보급품을 맞혀 줍는다
      const got = target ? undefined : rayHit(v3(eye), v3(d), best, loot);
      if (got) ctx.setField(got.t.ids[got.row], "pickup.shot", true);
      if (!target) continue;
      const { t, row } = target, id = t.ids[row];
      const hp = numCol(t, "foe.hp"), flash = numCol(t, "foe.flash"), kind = fieldCol(t, "foe.kind")?.[row];
      if (!hp) continue;
      hp[row] -= gun.damage;
      [v[V.marker], v[V.mark]] = [p.markTicks, "✕"];
      ctx.emit(p.hitEvent, id);
      if (kind === "target") {
        if (hp[row] <= 0) (ctx.destroy(id), ctx.emit(p.killEvent, id));
        continue;
      }
      if (flash) flash[row] = p.flashTicks;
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
  {
    who: ref("component"),
    walls: tags(),
    orb: ref("prefab"),
    orbSpeed: num(),
    muzzle: num(),
    head: num(),
    fan: num(),
    fanDamage: num(),
    stunTicks: num(),
    stunDrag: num(),
    recover: num(),
    slack: num(),
    stopAt: num(),
    deadTicks: num(),
    eye: num(),
    hurtEvent: emits(),
    shootEvent: emits(),
    summon: ref("prefab"),
    summonGap: num(),
    spread: num(),
  },
  "로봇(foe, 과녁 제외)의 머리: chase 는 길 찾기(ctx.path)로 who(플레이어)에게 달려가고, reach 안이면 attack (windup 틱 뒤에도 reach + slack 안이면 damage, hurtEvent, 그 뒤 recover 틱 동안 굳음). range 가 있는 로봇은 벽에 가리지 않고 range 안이면 shoot (windup 틱 뒤 키의 head 배 높이·muzzle px 앞에서 orb 를 플레이어 눈으로 orbSpeed 로 쏜다, 보스는 셋을 ±fan 도 부채꼴로 damage×fanDamage 씩). " +
    "쏘거나 친 뒤 rest 틱은 다시 쏘거나 치지 않는다. hurt 는 stunTicks 동안 밀려나며(틱마다 속도 × stunDrag) 멈칫, dead 는 멈춰 쓰러졌다가 deadTicks 뒤 사라진다. 보스는 hp 가 절반 아래로 처음 떨어지면 summon 을 둘 부른다 (양옆 summonGap px). chase 는 reach × stopAt 안이면 멈춘다. 로봇끼리 겹치면 spread 세기로 떼어 놓는다. 맞은 뒤 flash 틱 동안 하얗게, 그 뒤 tint 색. 늘 플레이어 쪽을 본다",
  (ctx, p) => {
    const v = vars(ctx.game);
    const who = ctx.rows(p.who)[0];
    if (!who) return;
    const pc = core(who.t);
    const pz = numCol(who.t, "height.z")?.[who.row] ?? 0;
    const player = { x: pc.x[who.row], y: pc.y[who.row] };
    const walls = ctx.rows(p.walls);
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
        const dx = player.x - c.x[r], dy = player.y - c.y[r], dist = len(dx, dy);
        if (state[r] === "dead") {
          [c.vx[r], c.vy[r]] = [0, 0];
          if (ticks[r] >= p.deadTicks) ctx.destroy(id);
          continue;
        }
        if (angle && dist > 1) angle[r] = angleOf(dx, dy);
        if (state[r] === "hurt") {
          [c.vx[r], c.vy[r]] = [c.vx[r] * p.stunDrag, c.vy[r] * p.stunDrag];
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
          for (const s of [-1, 1]) ctx.spawn(p.summon, { pos: { x: c.x[r] + s * p.summonGap, y: c.y[r] } }); // 보스 발밑 가까이 (벽 속에 생기지 않게), 서로 밀어내며 퍼진다
        }
        const head: V3 = [c.x[r], c.y[r], (hz?.[r] ?? 0) + (tall?.[r] ?? 0) * p.head];
        const eye: V3 = [player.x, player.y, pz + p.eye];
        const to: V3 = [eye[0] - head[0], eye[1] - head[1], eye[2] - head[2]];
        const mag = Math.sqrt(to[0] * to[0] + to[1] * to[1] + to[2] * to[2]) || 1;
        const dir: V3 = [to[0] / mag, to[1] / mag, to[2] / mag];
        if (state[r] === "attack") {
          [c.vx[r], c.vy[r]] = [0, 0];
          if (ticks[r] === windup[r] && dist < reach[r] + p.slack && pz < (tall?.[r] ?? 0)) hurtPlayer(ctx, damage[r], p.hurtEvent);
          if (ticks[r] >= windup[r] + p.recover) (ctx.setFsm(id, "chase"), (timer[r] = rest[r]));
          continue;
        }
        if (state[r] === "shoot") {
          [c.vx[r], c.vy[r]] = [0, 0];
          if (ticks[r] === windup[r]) {
            for (const turn of boss ? [-p.fan, 0, p.fan] : [0]) {
              const [ct, st] = cosSin(turn);
              const d: V3 = [dir[0] * ct - dir[1] * st, dir[0] * st + dir[1] * ct, dir[2]];
              const orb = ctx.spawn(p.orb, { pos: { x: head[0] + d[0] * p.muzzle, y: head[1] + d[1] * p.muzzle }, vel: { x: d[0] * p.orbSpeed, y: d[1] * p.orbSpeed } });
              ctx.setField(orb, "height.z", head[2] - Number(ctx.get(orb)?.components.height?.tall ?? 0) / 2); // 탄 가운데가 머리 높이
              ctx.setField(orb, "orb.vz", d[2] * p.orbSpeed);
              ctx.setField(orb, "orb.damage", boss ? damage[r] * p.fanDamage : damage[r]);
            }
            ctx.emit(p.shootEvent, id);
          }
          if (ticks[r] >= windup[r] + p.recover) (ctx.setFsm(id, "chase"), (timer[r] = rest[r]));
          continue;
        }
        // chase (그리고 idle·막 생긴 로봇)
        if (state[r] !== "chase") ctx.setFsm(id, "chase");
        if (timer[r] <= 0 && dist < reach[r]) {
          ctx.setFsm(id, "attack");
          [c.vx[r], c.vy[r]] = [0, 0];
          continue;
        }
        if (timer[r] <= 0 && range[r] > 0 && dist < range[r] && dist > reach[r] && !blocked(walls, head, dir, mag)) {
          ctx.setFsm(id, "shoot");
          [c.vx[r], c.vy[r]] = [0, 0];
          continue;
        }
        const next = ctx.path({ x: c.x[r], y: c.y[r] }, player)[0];
        const nx = next ? next.x - c.x[r] : 0, ny = next ? next.y - c.y[r] : 0, nd = len(nx, ny);
        const stop = dist < reach[r] * p.stopAt;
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
        const d = Math.sqrt(d2), push = ((min - d) / d) * p.spread;
        [a.vx[ra], a.vy[ra], b.vx[rb], b.vy[rb]] = [a.vx[ra] - dx * push, a.vy[ra] - dy * push, b.vx[rb] + dx * push, b.vy[rb] + dy * push];
      }
  },
);

const orbs = system(
  { tag: tags(), who: ref("component"), walls: tags(), spark: ref("prefab"), hurtEvent: emits(), graze: num() },
  "tag 엔티티(적 탄)를 orb.vz 로 오르내리게 하고, 벽·바닥에 닿으면 spark 를 남기고 사라진다. 탄 가운데가 who(플레이어)의 몸(둘레 graze px 넓힘)에 닿으면 orb.damage 만큼 hp 를 깎고 hurtEvent",
  (ctx, p) => {
    const who = ctx.rows(p.who)[0];
    const walls = boxes(ctx, p.walls);
    const body = who ? boxOf(who.t, who.row, p.graze) : undefined;
    for (const t of ctx.tables(p.tag)) {
      const c = core(t), z = numCol(t, "height.z"), tall = numCol(t, "height.tall"), vz = numCol(t, "orb.vz"), dmg = numCol(t, "orb.damage");
      if (!z || !tall || !vz || !dmg) continue;
      for (let r = 0; r < t.ids.length; r++) {
        z[r] += vz[r] * ctx.dt;
        const x = c.x[r], y = c.y[r], h = z[r] + tall[r] / 2;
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

const gift = obj({ heal: num(), owned: opt(ref("var")), take: str(), ammo: arr(obj({ var: ref("numberVar"), add: num() })), text: str() });

const pickups = system(
  { tag: tags(), who: ref("component"), reach: num(), event: emits(), spin: num(), kinds: dict(gift), sayTicks: num(), full: str() },
  "who(플레이어)가 reach 안에 오거나 쏴 맞힌(pickup.shot) tag 엔티티(줍는 것)를 줍는다. pickup.kind 로 kinds 에서 찾아: hp 를 heal 만큼 채우고 (heal 이 있는데 피가 가득이면 안 줍는다: 쏴 맞혔으면 full 글을 띄운다), owned(불 변수)를 참으로, take 무기(weapons.guns 의 이름, 빈 글이면 그대로)를 바로 들고, ammo 의 var 마다 add 만큼 더한다. 주우면 event 와 안내 글 text (sayTicks 동안). 줍는 것은 초당 spin 도로 돈다",
  (ctx, p) => {
    const v = vars(ctx.game);
    const who = ctx.rows(p.who)[0];
    for (const t of ctx.tables(p.tag)) {
      const c = core(t), kind = fieldCol(t, "pickup.kind"), shot = fieldCol(t, "pickup.shot"), angle = numCol(t, "look.angle");
      if (!kind || !shot) continue;
      for (let r = 0; r < t.ids.length; r++) {
        if (angle) angle[r] = (ctx.game.sceneTick * p.spin * ctx.dt) % 360;
        const g = p.kinds[String(kind[r])];
        if (!who || !g) continue;
        const dx = core(who.t).x[who.row] - c.x[r], dy = core(who.t).y[who.row] - c.y[r];
        if (!shot[r] && dx * dx + dy * dy > p.reach * p.reach) continue;
        if (g.heal > 0 && v[V.hp] >= v[V.maxHp]) {
          if (shot[r]) (say(ctx, p.full, p.sayTicks), (shot[r] = false));
          continue;
        }
        v[V.hp] = Math.min(v[V.maxHp], v[V.hp] + g.heal);
        if (g.owned) ctx.game.vars[g.owned] = true;
        if (g.take) v[V.weapon] = g.take;
        for (const a of g.ammo) ctx.game.vars[a.var] = Number(ctx.game.vars[a.var]) + a.add;
        say(ctx, g.text, p.sayTicks);
        ctx.destroy(t.ids[r]);
        ctx.emit(p.event, t.ids[r]);
      }
    }
  },
);

/** 화면 가운데 안내 글 (잠깐 보인다) */
function say(ctx: Ctx, text: string, ticks: number) {
  const v = vars(ctx.game);
  [v[V.msg], v[V.msgTicks]] = [text, ticks];
}

const foe = obj({ kind: str(), x: num(), y: num() });
const spot = obj({ x: num(), y: num() });
const room = obj({ x0: num(), y0: num(), x1: num(), y1: num(), path: arr(spot), sx: num(), sy: num(), face: num(), dx: num(), dy: num(), waves: arr(arr(foe)), name: str() });

/** 보는 방향(yaw 변수)을 to 도 쪽으로 이번 틱 최대 step 도 돌린다 */
function steerYaw(ctx: Ctx, to: number, step: number) {
  const v = vars(ctx.game);
  const d = ((((to - v[V.yaw]) % 360) + 540) % 360) - 180;
  v[V.yaw] = (((v[V.yaw] + clamp(d, -step, step)) % 360) + 360) % 360;
}

const rooms = system(
  {
    rooms: arr(room),
    kinds: dict(ref("prefab")),
    who: ref("component"),
    speed: num(),
    steer: num(),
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
    sayTicks: num(),
  },
  "방 진행 (레일 슈터): 플레이어는 걷지 않는다. 지금 방(room 변수)의 path 점들을 차례로 지나 출발 자리(sx, sy)까지 초당 speed px 로 저절로 간다 (leg 변수가 지금 가는 점, 가는 동안 보는 방향을 초당 steer 도까지 가는 쪽으로, 마지막 길에서는 방의 face 쪽으로 돌리고 pitch 는 0 쪽으로). 출발 자리에 닿으면 웨이브를 하나씩 부른다 (waves 의 kind 는 kinds 의 프리팹, 웨이브 사이 pause 틱, waveEvent). 방 안의 살아 있는 foe 가 모두 쓰러지면 다음 웨이브, 마지막 웨이브까지 끝나면 방의 문(dx, dy 에서 near 안의 door·bar)을 열고 (openPicture, bar 를 지운다, openEvent) pause 틱 뒤 다음 방으로 간다. " +
    "레이저 문(lasers)이 있는 방은 들어서면 레이저를 켜 (fieldPicture + barrier, fieldEvent) 가두고, 끝나면 끈다 (gatePicture). 마지막 방을 끝내면 winTicks 뒤 winScene. hp 가 0 이 되면 방의 출발 자리(sx, sy)에서 hp 를 채워 다시 하고, 방의 로봇은 지우고 웨이브는 처음부터. 시간(seconds)·남은 적(foesLeft)·안내 글 시간도 센다 (안내 글은 sayTicks 동안)",
  (ctx, p) => {
    const v = vars(ctx.game);
    if (v[V.msgTicks] > 0 && --v[V.msgTicks] === 0) v[V.msg] = "";
    if (v[V.hurt] > 0) v[V.hurt] -= 1;
    if (v[V.room] < p.rooms.length && Math.floor((ctx.game.sceneTick + 1) * ctx.dt) > Math.floor(ctx.game.sceneTick * ctx.dt)) v[V.seconds] += 1;
    const who = ctx.rows(p.who)[0];
    if (who) [core(who.t).vx[who.row], core(who.t).vy[who.row]] = [0, 0]; // 레일로 갈 때만 아래에서 속도를 준다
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
      [v[V.hp], v[V.wave], v[V.pause], v[V.bossPhase], v[V.leg]] = [v[V.maxHp], -1, 0, 0, cur.path.length];
      for (const { t, row } of living) if (fieldCol(t, "foe.kind")?.[row] !== "target") ctx.destroy(t.ids[row]);
      for (const { t, row } of ctx.rows("orb")) ctx.destroy(t.ids[row]);
      const c = core(who.t);
      [c.x[who.row], c.y[who.row], c.vx[who.row], c.vy[who.row]] = [cur.sx, cur.sy, 0, 0];
      setLasers(ctx, lasers, false, p);
      v[V.bossBar] = "";
      say(ctx, "쓰러졌다… 이 방을 처음부터 다시", p.sayTicks);
      return;
    }
    if (v[V.wave] < 0) {
      v[V.foesLeft] = 0;
      if (!who) return;
      const c = core(who.t), r = who.row;
      if (v[V.pause] > 0 && --v[V.pause] > 0) return; // 문이 열리는 동안 잠깐 선다
      // 레일: 남은 걸음(speed × dt)을 다 쓸 때까지 점을 차례로 지난다
      const legs = [...cur.path, { x: cur.sx, y: cur.sy }];
      let left = p.speed * ctx.dt, x = c.x[r], y = c.y[r];
      const ahead = legs[Math.min(v[V.leg], legs.length - 1)];
      steerYaw(ctx, v[V.leg] >= legs.length - 1 || (ahead.x === x && ahead.y === y) ? cur.face : angleOf(ahead.x - x, ahead.y - y), p.steer * ctx.dt);
      v[V.pitch] -= clamp(v[V.pitch], -p.steer * ctx.dt, p.steer * ctx.dt); // 앞을 똑바로
      while (v[V.leg] < legs.length) {
        const to = legs[v[V.leg]], dx = to.x - x, dy = to.y - y, d = len(dx, dy);
        if (d > left) [x, y, left] = [x + (dx / d) * left, y + (dy / d) * left, 0];
        else [x, y, left, v[V.leg]] = [to.x, to.y, left - d, v[V.leg] + 1];
        if (left <= 0) break;
      }
      [c.vx[r], c.vy[r]] = [(x - c.x[r]) / ctx.dt, (y - c.y[r]) / ctx.dt]; // 움직임은 move 시스템이 (손에 든 총이 흔들리게 속도로 준다)
      if (v[V.leg] < legs.length) return;
      v[V.leg] = 0;
      v[V.wave] = 0;
      v[V.pause] = cur.waves.length ? p.pause : 0;
      if (lasers.length) setLasers(ctx, lasers, true, p);
      if (cur.name) say(ctx, cur.name, p.sayTicks);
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
      say(ctx, `다음 무리가 온다 (${v[V.wave] + 1}/${cur.waves.length})`, p.sayTicks);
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
    [v[V.room], v[V.wave], v[V.cleared], v[V.foesLeft], v[V.leg]] = [n + 1, -1, v[V.cleared] + 1, 0, 0];
    v[V.pause] = p.pause;
    if (n + 1 >= p.rooms.length) {
      v[V.pause] = p.winTicks;
      say(ctx, "기지를 되찾았다!", p.winTicks);
    } else say(ctx, n === 0 ? "문이 열렸다. 다음 방으로!" : "방을 되찾았다. 문이 열렸다", p.sayTicks);
  },
);

function setLasers(ctx: Ctx, lasers: { t: SystemTable; row: number }[], on: boolean, p: { barrier: string; fieldPicture: string; gatePicture: string; fieldEvent: string; near: number }) {
  for (const { t, row } of lasers) {
    const c = core(t), id = t.ids[row];
    if (fieldCol(t, "lasers.on")?.[row] === on) continue;
    ctx.setField(id, "lasers.on", on);
    c.sprite[row] = on ? p.fieldPicture : p.gatePicture;
    if (on) {
      ctx.spawn(p.barrier, { pos: { x: c.x[row], y: c.y[row] } });
      ctx.emit(p.fieldEvent, id);
    } else for (const b of ctx.rows("field")) if (Math.abs(core(b.t).x[b.row] - c.x[row]) < p.near && Math.abs(core(b.t).y[b.row] - c.y[row]) < p.near) ctx.destroy(b.t.ids[b.row]);
  }
}

const viewGun = system(
  { tag: tags(), x: num(), y: num(), bob: num(), bobSpeed: num(), walking: num(), kick: num(), fireKick: num(), pictures: dict(ref("picture")), fire: dict(ref("picture")) },
  "tag 엔티티(화면 아래 손에 든 총, 화면 좌표)를 (x, y) 에 두고 지금 무기(weapon)의 그림 pictures 로 (쏜 직후 kick 변수가 fireKick 보다 크면 fire 그림). 초당 walking px 넘게 걸으면 bob px 만큼 틱당 bobSpeed 도 빠르기로 흔들리고, 쏘면 kick 변수 × kick 만큼 아래로 튄다",
  (ctx, p) => {
    const v = vars(ctx.game);
    const me = playerRow(ctx);
    const moving = me ? Math.abs(core(me.t).vx[me.row]) + Math.abs(core(me.t).vy[me.row]) > p.walking : false;
    const [c2, s2] = cosSin((ctx.game.sceneTick * p.bobSpeed) % 360);
    for (const t of ctx.tables(p.tag)) {
      const c = core(t);
      for (let r = 0; r < t.ids.length; r++) {
        c.x[r] = p.x + (moving ? c2 * p.bob : 0);
        c.y[r] = p.y + (moving ? Math.abs(s2) * p.bob : 0) + v[V.kick] * p.kick;
        const picture = (v[V.kick] > p.fireKick ? p.fire : p.pictures)[v[V.weapon]];
        if (picture && c.sprite[r] !== picture) c.sprite[r] = picture;
      }
    }
  },
);

const hurtTint = system({ tag: tags(), alpha: num() }, "tag 엔티티(화면을 덮는 붉은 막)의 투명도를 hurt 변수에 맞춘다 (맞은 직후 hurt = hurtTicks 일 때 alpha, 점점 사라짐)", (ctx, p) => {
  const v = vars(ctx.game);
  for (const t of ctx.tables(p.tag)) {
    const a = numCol(t, "look.alpha");
    for (let r = 0; a && r < t.ids.length; r++) a[r] = (v[V.hurt] / v[V.hurtTicks]) * p.alpha;
  }
});

const turnCamera = system({ var: ref("numberVar"), speed: num() }, "var(카메라 yaw 를 담은 변수)를 초당 speed 도씩 돌린다", (ctx, p) => {
  ctx.game.vars[p.var] = (Number(ctx.game.vars[p.var]) + p.speed * ctx.dt) % 360;
});

export const systems: SystemRegistry = { bolts, eyeFollow, hurtTint, orbs, pickups, robots, rooms, turnCamera, viewGun, weapons };
