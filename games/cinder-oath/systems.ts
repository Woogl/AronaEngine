// Cinder Oath 전용 시스템 (게임 규칙): 3인칭 시점·락온, 기사의 걷기·구르기(무적)·스태미나·약/강공격·막기·회복약, 해골들의 잠·추격·공격·화살 마법, 골렘 분노·내려찍기, 화톳불 쉬기·죽음·부활·승리.
import { core, fieldCol, numCol, type SystemTable } from "../../engine/sim/ecs.ts";
import { angleOf, cosSin } from "../../engine/sim/math.ts";
import { dict, emits, num, obj, ref, str, system, tags } from "../../engine/sim/params.ts";
import type { Ctx, SystemRegistry } from "../../engine/sim/types.ts";
import { V, vars } from "./components.gen.ts";

/** 각도 차이를 -180~180 으로 */
const wrap = (a: number) => ((((a + 180) % 360) + 360) % 360) - 180;

/** a 에서 b 쪽으로 최대 step 도 돌린 각도 */
const turnToward = (a: number, b: number, step: number) => {
  const d = wrap(b - a);
  return a + Math.max(-step, Math.min(step, d));
};

/** (dx, dy) 가 d 보다 먼가 */
const far = (dx: number, dy: number, d: number) => dx * dx + dy * dy > d * d;

/** 행 하나의 바닥 위치·발 높이 */
interface Spot {
  t: SystemTable;
  row: number;
  id: number;
  x: number;
  y: number;
  z: number;
}

const spotOf = (t: SystemTable, row: number): Spot => {
  const c = core(t);
  return { t, row, id: t.ids[row], x: c.x[row], y: c.y[row], z: numCol(t, "height.z")?.[row] ?? 0 };
};

/** 플레이어 (첫 엔티티) */
const playerSpot = (ctx: Ctx, tag: string): Spot | undefined => {
  const p = ctx.rows(tag)[0];
  return p ? spotOf(p.t, p.row) : undefined;
};

/** 살아 있는(쓰러지지 않은) 적 */
const standing = (t: SystemTable, row: number) => fieldCol(t, "fsm.state")?.[row] !== "dead";

const scatter = system({ tag: tags(), keep: ref("component") }, "씬 첫 틱에 tag 엔티티 가운데 keep 이 없는 것을 번호로 정한 각도로 돌린다 (같은 나무·바위가 똑같아 보이지 않게)", (ctx, p) => {
  if (ctx.game.sceneTick !== 0) return;
  for (const t of ctx.tables(p.tag)) {
    if (t.components.includes(p.keep)) continue;
    const angle = numCol(t, "look.angle");
    for (let r = 0; angle && r < t.ids.length; r++) angle[r] = (t.ids[r] * 137) % 360;
  }
});

const aimCam = system(
  { who: ref("component"), foes: ref("component"), mark: ref("component"), sens: num(), turn: num(), pitchMin: num(), pitchMax: num(), range: num(), keep: num(), rise: num(), cone: num(), aimCost: num(), ease: num(), lockPitch: num(), lift: num(), bob: num(), event: emits() },
  "3인칭 시점: 마우스(ctx.mouseLook, px 당 sens 도)·lookleft/lookright(초당 turn 도)로 yaw·pitch 변수를 돌린다 (pitch 는 pitchMin~pitchMax). lock 을 누르면 who 둘레 range 안, 보는 쪽 ±cone 도·높이 차 rise 안에서 (거리 + 어긋난 각도 × aimCost) 가 가장 작은 쓰러지지 않은 foes 를 락온(vars.lock = 번호, event)하고, 다시 누르면 푼다. " +
    "락온하면 yaw 는 who 에서 대상 쪽으로, pitch 는 lockPitch 로 초당 ease 배씩 다가간다. 대상이 쓰러지거나 range × keep 밖이면 풀린다. mark 엔티티(표지)는 대상 머리 위 lift 에 bob 만큼 오르내리며 띄우고, 락온이 없으면 숨긴다",
  (ctx, p) => {
    const v = vars(ctx.game);
    const me = playerSpot(ctx, p.who);
    const m = ctx.mouseLook;
    let yaw = v[V.yaw], pitch = v[V.pitch];
    if (ctx.input.has("lookleft")) yaw -= p.turn * ctx.dt;
    if (ctx.input.has("lookright")) yaw += p.turn * ctx.dt;
    if (m && !v[V.lock]) yaw += m.x * p.sens;
    if (m) pitch += m.y * p.sens;
    let target: Spot | undefined;
    if (v[V.lock]) {
      const at = ctx.locate(v[V.lock]);
      target = at && standing(at.t, at.row) ? spotOf(at.t, at.row) : undefined;
      if (target && me && far(target.x - me.x, target.y - me.y, p.range * p.keep)) target = undefined;
      if (ctx.pressed.has("lock")) target = undefined;
    } else if (me && ctx.pressed.has("lock") && v[V.hp] > 0) {
      let best = Infinity;
      for (const { t, row } of ctx.rows(p.foes)) {
        if (!standing(t, row)) continue;
        const s = spotOf(t, row), dx = s.x - me.x, dy = s.y - me.y, d = Math.sqrt(dx * dx + dy * dy);
        const off = Math.abs(wrap(angleOf(dx, dy) - yaw));
        if (d > p.range || off > p.cone || Math.abs(s.z - me.z) > p.rise) continue;
        const score = d + off * p.aimCost;
        if (score < best) [best, target] = [score, s];
      }
      if (target) ctx.emit(p.event, target.id);
    }
    v[V.lock] = target ? target.id : 0;
    if (target && me) {
      const k = Math.min(1, p.ease * ctx.dt);
      yaw += wrap(angleOf(target.x - me.x, target.y - me.y) - yaw) * k;
      pitch += (p.lockPitch - pitch) * k;
    }
    v[V.yaw] = ((yaw % 360) + 360) % 360;
    v[V.pitch] = Math.max(p.pitchMin, Math.min(p.pitchMax, pitch));
    for (const t of ctx.tables(p.mark)) {
      const c = core(t), z = numCol(t, "height.z"), alpha = numCol(t, "look.alpha");
      for (let r = 0; r < t.ids.length; r++) {
        if (alpha) alpha[r] = target ? 1 : 0;
        if (!target) continue;
        const tall = numCol(target.t, "height.tall")?.[target.row] ?? 0;
        [c.x[r], c.y[r]] = [target.x, target.y];
        if (z) z[r] = target.z + tall + p.lift + p.bob * cosSin((ctx.game.sceneTick * 6) % 360)[1];
      }
    }
  },
);

