// Cinder Oath 전용 시스템 (게임 규칙): 3인칭 시점·자동 겨냥, 기사의 걷기·구르기(무적)·스태미나·공격(화톳불·상자 상호작용 겸), 해골들의 잠·추격·공격·화살 마법, 골렘 분노·내려찍기, 화톳불 쉬기·죽음·부활·승리.
import { core, fieldCol, numCol, type SystemTable } from "../../../engine/sim/ecs.ts";
import { angleOf, clamp, cosSin, len, wrapAngle } from "../../../engine/sim/math.ts";
import { dict, emits, num, obj, ref, str, system, tags } from "../../../engine/sim/params.ts";
import type { Ctx, SystemRegistry } from "../../../engine/sim/types.ts";
import { V, vars } from "./components.gen.ts";

/** a 에서 b 쪽으로 최대 step 도 돌린 각도 */
const turnToward = (a: number, b: number, step: number) => {
  const d = wrapAngle(b - a);
  return a + clamp(d, -step, step);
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
  { who: ref("component"), foes: ref("component"), mark: ref("component"), sens: num(), pitchMin: num(), pitchMax: num(), range: num(), rise: num(), lift: num(), bob: num(), follow: num(), followArc: num() },
  "3인칭 시점: 마우스·터치 끌기(ctx.mouseLook, px 당 sens 도)로 yaw·pitch 변수를 돌린다 (pitch 는 pitchMin~pitchMax). 끌지 않고 앞(up)으로 걸을 때는 기사가 보는 쪽이 yaw 에서 followArc 도 안이면 yaw 가 초당 follow 도로 그쪽을 따라간다 (패드·키보드만으로도 시점이 돈다). 겨냥은 저절로: who 둘레 range 안·높이 차 rise 안의 가장 가까운 깨어 있는 foes 를 vars.lock 에 두고 (없으면 0), mark 엔티티(표지)를 그 머리 위 lift 에 bob 만큼 오르내리며 띄운다 (없으면 숨김). 기사는 휘두를 때 그쪽을 본다",
  (ctx, p) => {
    const v = vars(ctx.game);
    const me = playerSpot(ctx, p.who);
    const m = ctx.mouseLook;
    if (m) {
      v[V.yaw] = (((v[V.yaw] + m.x * p.sens) % 360) + 360) % 360;
      v[V.pitch] = clamp(v[V.pitch] + m.y * p.sens, p.pitchMin, p.pitchMax);
    } else if (me && ctx.input.has("up")) {
      const facing = numCol(me.t, "look.angle")?.[me.row] ?? v[V.yaw];
      if (Math.abs(wrapAngle(facing - v[V.yaw])) <= p.followArc) v[V.yaw] = (((turnToward(v[V.yaw], facing, p.follow * ctx.dt) % 360) + 360) % 360);
    }
    let target: Spot | undefined;
    if (me && v[V.hp] > 0) {
      let best = p.range * p.range;
      for (const { t, row } of ctx.rows(p.foes)) {
        const st = fieldCol(t, "fsm.state")?.[row];
        if (st === "dead" || st === "sleep" || st === "home") continue;
        const s = spotOf(t, row), dx = s.x - me.x, dy = s.y - me.y, d2 = dx * dx + dy * dy;
        if (d2 < best && Math.abs(s.z - me.z) <= p.rise) [best, target] = [d2, s];
      }
    }
    v[V.lock] = target ? target.id : 0;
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

const swing = obj({ anim: ref("picture"), ticks: num(), from: num(), to: num(), dmg: num(), reach: num(), arc: num(), cost: num(), poise: num(), push: num(), lunge: num(), chainAt: num(), next: str() });

const knight = system(
  {
    tag: tags(),
    foes: ref("component"),
    speed: num(),
    accel: num(),
    turn: num(),
    regen: num(),
    regenDelay: num(),
    roll: obj({ speed: num(), ticks: num(), safeFrom: num(), safeTo: num(), cost: num(), anim: ref("picture"), back: ref("picture") }),
    drink: obj({ anim: ref("picture"), ticks: num(), at: num(), heal: num(), speed: num() }),
    drinkEvent: emits(),
    swings: dict(swing),
    anims: obj({ idle: ref("picture"), walk: ref("picture"), run: ref("picture"), hit: ref("picture"), rest: ref("picture"), dead: ref("picture") }),
    hitTicks: num(),
    restTicks: num(),
    drag: num(),
    hurtTicks: num(),
    glintTicks: num(),
    rollFloor: num(),
    buffer: num(),
    stepPace: num(),
    runAt: num(),
    reachZ: num(),
    drain: num(),
    hurtColor: str(),
    swingEvent: emits(),
    hitEvent: emits(),
    killEvent: emits(),
    rollEvent: emits(),
  },
  "기사(tag): 조작은 이동·attack·roll·heal. up/down/left/right 로 카메라(yaw) 기준 speed 로 걷고(손을 떼면 초당 accel 배로 멈춤), 몸은 움직이는 쪽으로 초당 turn 도 돈다. " +
    "heal 은 회복약(vars.flasks)이 있으면 하나 마신다: drink.ticks 동안 상체만 drink.anim (빌트인 layer) 이고 다리는 drink.speed 로 걸으며, drink.at 틱에 hp 를 drink.heal 채운다 (drinkEvent). 맞으면 마시기가 끊긴다. " +
    "roll 은 roll.cost 스태미나로 누른 쪽(안 누르면 뒤로) 구른다: roll.ticks 동안 빠르기가 rollFloor 배까지 줄며, safeFrom~safeTo 틱은 무적(vars.safe = 1). attack 은 swings 의 atk1 을 휘두른다 (겨냥 대상 vars.lock 이 있으면 그쪽으로 돌아서): from~to 틱에 몸 앞 reach 안 ±arc/2 도·높이 차 reachZ 안의 foes 에 dmg (한 번 휘두르기에 한 번), poise 만큼 쌓여 버티기를 넘으면 그 적이 멈칫하며(fsm hit) push 로 밀린다. 맞은 적은 glintTicks 동안 물든다. 적을 쓰러뜨리면 hp 가 drain 만큼 찬다. " +
    "휘두르는 중 from - buffer 틱부터 다시 누르면 chainAt 틱부터 next 로 이어 치고, to 틱 뒤에는 구르기로 끊는다. 화톳불·상자 앞(vars.prompt 가 있을 때)에서는 attack 이 휘두르기 대신 상호작용(fate)이다. 스태미나는 쓰고 regenDelay 틱 뒤 초당 regen 차오른다. hit 은 hitTicks 동안 밀려나며(틱마다 drag 배) 굳고 hurtTicks 동안 hurtColor 로 물든다. rest 는 restTicks 쉰다. 빠르기가 stepPace 아래면 서 있는 그림, speed × runAt 위면 달리는 그림",
  (ctx, p) => {
    const v = vars(ctx.game);
    const [cy, sy] = cosSin(v[V.yaw]);
    let fwd = (ctx.input.has("up") ? 1 : 0) - (ctx.input.has("down") ? 1 : 0);
    let side = (ctx.input.has("right") ? 1 : 0) - (ctx.input.has("left") ? 1 : 0);
    if (ctx.stick) [fwd, side] = [-ctx.stick.y, ctx.stick.x];
    const mag = len(fwd, side);
    if (mag > 1) [fwd, side] = [fwd / mag, side / mag];
    const mx = cy * fwd - sy * side, my = sy * fwd + cy * side, moving = mag > 0.1;
    const lockAt = v[V.lock] ? ctx.locate(v[V.lock]) : undefined;
    const lock = lockAt ? spotOf(lockAt.t, lockAt.row) : undefined;
    v[V.safe] = 0;
    if (v[V.stWait] > 0) v[V.stWait] -= 1;
    for (const t of ctx.tables(p.tag)) {
      const c = core(t), state = fieldCol(t, "fsm.state"), ticks = numCol(t, "fsm.ticks"), angle = numCol(t, "look.angle"), queued = fieldCol(t, "player.queued"), upper = fieldCol(t, "layer.sprite");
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
        c.color[r] = s === "hit" && tk < p.hurtTicks ? p.hurtColor : "#ffffff";
        if (s !== "drink" && upper) upper[r] = "";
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
          if (tk < sw.from && lockDeg !== undefined) faceTo(lockDeg, p.turn * ctx.dt);
          if (tk >= sw.from && tk <= sw.to) strike(ctx, p, c.x[r], c.y[r], numCol(t, "height.z")?.[r] ?? 0, angle[r], sw, v[V.swing]);
          if (tk >= sw.from - p.buffer && ctx.pressed.has("attack") && sw.next) queued[r] = sw.next;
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
        } else if (s === "hit") {
          [c.vx[r], c.vy[r]] = [c.vx[r] * p.drag, c.vy[r] * p.drag];
          c.sprite[r] = p.anims.hit;
          if (tk >= p.hitTicks) (ctx.setFsm(id, "idle"), (s = "idle"));
          else continue;
        } else if (s === "drink") {
          if (tk === p.drink.at) ((v[V.hp] = Math.min(v[V.maxHp], v[V.hp] + p.drink.heal)), ctx.emit(p.drinkEvent, id));
          if (tk >= p.drink.ticks) {
            // 끝난 틱에는 다시 마시지 않는다 (겹친 애니메이션이 한 틱 꺼져야 처음부터 다시 돈다)
            if (upper) upper[r] = "";
            ctx.setFsm(id, "idle");
            continue;
          } else {
            // 마시는 동안: 상체는 마시고 다리는 천천히 걷는다
            const k = Math.min(1, p.accel * ctx.dt), slow = p.drink.speed;
            [c.vx[r], c.vy[r]] = [c.vx[r] + ((moving ? mx * slow : 0) - c.vx[r]) * k, c.vy[r] + ((moving ? my * slow : 0) - c.vy[r]) * k];
            if (moving) faceTo(angleOf(mx, my), p.turn * ctx.dt);
            c.sprite[r] = len(c.vx[r], c.vy[r]) > p.stepPace ? p.anims.walk : p.anims.idle;
            continue;
          }
        } else if (s === "rest") {
          [c.vx[r], c.vy[r]] = [0, 0];
          c.sprite[r] = p.anims.rest;
          if (tk >= p.restTicks) (ctx.setFsm(id, "idle"), (s = "idle"));
          else continue;
        }
        // 서 있기·걷기 (idle)
        const tx = moving ? mx * p.speed : 0, ty = moving ? my * p.speed : 0, k = Math.min(1, p.accel * ctx.dt);
        [c.vx[r], c.vy[r]] = [c.vx[r] + (tx - c.vx[r]) * k, c.vy[r] + (ty - c.vy[r]) * k];
        if (!moving && Math.abs(c.vx[r]) + Math.abs(c.vy[r]) < 1) [c.vx[r], c.vy[r]] = [0, 0];
        if (moving) faceTo(angleOf(mx, my), p.turn * ctx.dt);
        if (v[V.stWait] <= 0) v[V.st] = Math.min(v[V.maxSt], v[V.st] + p.regen * ctx.dt);
        if (s !== "idle") ctx.setFsm(id, "idle");
        const pace = len(c.vx[r], c.vy[r]);
        c.sprite[r] = pace > p.speed * p.runAt ? p.anims.run : pace > p.stepPace ? p.anims.walk : p.anims.idle;
        if (ctx.pressed.has("heal") && v[V.flasks] > 0) {
          v[V.flasks] -= 1;
          if (upper) upper[r] = p.drink.anim;
          ctx.setFsm(id, "drink");
        } else if (!ready) continue;
        else if (ctx.pressed.has("roll")) startRoll();
        else if (ctx.pressed.has("attack") && !v[V.prompt]) startSwing("atk1");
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
function strike(ctx: Ctx, p: { foes: string; reachZ: number; glintTicks: number; drain: number; hitEvent: string; killEvent: string }, x: number, y: number, z: number, angle: number, sw: SwingDef, serial: number) {
  for (const { t, row } of ctx.rows(p.foes)) {
    const c = core(t), state = fieldCol(t, "fsm.state"), hp = numCol(t, "foe.hp"), hits = numCol(t, "foe.hits"), poise = numCol(t, "foe.poise"), mark = numCol(t, "foe.swing"), glint = numCol(t, "foe.glint");
    if (!state || !hp || !hits || !poise || !mark || !glint || state[row] === "dead" || mark[row] === serial) continue;
    const dx = c.x[row] - x, dy = c.y[row] - y, d = len(dx, dy) - c.w[row] / 2;
    const fz = numCol(t, "height.z")?.[row] ?? 0;
    if (d > sw.reach || Math.abs(fz - z) > p.reachZ || Math.abs(wrapAngle(angleOf(dx, dy) - angle)) > sw.arc / 2) continue;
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
      const v = vars(ctx.game);
      if (v[V.hp] > 0) v[V.hp] = Math.min(v[V.maxHp], v[V.hp] + p.drain);
      continue;
    }
    if (state[row] === "sleep") ctx.setFsm(id, "wake");
    if (hits[row] > poise[row]) {
      hits[row] = 0;
      ctx.setFsm(id, "hit");
      const n = len(dx, dy) || 1;
      [c.vx[row], c.vy[row]] = [(dx / n) * sw.push, (dy / n) * sw.push];
    }
  }
}

interface Blow {
  who: string;
  knock: number;
  hurtEvent: string;
  dieEvent: string;
}

/** 적의 공격이 기사(who)에게 닿았다: 구르는 무적이면 빗나가고, 아니면 hp 를 깎고 밀어낸다 */
function hitPlayer(ctx: Ctx, p: Blow, dmg: number, fromX: number, fromY: number) {
  const v = vars(ctx.game);
  const me = ctx.rows(p.who)[0];
  if (!me || v[V.hp] <= 0 || v[V.safe]) return;
  const c = core(me.t), r = me.row, id = me.t.ids[r];
  const dx = c.x[r] - fromX, dy = c.y[r] - fromY, n = len(dx, dy) || 1;
  v[V.hp] = Math.max(0, v[V.hp] - dmg);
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
    dieEvent: emits(),
  },
  "해골(tag, foe): sleep 은 who 가 sight 안(높이 차 sight/2 안)에 오면 wake(wakeEvent), wakeTicks 뒤 chase. chase 는 길 찾기로 다가가 reach 안이고 쉬는 틱(cool)이 끝났으면 atk: windup 틱까지 초당 track 도로 who 를 겨누고, windup~windup+active 틱에 reach+slack 안·몸 앞 ±arc/2 면 dmg (hitPlayer: 구르기 무적). " +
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
          if (alpha) alpha[r] = clamp(1 - (tk - p.fadeAfter) / p.fadeTicks, 0, 1);
          continue;
        }
        const enraged = k === p.boss && hp[r] < maxHp[r] * p.rage.at;
        const pace = speed[r] * (enraged ? p.rage.speed : 1);
        const dx = me ? me.x - c.x[r] : 0, dy = me ? me.y - c.y[r] : 0, dist = len(dx, dy);
        const dz = me ? Math.abs(me.z - hz[r]) : Infinity;
        const toPlayer = angleOf(dx, dy);
        const walkTo = (x: number, y: number, sp: number) => {
          const next = ctx.path({ x: c.x[r], y: c.y[r] }, { x, y })[0];
          const nx = next ? next.x - c.x[r] : 0, ny = next ? next.y - c.y[r] : 0, nd = len(nx, ny);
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
            const front = Math.abs(wrapAngle(toPlayer - angle[r])) <= p.arc / 2;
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
  { tag: tags(), who: ref("component"), graze: num(), lift: num(), knock: num(), hurtEvent: emits(), dieEvent: emits(), fizzleEvent: emits() },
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
    chestHp: num(),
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
  "판의 흐름: 화톳불(fire) reach 안에서 서 있으면 쉬기 안내(vars.prompt), attack 을 누르면 (기사는 안내가 떠 있으면 휘두르지 않는다) 불을 붙이고(flame 표시·glow) 쉰다: hp·스태미나·회복약(flasks 를 maxFlasks 로)을 채우고 그 자리를 부활 지점(spawnX·spawnY·spawnZ)으로, boss 가 쓰러진 뒤가 아니면 모든 적(쓰러진 것도)을 처음 자리로 되살려 재운다 (restEvent). 열지 않은 상자(chest) chestReach 안에서 (같은 틱에 쉬지 않았으면) attack 은 상자를 열어 최대 hp 를 chestHp 늘리고 다 채운다 (chestEvent). " +
    "기사가 쓰러지면 deadTicks 뒤 부활 지점에서 (hp·스태미나·회복약을 채워) 다시 일어나고 적도 되살아난다 (respawnEvent). boss 종류가 깨면 이름·hp 를 보스 막대 변수(bossName·bossHp·bossMax)에, hp 가 rageAt 비율 아래로 내려가면 rage 글, 쓰러지면 won 글과 winEvent, winTicks 뒤 end 씬. 알림(vars.msg)은 msgTicks 뒤 지운다",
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
    const calm = state === "idle";
    v[V.prompt] = near && calm && v[V.hp] > 0 ? (lit ? p.texts.prompt : p.texts.promptLight) : "";
    const rested = !!near && calm && v[V.hp] > 0 && ctx.pressed.has("attack");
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
    // 상자: 최대 hp 를 늘린다
    for (const ch of ctx.rows(p.chest)) {
      const b = core(ch.t), opened = fieldCol(ch.t, "chest.opened");
      if (!opened || opened[ch.row] === true || far(b.x[ch.row] - c.x[r], b.y[ch.row] - c.y[r], p.chestReach) || !calm || v[V.hp] <= 0) continue;
      v[V.prompt] = p.texts.promptChest;
      if (!ctx.pressed.has("attack") || rested) continue;
      opened[ch.row] = true;
      ctx.setField(ch.t.ids[ch.row], "glow.r", 1);
      v[V.maxHp] += p.chestHp;
      v[V.hp] = v[V.maxHp];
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