const swing = obj({ anim: ref("picture"), ticks: num(), from: num(), to: num(), dmg: num(), reach: num(), arc: num(), cost: num(), poise: num(), push: num(), lunge: num(), chainAt: num(), next: str(), heavy: str() });

const knight = system(
  {
    tag: tags(),
    foes: ref("component"),
    walk: num(),
    run: num(),
    guardWalk: num(),
    accel: num(),
    turn: num(),
    runCost: num(),
    regen: num(),
    guardRegen: num(),
    regenDelay: num(),
    roll: obj({ speed: num(), ticks: num(), safeFrom: num(), safeTo: num(), cost: num(), anim: ref("picture"), back: ref("picture") }),
    swings: dict(swing),
    heal: obj({ amount: num(), at: num(), ticks: num(), speed: num(), anim: ref("picture") }),
    anims: obj({ idle: ref("picture"), walk: ref("picture"), run: ref("picture"), block: ref("picture"), blockhit: ref("picture"), hit: ref("picture"), rest: ref("picture"), dead: ref("picture") }),
    hitTicks: num(),
    guardTicks: num(),
    restTicks: num(),
    drag: num(),
    hurtTicks: num(),
    glintTicks: num(),
    rollFloor: num(),
    buffer: num(),
    stepPace: num(),
    reachZ: num(),
    swingEvent: emits(),
    hitEvent: emits(),
    killEvent: emits(),
    rollEvent: emits(),
    healEvent: emits(),
    hurtColor: str(),
  },
  "기사(tag): up/down/left/right 로 카메라(yaw) 기준으로 걷고 run 을 누르면 달린다 (초당 runCost 스태미나). 몸은 움직이는 쪽(락온이면 대상 쪽)으로 초당 turn 도 돈다. block 을 누르고 있으면 막기 자세(guardWalk 로 걷기, vars.guard = 1). " +
    "roll 은 roll.cost 를 써서 누른 쪽(안 누르면 뒤로) 구른다: roll.ticks 동안 빠르기가 rollFloor 배까지 줄며, safeFrom~safeTo 틱은 무적(vars.safe = 1). attack·heavy 는 swings 의 atk1·heavy 를 휘두른다: from~to 틱에 몸 앞 reach 안 ±arc/2 도의 foes 에 dmg (한 번 휘두르기에 한 번), poise 만큼 쌓여 버티기를 넘으면 그 적이 멈칫하며(fsm hit) push 로 밀린다 (높이 차 reachZ 안, 맞은 적은 glintTicks 동안 물든다). " +
    "휘두르는 중 from - buffer 틱부터 다시 누르면 chainAt 틱부터 next(heavy 는 heavy)로 이어 치고, to 틱 뒤에는 구르기로 끊는다. heal 은 회복약(vars.flasks)을 하나 써서 heal.at 틱에 amount 회복. 스태미나는 쓰고 regenDelay 틱 뒤 초당 regen(막기 중 guardRegen) 차오른다. hit·blockhit 상태는 hitTicks·guardTicks 동안 밀려나며(틱마다 drag 배) 굳는다. rest 는 restTicks 쉰다. 맞은 직후 hurtTicks 동안 hurtColor 로 물든다. 빠르기가 stepPace 아래면 서 있는 그림",
  (ctx, p) => {
    const v = vars(ctx.game);
    const [cy, sy] = cosSin(v[V.yaw]);
    let fwd = (ctx.input.has("up") ? 1 : 0) - (ctx.input.has("down") ? 1 : 0);
    let side = (ctx.input.has("right") ? 1 : 0) - (ctx.input.has("left") ? 1 : 0);
    if (ctx.stick) [fwd, side] = [-ctx.stick.y, ctx.stick.x];
    const len = Math.sqrt(fwd * fwd + side * side);
    if (len > 1) [fwd, side] = [fwd / len, side / len];
    const mx = cy * fwd - sy * side, my = sy * fwd + cy * side, moving = len > 0.1;
    const lockAt = v[V.lock] ? ctx.locate(v[V.lock]) : undefined;
    const lock = lockAt ? spotOf(lockAt.t, lockAt.row) : undefined;
    v[V.safe] = 0;
    v[V.guard] = 0;
    if (v[V.stWait] > 0) v[V.stWait] -= 1;
    for (const t of ctx.tables(p.tag)) {
      const c = core(t), state = fieldCol(t, "fsm.state"), ticks = numCol(t, "fsm.ticks"), angle = numCol(t, "look.angle"), queued = fieldCol(t, "player.queued");
      if (!state || !ticks || !angle || !queued) continue;
      for (let r = 0; r < t.ids.length; r++) {
        const id = t.ids[r], tk = ticks[r];
        let s = String(state[r]);
        const spend = (cost: number) => {
          v[V.st] = Math.max(0, v[V.st] - cost);
          v[V.stWait] = p.regenDelay;
        };
        const faceTo = (deg: number, step: number) => (angle[r] = ((turnToward(angle[r], deg, step) % 360) + 360) % 360);
        const lockDeg = lock ? angleOf(lock.x - c.x[r], lock.y - c.y[r]) : undefined;
        const startSwing = (name: string) => {
          const sw = p.swings[name];
          if (!sw) return;
          spend(sw.cost);
          v[V.swing] += 1;
          if (lockDeg !== undefined) angle[r] = lockDeg;
          else if (moving) angle[r] = angleOf(mx, my);
          queued[r] = "";
          ctx.setFsm(id, name);
          c.sprite[r] = sw.anim;
          s = name;
          ctx.emit(p.swingEvent, id);
        };
        const startRoll = () => {
          spend(p.roll.cost);
          const back = !moving;
          angle[r] = back ? angle[r] : angleOf(mx, my);
          queued[r] = back ? "back" : "";
          ctx.setFsm(id, "roll");
          c.sprite[r] = back ? p.roll.back : p.roll.anim;
          s = "roll";
          ctx.emit(p.rollEvent, id);
        };
        c.color[r] = (s === "hit" && tk < p.hurtTicks) ? p.hurtColor : "#ffffff";
        if (s === "dead") {
          [c.vx[r], c.vy[r]] = [0, 0];
          c.sprite[r] = p.anims.dead;
          continue;
        }
        const ready = v[V.st] > 0;
        const sw = p.swings[s];
        if (s === "roll") {
          if (tk >= p.roll.safeFrom && tk <= p.roll.safeTo) v[V.safe] = 1;
          const k = Math.max(0, 1 - tk / p.roll.ticks), speed = p.roll.speed * (p.rollFloor + (1 - p.rollFloor) * k), dir = queued[r] === "back" ? 180 : 0;
          const [ca, sa] = cosSin(angle[r] + dir);
          [c.vx[r], c.vy[r]] = [ca * speed, sa * speed];
          if (tk >= p.roll.ticks) (ctx.setFsm(id, "idle"), (s = "idle"), (queued[r] = ""));
          else continue;
        } else if (sw) {
          const [ca, sa] = cosSin(angle[r]);
          const lunge = tk < sw.to ? sw.lunge * (1 - tk / sw.to) : 0;
          [c.vx[r], c.vy[r]] = [ca * lunge, sa * lunge];
          if (tk < sw.from && lockDeg !== undefined) faceTo(lockDeg, p.turn * 2 * ctx.dt);
          if (tk >= sw.from && tk <= sw.to) strike(ctx, p, c.x[r], c.y[r], numCol(t, "height.z")?.[r] ?? 0, angle[r], sw, v[V.swing]);
          if (tk >= sw.from - p.buffer && ctx.pressed.has("attack") && sw.next) queued[r] = sw.next;
          if (tk >= sw.from - p.buffer && ctx.pressed.has("heavy") && sw.heavy) queued[r] = sw.heavy;
          if (tk > sw.to && ctx.pressed.has("roll") && ready) {
            startRoll();
            continue;
          }
          if (tk >= sw.chainAt && queued[r] && ready) {
            startSwing(String(queued[r]));
            continue;
          }
          if (tk >= sw.ticks) (ctx.setFsm(id, "idle"), (s = "idle"), (queued[r] = ""));
          else continue;
        } else if (s === "hit" || s === "blockhit") {
          [c.vx[r], c.vy[r]] = [c.vx[r] * p.drag, c.vy[r] * p.drag];
          c.sprite[r] = s === "hit" ? p.anims.hit : p.anims.blockhit;
          if (s === "blockhit") v[V.guard] = 1;
          if (tk >= (s === "hit" ? p.hitTicks : p.guardTicks)) (ctx.setFsm(id, "idle"), (s = "idle"));
          else continue;
        } else if (s === "heal") {
          [c.vx[r], c.vy[r]] = moving ? [mx * p.heal.speed, my * p.heal.speed] : [0, 0];
          if (tk === p.heal.at) v[V.hp] = Math.min(v[V.maxHp], v[V.hp] + p.heal.amount);
          if (tk >= p.heal.ticks) (ctx.setFsm(id, "idle"), (s = "idle"));
          else continue;
        } else if (s === "rest") {
          [c.vx[r], c.vy[r]] = [0, 0];
          c.sprite[r] = p.anims.rest;
          if (tk >= p.restTicks) (ctx.setFsm(id, "idle"), (s = "idle"));
          else continue;
        }
        // 서 있기·걷기·달리기·막기 (idle·block)
        const guarding = ctx.input.has("block") && ready;
        const running = !guarding && moving && ctx.input.has("run") && ready;
        const speed = guarding ? p.guardWalk : running ? p.run : p.walk;
        const tx = moving ? mx * speed : 0, ty = moving ? my * speed : 0, k = Math.min(1, p.accel * ctx.dt);
        [c.vx[r], c.vy[r]] = [c.vx[r] + (tx - c.vx[r]) * k, c.vy[r] + (ty - c.vy[r]) * k];
        if (!moving && Math.abs(c.vx[r]) + Math.abs(c.vy[r]) < 1) [c.vx[r], c.vy[r]] = [0, 0];
        if (lockDeg !== undefined) faceTo(lockDeg, p.turn * ctx.dt);
        else if (moving) faceTo(angleOf(mx, my), p.turn * ctx.dt);
        if (running) spend(p.runCost * ctx.dt);
        if (v[V.stWait] <= 0) v[V.st] = Math.min(v[V.maxSt], v[V.st] + (guarding ? p.guardRegen : p.regen) * ctx.dt);
        if (guarding) {
          v[V.guard] = 1;
          if (s !== "block") ctx.setFsm(id, "block");
        } else if (s !== "idle") ctx.setFsm(id, "idle");
        const pace = Math.sqrt(c.vx[r] * c.vx[r] + c.vy[r] * c.vy[r]);
        c.sprite[r] = guarding ? p.anims.block : pace > (p.walk + p.run) / 2 ? p.anims.run : pace > p.stepPace ? p.anims.walk : p.anims.idle;
        if (!ready) continue;
        if (ctx.pressed.has("roll")) startRoll();
        else if (ctx.pressed.has("attack")) startSwing("atk1");
        else if (ctx.pressed.has("heavy")) startSwing("heavy");
        else if (ctx.pressed.has("heal") && v[V.flasks] > 0) {
          v[V.flasks] -= 1;
          ctx.setFsm(id, "heal");
          c.sprite[r] = p.heal.anim;
          ctx.emit(p.healEvent, id);
        }
      }
    }
  },
);

interface SwingDef {
  dmg: number;
  reach: number;
  arc: number;
  poise: number;
  push: number;
}

/** 기사의 칼: (x, y) 에서 angle 쪽 reach 안 ±arc/2 의 적을 친다 (적의 foe.swing 이 이번 번호면 이미 맞은 것) */
function strike(ctx: Ctx, p: { foes: string; reachZ: number; glintTicks: number; hitEvent: string; killEvent: string }, x: number, y: number, z: number, angle: number, sw: SwingDef, serial: number) {
  for (const { t, row } of ctx.rows(p.foes)) {
    const c = core(t), state = fieldCol(t, "fsm.state"), hp = numCol(t, "foe.hp"), hits = numCol(t, "foe.hits"), poise = numCol(t, "foe.poise"), mark = numCol(t, "foe.swing"), glint = numCol(t, "foe.glint");
    if (!state || !hp || !hits || !poise || !mark || !glint || state[row] === "dead" || mark[row] === serial) continue;
    const dx = c.x[row] - x, dy = c.y[row] - y, d = Math.sqrt(dx * dx + dy * dy) - c.w[row] / 2;
    const fz = numCol(t, "height.z")?.[row] ?? 0;
    if (d > sw.reach || Math.abs(fz - z) > p.reachZ || Math.abs(wrap(angleOf(dx, dy) - angle)) > sw.arc / 2) continue;
    const id = t.ids[row];
    mark[row] = serial;
    hp[row] -= sw.dmg;
    hits[row] += sw.poise;
    glint[row] = p.glintTicks;
    ctx.emit(p.hitEvent, id);
    if (hp[row] <= 0) {
      hp[row] = 0;
      ctx.setFsm(id, "dead");
      [c.vx[row], c.vy[row]] = [0, 0];
      ctx.emit(p.killEvent, id);
      continue;
    }
    if (state[row] === "sleep") ctx.setFsm(id, "wake");
    if (hits[row] > poise[row]) {
      hits[row] = 0;
      ctx.setFsm(id, "hit");
      const n = Math.sqrt(dx * dx + dy * dy) || 1;
      [c.vx[row], c.vy[row]] = [(dx / n) * sw.push, (dy / n) * sw.push];
    }
  }
}

interface Blow {
  who: string;
  guardCost: number;
  guardArc: number;
  guardWait: number;
  guardKnock: number;
  knock: number;
  hurtEvent: string;
  guardEvent: string;
  dieEvent: string;
}

/** 적의 공격이 기사(who)에게 닿았다: 구르는 무적이면 빗나가고, 막는 중이고 앞에서 왔으면 스태미나로 막는다 (모자라면 막기가 깨져 절반 피해). 그 밖에는 hp 를 깎고 밀어낸다 */
function hitPlayer(ctx: Ctx, p: Blow, dmg: number, fromX: number, fromY: number) {
  const v = vars(ctx.game);
  const me = ctx.rows(p.who)[0];
  if (!me || v[V.hp] <= 0 || v[V.safe]) return;
  const c = core(me.t), r = me.row, id = me.t.ids[r];
  const dx = c.x[r] - fromX, dy = c.y[r] - fromY, n = Math.sqrt(dx * dx + dy * dy) || 1;
  const facing = numCol(me.t, "look.angle")?.[r] ?? 0;
  const front = Math.abs(wrap(angleOf(-dx, -dy) - facing)) <= p.guardArc / 2;
  let taken = dmg;
  if (v[V.guard] && front) {
    v[V.st] -= dmg * p.guardCost;
    v[V.stWait] = p.guardWait;
    if (v[V.st] >= 0) {
      ctx.setFsm(id, "blockhit");
      [c.vx[r], c.vy[r]] = [(dx / n) * p.knock * p.guardKnock, (dy / n) * p.knock * p.guardKnock];
      ctx.emit(p.guardEvent, id);
      return;
    }
    v[V.st] = 0;
    taken = dmg / 2;
  }
  v[V.hp] = Math.max(0, v[V.hp] - taken);
  [c.vx[r], c.vy[r]] = [(dx / n) * p.knock, (dy / n) * p.knock];
  if (v[V.hp] <= 0) {
    ctx.setFsm(id, "dead");
    ctx.emit(p.dieEvent, id);
  } else {
    ctx.setFsm(id, "hit");
    ctx.emit(p.hurtEvent, id);
  }
}

const foes = system(
  {
    tag: tags(),
    who: ref("component"),
    ranged: str(),
    boss: str(),
    bolt: ref("prefab"),
    boltSpeed: num(),
    boltLift: num(),
    slack: num(),
    arc: num(),
    track: num(),
    stunTicks: num(),
    wakeTicks: num(),
    leash: num(),
    keepAway: num(),
    drag: num(),
    spread: num(),
    fadeAfter: num(),
    guardCost: num(),
    guardArc: num(),
    guardWait: num(),
    guardKnock: num(),
    knock: num(),
    turn: num(),
    homeReach: num(),
    fadeTicks: num(),
    reachZ: num(),
    stopAt: num(),
    backPace: num(),
    castAt: num(),
    muzzle: num(),
    rage: obj({ at: num(), speed: num(), slam: ref("picture"), slamTicks: num(), slamAt: num(), radius: num(), dmg: num(), chance: num(), event: emits() }),
    hurtColor: str(),
    attackEvent: emits(),
    castEvent: emits(),
    wakeEvent: emits(),
    hurtEvent: emits(),
    guardEvent: emits(),
    dieEvent: emits(),
  },
  "해골(tag, foe): sleep 은 who 가 sight 안(높이 차 sight/2 안)에 오면 wake(wakeEvent), wakeTicks 뒤 chase. chase 는 길 찾기로 다가가 reach 안이고 쉬는 틱(cool)이 끝났으면 atk: windup 틱까지 초당 track 도로 who 를 겨누고, windup~windup+active 틱에 reach+slack 안·몸 앞 ±arc/2 면 dmg (hitPlayer: 구르기 무적·막기). " +
    "ranged 종류는 windup 틱에 bolt 를 who 가슴으로 boltSpeed 로 쏘고(castEvent) keepAway 안으로 오면 물러난다. atk 는 foe.atk 틱 뒤 끝나고 rest 틱 쉰다. 집(home)에서 leash 넘게 멀어지거나 who 가 쓰러지면 집으로 돌아가 hp 를 채우고 잔다. hit 은 stunTicks 동안 밀려난다(틱마다 drag 배). 걷기·깨기·추격 때 초당 turn 도로 돈다. reachZ 는 공격이 닿는 높이 차, stopAt 은 reach 의 몇 배에서 멈춰 서는지, backPace 는 물러나는 빠르기 배, castAt 은 화살이 나오는 키 비율, muzzle 은 몸에서 떨어진 거리, homeReach 안이면 집에 닿은 것, 쓰러진 몸은 fadeTicks 동안 흐려진다. " +
    "boss 종류는 hp 가 rage.at 비율 아래면 rage.speed 배 빨라지고 chance 확률로 slam(rage.slamAt 틱에 둘레 radius 에 dmg, event). 쓰러진 몸은 fadeAfter 틱 뒤 사라지듯 흐려진다. 서로·who 와 겹치면 spread 로 떼어 놓는다 (who 는 밀리지 않는다). 맞은 뒤(glint) hurtColor 로 물든다. 그림은 foe.kind + _idle·_run·_atk·_hit·_die·_wake",
  (ctx, p) => {
    const v = vars(ctx.game);
    const me = playerSpot(ctx, p.who);
    const anims = ctx.def.animations ?? {};
    for (const t of ctx.tables(p.tag)) {
      const c = core(t), state = fieldCol(t, "fsm.state"), ticks = numCol(t, "fsm.ticks"), angle = numCol(t, "look.angle"), alpha = numCol(t, "look.alpha"), hz = numCol(t, "height.z"), tall = numCol(t, "height.tall");
      const kind = fieldCol(t, "foe.kind"), hp = numCol(t, "foe.hp"), maxHp = numCol(t, "foe.maxHp"), dmg = numCol(t, "foe.dmg"), reach = numCol(t, "foe.reach"), speed = numCol(t, "foe.speed"), windup = numCol(t, "foe.windup"), active = numCol(t, "foe.active");
      const rest = numCol(t, "foe.rest"), sight = numCol(t, "foe.sight"), homeX = numCol(t, "foe.homeX"), homeY = numCol(t, "foe.homeY"), homeZ = numCol(t, "foe.homeZ"), hit = numCol(t, "foe.landed"), atk = numCol(t, "foe.atk"), cool = numCol(t, "foe.cool"), glint = numCol(t, "foe.glint");
      if (!state || !ticks || !angle || !kind || !hp || !maxHp || !dmg || !reach || !speed || !windup || !active || !rest || !sight || !homeX || !homeY || !homeZ || !hit || !atk || !cool || !glint || !hz) continue;
      for (let r = 0; r < t.ids.length; r++) {
        const id = t.ids[r], tk = ticks[r], k = String(kind[r]);
        if (maxHp[r] === 0) [maxHp[r], homeX[r], homeY[r], homeZ[r]] = [hp[r], c.x[r], c.y[r], hz[r]];
        const pic = (name: string) => {
          const a = `${k}_${name}`;
          if (Object.hasOwn(anims, a)) c.sprite[r] = a;
        };
        if (glint[r] > 0) glint[r] -= 1;
        c.color[r] = glint[r] > 0 ? p.hurtColor : "#ffffff";
        if (cool[r] > 0) cool[r] -= 1;
        let s = String(state[r]);
        if (s === "dead") {
          [c.vx[r], c.vy[r]] = [0, 0];
          pic("die");
          if (alpha) alpha[r] = Math.max(0, Math.min(1, 1 - (tk - p.fadeAfter) / p.fadeTicks));
          continue;
        }
        const enraged = k === p.boss && hp[r] < maxHp[r] * p.rage.at;
        const pace = speed[r] * (enraged ? p.rage.speed : 1);
        const dx = me ? me.x - c.x[r] : 0, dy = me ? me.y - c.y[r] : 0, dist = Math.sqrt(dx * dx + dy * dy);
        const dz = me ? Math.abs(me.z - hz[r]) : Infinity;
        const toPlayer = angleOf(dx, dy);
        const walkTo = (x: number, y: number, sp: number) => {
          const next = ctx.path({ x: c.x[r], y: c.y[r] }, { x, y })[0];
          const nx = next ? next.x - c.x[r] : 0, ny = next ? next.y - c.y[r] : 0, nd = Math.sqrt(nx * nx + ny * ny);
          [c.vx[r], c.vy[r]] = nd > 1 ? [(nx / nd) * sp, (ny / nd) * sp] : [0, 0];
          if (nd > 1) angle[r] = turnToward(angle[r], angleOf(nx, ny), p.turn * ctx.dt);
        };
        const go = (next: string) => {
          hit[r] = 0;
          ctx.setFsm(id, next);
          s = next;
        };
        if (s === "hit") {
          [c.vx[r], c.vy[r]] = [c.vx[r] * p.drag, c.vy[r] * p.drag];
          pic("hit");
          if (tk >= p.stunTicks) go("chase");
          continue;
        }
        if (s === "sleep") {
          [c.vx[r], c.vy[r]] = [0, 0];
          pic("sleep");
          if (me && v[V.hp] > 0 && dist < sight[r] && dz < sight[r] / 2) {
            go("wake");
            ctx.emit(p.wakeEvent, id);
          } else continue;
        }
        if (s === "wake") {
          [c.vx[r], c.vy[r]] = [0, 0];
          pic("wake");
          angle[r] = turnToward(angle[r], toPlayer, p.turn * ctx.dt);
          if (tk >= p.wakeTicks) go("chase");
          continue;
        }
        if (s === "home") {
          const hx = homeX[r] - c.x[r], hy = homeY[r] - c.y[r];
          pic("run");
          if (!far(hx, hy, p.homeReach)) {
            hp[r] = maxHp[r];
            go("sleep");
            [c.vx[r], c.vy[r]] = [0, 0];
          } else walkTo(homeX[r], homeY[r], pace);
          continue;
        }
        const strayed = far(c.x[r] - homeX[r], c.y[r] - homeY[r], p.leash);
        if (!me || v[V.hp] <= 0 || (strayed && k !== p.boss)) {
          go("home");
          continue;
        }
        if (s === "atk" || s === "slam") {
          const slam = s === "slam";
          const hitAt = slam ? p.rage.slamAt : windup[r], length = slam ? p.rage.slamTicks : atk[r];
          [c.vx[r], c.vy[r]] = [0, 0];
          if (tk < hitAt) angle[r] = turnToward(angle[r], toPlayer, p.track * ctx.dt);
          if (k === p.ranged) {
            if (tk === hitAt) castBolt(ctx, p, c.x[r], c.y[r], hz[r] + (tall?.[r] ?? 0) * p.castAt, me, id);
          } else if (tk >= hitAt && tk < hitAt + active[r] && hit[r] === 0) {
            const [ca, sa] = cosSin(angle[r]);
            const front = Math.abs(wrap(toPlayer - angle[r])) <= p.arc / 2;
            if (slam && tk === hitAt) ctx.emit(p.rage.event, id);
            // 내려찍기는 몸 앞쪽 둘레 radius, 휘두르기는 몸 앞 reach + slack
            const sx = c.x[r] + ca * reach[r] / 2, sy = c.y[r] + sa * reach[r] / 2;
            const near = slam ? !far(me.x - sx, me.y - sy, p.rage.radius) : dist < reach[r] + p.slack && front;
            if (near && dz < p.reachZ) {
              hitPlayer(ctx, p, slam ? p.rage.dmg : dmg[r], c.x[r], c.y[r]);
              hit[r] = 1;
            }
          }
          if (tk >= length) {
            hit[r] = 0;
            cool[r] = rest[r];
            go("chase");
          }
          continue;
        }
        // chase
        if (s !== "chase") go("chase");
        angle[r] = turnToward(angle[r], toPlayer, p.turn * ctx.dt);
        if (cool[r] <= 0 && dist < reach[r] && dz < p.reachZ) {
          [c.vx[r], c.vy[r]] = [0, 0];
          const slam = enraged && ctx.rng.next() < p.rage.chance;
          go(slam ? "slam" : "atk");
          if (slam) c.sprite[r] = p.rage.slam;
          else pic("atk");
          ctx.emit(p.attackEvent, id);
          continue;
        }
        if (k === p.ranged && dist < p.keepAway) {
          walkTo(c.x[r] - dx, c.y[r] - dy, pace * p.backPace);
          angle[r] = toPlayer;
          pic("run");
        } else if (dist > (k === p.ranged ? reach[r] * p.stopAt : reach[r] * p.stopAt)) {
          walkTo(me.x, me.y, pace);
          pic("run");
        } else {
          [c.vx[r], c.vy[r]] = [0, 0];
          pic("idle");
        }
      }
    }
    // 서로·기사와 겹치지 않게 살짝 떼어 놓는다 (쓰러진 몸은 빼고). 기사는 밀리지 않는다
    const all = ctx.rows(p.tag).filter(({ t, row }) => standing(t, row) && fieldCol(t, "fsm.state")?.[row] !== "sleep");
    const body = ctx.rows(p.who)[0];
    for (const f of body ? all : []) {
      if (!body) break;
      const a = core(body.t), b = core(f.t), ra = body.row, rb = f.row;
      const dx = b.x[rb] - a.x[ra], dy = b.y[rb] - a.y[ra], min = (a.w[ra] + b.w[rb]) / 2, d2 = dx * dx + dy * dy;
      if (d2 >= min * min || d2 === 0) continue;
      const d = Math.sqrt(d2), push = ((min - d) / d) * p.spread * 2;
      [b.vx[rb], b.vy[rb]] = [b.vx[rb] + dx * push, b.vy[rb] + dy * push];
    }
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

/** 마법 해골의 화살: (x, y, z) 에서 기사 가슴 쪽으로 */
function castBolt(ctx: Ctx, p: { bolt: string; boltSpeed: number; boltLift: number; muzzle: number; castEvent: string }, x: number, y: number, z: number, me: Spot, from: number) {
  const tz = me.z + p.boltLift;
  const dx = me.x - x, dy = me.y - y, dz = tz - z, n = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
  const b = ctx.spawn(p.bolt, { pos: { x: x + (dx / n) * p.muzzle, y: y + (dy / n) * p.muzzle }, vel: { x: (dx / n) * p.boltSpeed, y: (dy / n) * p.boltSpeed } });
  ctx.setField(b, "height.z", z);
  ctx.setField(b, "height.vz", (dz / n) * p.boltSpeed);
  ctx.emit(p.castEvent, from);
}

const bolts = system(
  { tag: tags(), who: ref("component"), graze: num(), lift: num(), guardCost: num(), guardArc: num(), guardWait: num(), guardKnock: num(), knock: num(), hurtEvent: emits(), guardEvent: emits(), dieEvent: emits(), fizzleEvent: emits() },
  "화살(tag, move3d 로 날아간다): 가운데가 who 의 몸(둘레 graze px 넓힘, 발 위 lift 까지)에 들면 bolt.dmg 로 hitPlayer 하고 사라진다. 땅에 닿거나(onGround) 막혀 멈추면 fizzleEvent 를 내고 사라진다",
  (ctx, p) => {
    const me = playerSpot(ctx, p.who);
    for (const t of ctx.tables(p.tag)) {
      const c = core(t), z = numCol(t, "height.z"), dmg = numCol(t, "bolt.dmg");
      if (!z || !dmg) continue;
      for (let r = 0; r < t.ids.length; r++) {
        const id = t.ids[r];
        if (me && Math.abs(c.x[r] - me.x) < p.graze && Math.abs(c.y[r] - me.y) < p.graze && z[r] > me.z - 10 && z[r] < me.z + p.lift) {
          hitPlayer(ctx, p, dmg[r], c.x[r] - c.vx[r], c.y[r] - c.vy[r]);
          ctx.destroy(id);
        } else if (c.onGround[r] || Math.abs(c.vx[r]) + Math.abs(c.vy[r]) < 1) {
          ctx.emit(p.fizzleEvent, id);
          ctx.destroy(id);
        }
      }
    }
  },
);

const fate = system(
  {
    who: ref("component"),
    foes: ref("component"),
    fire: ref("component"),
    flame: ref("component"),
    chest: ref("component"),
    boss: str(),
    bossName: str(),
    reach: num(),
    flameReach: num(),
    chestReach: num(),
    rageAt: num(),
    glow: num(),
    deadTicks: num(),
    winTicks: num(),
    msgTicks: num(),
    end: ref("scene"),
    texts: obj({ rest: str(), light: str(), prompt: str(), promptLight: str(), promptChest: str(), chest: str(), dead: str(), won: str(), rage: str() }),
    restEvent: emits(),
    chestEvent: emits(),
    respawnEvent: emits(),
    winEvent: emits(),
  },
  "판의 흐름: 화톳불(fire) reach 안에서 서 있으면 쉬기 안내(vars.prompt), use 를 누르면 불을 붙이고(flame 표시·glow) 쉰다: hp·스태미나·회복약을 채우고 그 자리를 부활 지점(spawnX·spawnY·spawnZ)으로, boss 가 쓰러진 뒤가 아니면 모든 적(쓰러진 것도)을 처음 자리로 되살려 재운다 (restEvent). 열지 않은 상자(chest) chestReach 안에서 (같은 틱에 쉬지 않았으면) use 는 상자를 열어 회복약 최대치를 하나 늘린다 (chestEvent). " +
    "기사가 쓰러지면 deadTicks 뒤 부활 지점에서 다시 일어나고 적도 되살아난다 (respawnEvent). boss 종류가 깨면 이름·hp 를 보스 막대 변수(bossName·bossHp·bossMax)에, hp 가 rageAt 비율 아래로 내려가면 rage 글, 쓰러지면 won 글과 winEvent, winTicks 뒤 end 씬. 알림(vars.msg)은 msgTicks 뒤 지운다",
  (ctx, p) => {
    const v = vars(ctx.game);
    const me = ctx.rows(p.who)[0];
    if (!me) return;
    const c = core(me.t), r = me.row, id = me.t.ids[r], hz = numCol(me.t, "height.z");
    const state = String(fieldCol(me.t, "fsm.state")?.[r] ?? "");
    const say = (text: string) => ((v[V.msg] = text), (v[V.msgTicks] = p.msgTicks));
    if (ctx.game.sceneTick === 0) [v[V.spawnX], v[V.spawnY], v[V.spawnZ]] = [c.x[r], c.y[r], hz?.[r] ?? 0];
    if (v[V.msgTicks] > 0 && --v[V.msgTicks] === 0) v[V.msg] = "";
    const revive = () => {
      for (const { t, row } of ctx.rows(p.foes)) {
        const f = core(t), kind = fieldCol(t, "foe.kind"), st = fieldCol(t, "fsm.state");
        const hp = numCol(t, "foe.hp"), maxHp = numCol(t, "foe.maxHp"), landed = numCol(t, "foe.landed"), hits = numCol(t, "foe.hits"), cool = numCol(t, "foe.cool"), hx = numCol(t, "foe.homeX"), hy = numCol(t, "foe.homeY"), hzz = numCol(t, "foe.homeZ"), z = numCol(t, "height.z"), alpha = numCol(t, "look.alpha");
        if (!hp || !maxHp || !hx || !hy || !hzz || maxHp[row] === 0) continue;
        if (kind?.[row] === p.boss && st?.[row] === "dead") continue;
        if (kind?.[row] === p.boss) v[V.raged] = false;
        [f.x[row], f.y[row], f.vx[row], f.vy[row], hp[row]] = [hx[row], hy[row], 0, 0, maxHp[row]];
        if (z) z[row] = hzz[row];
        if (alpha) alpha[row] = 1;
        if (landed) landed[row] = 0;
        if (hits) hits[row] = 0;
        if (cool) cool[row] = 0;
        ctx.setFsm(t.ids[row], "sleep");
      }
    };
    // 화톳불
    let near: { t: SystemTable; row: number } | undefined;
    for (const f of ctx.rows(p.fire)) {
      const b = core(f.t);
      if (!far(b.x[f.row] - c.x[r], b.y[f.row] - c.y[r], p.reach)) near = f;
    }
    const lit = near ? fieldCol(near.t, "bonfire.lit")?.[near.row] === true : false;
    const calm = state === "idle" || state === "block";
    v[V.prompt] = near && calm && v[V.hp] > 0 ? (lit ? p.texts.prompt : p.texts.promptLight) : "";
    const rested = !!near && calm && v[V.hp] > 0 && ctx.pressed.has("use");
    if (near && rested) {
      const b = core(near.t), fireId = near.t.ids[near.row];
      if (!lit) {
        ctx.setField(fireId, "bonfire.lit", true);
        ctx.setField(fireId, "glow.r", p.glow);
        for (const fl of ctx.rows(p.flame)) {
          const f = core(fl.t);
          if (!far(f.x[fl.row] - b.x[near.row], f.y[fl.row] - b.y[near.row], p.flameReach)) ctx.setField(fl.t.ids[fl.row], "look.alpha", 1);
        }
      }
      say(lit ? p.texts.rest : p.texts.light);
      [v[V.hp], v[V.st], v[V.flasks]] = [v[V.maxHp], v[V.maxSt], v[V.maxFlasks]];
      [v[V.spawnX], v[V.spawnY], v[V.spawnZ]] = [c.x[r], c.y[r], hz?.[r] ?? 0];
      v[V.lock] = 0;
      [c.vx[r], c.vy[r]] = [0, 0];
      ctx.setFsm(id, "rest");
      revive();
      ctx.emit(p.restEvent, fireId);
    }
    // 상자: 회복약 최대치 +1
    for (const ch of ctx.rows(p.chest)) {
      const b = core(ch.t), opened = fieldCol(ch.t, "chest.opened");
      if (!opened || opened[ch.row] === true || far(b.x[ch.row] - c.x[r], b.y[ch.row] - c.y[r], p.chestReach) || !calm || v[V.hp] <= 0) continue;
      v[V.prompt] = p.texts.promptChest;
      if (!ctx.pressed.has("use") || rested) continue;
      opened[ch.row] = true;
      ctx.setField(ch.t.ids[ch.row], "glow.r", 1);
      v[V.maxFlasks] += 1;
      v[V.flasks] += 1;
      say(p.texts.chest);
      ctx.emit(p.chestEvent, ch.t.ids[ch.row]);
    }
    // 죽음·부활
    if (state === "dead") {
      v[V.deadTicks] += 1;
      if (v[V.deadTicks] === 1) ((v[V.msg] = p.texts.dead), (v[V.msgTicks] = p.deadTicks), (v[V.lock] = 0));
      if (v[V.deadTicks] >= p.deadTicks) {
        v[V.deadTicks] = 0;
        [c.x[r], c.y[r], c.vx[r], c.vy[r]] = [v[V.spawnX], v[V.spawnY], 0, 0];
        if (hz) hz[r] = v[V.spawnZ];
        [v[V.hp], v[V.st], v[V.flasks]] = [v[V.maxHp], v[V.maxSt], v[V.maxFlasks]];
        ctx.setFsm(id, "idle");
        revive();
        ctx.emit(p.respawnEvent, id);
      }
    }
    // 보스
    for (const { t, row } of ctx.rows(p.foes)) {
      if (fieldCol(t, "foe.kind")?.[row] !== p.boss) continue;
      const st = String(fieldCol(t, "fsm.state")?.[row] ?? ""), hp = numCol(t, "foe.hp")?.[row] ?? 0, maxHp = numCol(t, "foe.maxHp")?.[row] ?? 1;
      const awake = st !== "sleep" && st !== "home" && st !== "dead";
      v[V.bossName] = awake && !v[V.won] ? p.bossName : "";
      [v[V.bossHp], v[V.bossMax]] = [awake ? hp : 0, Math.max(1, maxHp)];
      if (awake && hp < maxHp * p.rageAt && !v[V.raged]) ((v[V.raged] = true), say(p.texts.rage));
      if (st === "dead" && !v[V.won]) {
        v[V.won] = true;
        say(p.texts.won);
        v[V.msgTicks] = p.winTicks;
        ctx.emit(p.winEvent, t.ids[row]);
      }
    }
    if (v[V.won]) {
      v[V.endTicks] += 1;
      if (v[V.endTicks] >= p.winTicks) ctx.goto(p.end);
    }
  },
);

export const systems: SystemRegistry = { scatter, aimCam, knight, foes, bolts, fate };
