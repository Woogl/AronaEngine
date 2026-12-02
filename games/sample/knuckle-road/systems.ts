// Knuckle Road 전용 시스템 (게임 규칙): 싸움(주인공 조작·적과 보스의 생각·타격 판정)·구역 잠금과 웨이브·승패. 수치는 game.json with.
import { core, fieldCol, numCol } from "../../../engine/sim/ecs.ts";
import type { SystemTable } from "../../../engine/sim/ecs.ts";
import { arr, bool, dict, emits, num, obj, opt, pair, ref, str, system } from "../../../engine/sim/params.ts";
import type { Infer, Resolved, Shape } from "../../../engine/sim/params.ts";
import type { Ctx, SystemRegistry } from "../../../engine/sim/types.ts";
import { C, F, V, vars } from "./components.gen.ts";
import { clamp } from "../../../engine/sim/math.ts";

/** 공격 한 가지: ticks 동안 이어지고 hitAt 틱마다 앞쪽 reach[0]~reach[1] px(뒤가 음수)·위아래 depth px 안의 상대를 친다.
 *  once 면 한 상대를 한 번만, launch 면 쓰러뜨리고 lift 면 띄운다. step 은 앞으로 나가는 속도(px/s, stepTicks 가 있으면 그 틱까지만).
 *  shot 이 있으면 hitAt 틱에 그 프리팹을 speed 로 쏘고, 탄이 맞힐 때 이 공격의 값으로 친다 */
const attack = obj({
  ticks: num(),
  hitAt: arr(num()),
  reach: pair(num()),
  depth: num(),
  damage: num(),
  knock: num(),
  stop: num("맞힌 쪽과 맞은 쪽이 멈추는 틱 (타격 정지)"),
  height: num("맞은 자리 표시를 띄울 높이 (발에서 px)"),
  launch: opt(bool()),
  lift: opt(num("맞은 적을 이 위쪽 속도(px/s)로 띄운다 (공중 air 상태, 떠 있는 동안 저글링)")),
  once: opt(bool()),
  step: opt(num()),
  stepTicks: opt(num()),
  shot: opt(ref("prefab")),
  speed: opt(num()),
});
type Attack = Infer<typeof attack>;

/** 맞은 뒤: hurt 틱 밀려나 서고, down 틱 쓰러져 있다가 getup 틱 동안 일어난다 */
const recover = obj({ hurt: num(), down: num(), getup: num() });

/** 커맨드 기술: keys 방향을 차례로 (fore·back 은 바라보는 쪽 기준, up·down) 누른 뒤 button 이면 move. from 상태에서만 (공격 상태면 그 첫 타격 뒤에 캔슬), turn 이면 돌아서서 */
const command = obj({ keys: arr(str()), button: str(), move: str(), label: str(), from: arr(str()), turn: opt(bool()) });

/** 공중 저글링: 띄운 적(air 상태, height.z·vz)은 gravity × (1 + heavier × 공중에서 맞은 수) 로 떨어지고, 떠 있는 동안 맞으면 (어느 공격이든) 다시 lift 로 뜬다.
 *  공중에서 hits 번 맞으면 땅에 닿을 때까지 맞지 않는다. 공중에서 밀리는 속도는 knock 배, 매 틱 friction 을 곱한다. 맞는 높이: 공격의 height + reach 보다 높이 뜬 적은 닿지 않는다.
 *  땅에 닿으면 land (누운 자세로 떨어진 down: 쓰러짐 시간·일어나기·KO 는 down 과 같다) */
const juggle = obj({ gravity: num(), heavier: num(), lift: num(), hits: num(), knock: num(), friction: num(), reach: num() });
type Command = Infer<typeof command>;

/** 적 종류마다 생각하는 값: speed·speedY 로 다가가 상대와 가로 gap px 에서 멈추고 (위아래는 lane px 안으로), 쉬는 틱 cool 이 끝나면 windup 틱 예비동작 뒤 attack 상태 */
const brain = obj({ speed: num(), speedY: num(), gap: num(), lane: num(), cool: pair(num()), windup: num(), attack: str() });

const brawlShape = {
  moves: dict(attack, "공격 표: \"종류_상태\" (예: hero_jab1, goblin_strike) → 공격"),
  speed: num(),
  speedY: num(),
  combo: arr(str()),
  buffer: num(),
  kick: str(),
  special: str(),
  specialCost: num(),
  rollTicks: num(),
  rollSpeed: num(),
  dodge: arr(str(), "주인공이 이 상태면 맞지 않는다 (구르기·점프킥)"),
  commands: arr(command, "커맨드 기술 (앞에 적은 것부터 맞춰 본다)"),
  commandGap: num("커맨드의 방향과 방향·마지막 방향과 버튼 사이 최대 틱"),
  moveTicks: num("커맨드 기술 이름(vars.moveText)을 보여 줄 틱"),
  weapons: dict(obj({ fire: str(), item: ref("prefab"), label: str() }), "주운 무기 (hero.weapon) → 쏘는 상태 fire (공격은 moves 의 hero_<fire>)·쓰러지면 떨굴 아이템·HUD 이름"),
  invuln: num(),
  heroRecover: recover,
  foeRecover: recover,
  friction: pair(num(), "밀려나는 속도에 매 틱 곱하는 값 [hurt, down]"),
  slideStop: num("밀려나는 속도가 이보다 느리면 멈춘다 (px/s)"),
  air: juggle,
  brains: dict(brain),
  maxAttackers: num(),
  settle: num("목표 자리에서 이만큼(px) 안이면 선다"),
  edge: num("적이 서는 자리를 화면 양 끝에서 이만큼 안쪽으로 (px)"),
  apart: pair(num(), "적끼리 가로·세로로 이만큼(px) 안에 겹치면 밀어 낸다"),
  push: num("겹친 적을 위아래로 미는 속도 (px/s)"),
  deadTicks: num(),
  chargeTicks: num(),
  chargeSpeed: num(),
  chargeSteer: num("돌진 중 주인공 줄 쪽으로 위아래 움직이는 속도 (px/s)"),
  chargeEvery: num("보스는 이 번째 공격마다 돌진한다"),
  slamRange: pair(num(), "보스가 내려찍기를 시작하는 가로·세로 거리 (px)"),
  summonAt: arr(num()),
  summonTicks: num(),
  pow: ref("prefab"),
  hitScore: num(),
  comboTicks: num(),
  powerBoost: num("주인공 공격 피해에 1 + powerBoost × vars.power 를 곱한다 (장갑을 주울수록 세게 친다)"),
  rollEvent: emits(),
  specialEvent: emits(),
  koEvent: emits(),
  knockoutEvent: emits("주인공 hp 가 0 인 채 down 이 끝났다 (a=주인공)"),
  summonEvent: emits(),
  chargeEvent: emits(),
  hitEvent: emits(),
  smashEvent: emits(),
  shotEvent: emits(),
  heroHitEvent: emits(),
  commandEvent: emits("커맨드 기술을 냈다 (a=주인공)"),
} satisfies Shape;
type Brawl = Resolved<typeof brawlShape>;

/** 행 하나 */
type Row = { t: SystemTable; row: number };

/** 그 행의 숫자 필드 읽기·쓰기 */
function nf(r: Row, path: string): number {
  return numCol(r.t, path)?.[r.row] ?? 0;
}
function setNf(r: Row, path: string, v: number) {
  const c = numCol(r.t, path);
  if (c) c[r.row] = v;
}
function state(r: Row): string {
  return String(fieldCol(r.t, F.fsm.state)?.[r.row] ?? "");
}
function kindOf(r: Row): string {
  return String(fieldCol(r.t, F.fighter.kind)?.[r.row] ?? "");
}
const isHero = (r: Row) => kindOf(r) === "hero";
const viewWidth = (ctx: Ctx) => ctx.def.view?.width ?? ctx.def.world.width;

/** 상태를 처음부터: 상태 시계(fighter.t)를 0 으로, 같은 상태면 그림도 처음부터 */
function enter(ctx: Ctx, r: Row, s: string) {
  setNf(r, F.fighter.t, 0);
  if (state(r) === s) core(r.t).animStart[r.row] = ctx.game.sceneTick;
  else ctx.setFsm(r.t.ids[r.row], s);
}
/** 다른 상태일 때만 바꾼다 (걷기·서기처럼 매 틱 고르는 상태) */
function become(ctx: Ctx, r: Row, s: string) {
  if (state(r) !== s) enter(ctx, r, s);
}
function halt(r: Row) {
  const c = core(r.t);
  c.vx[r.row] = 0;
  c.vy[r.row] = 0;
}

/** 타격 정지 중이면 멈춰 두고 true: 속도 0, 그림 시계를 한 틱 미룬다 (자세가 그대로 멈춘다). 아니면 상태 시계를 한 틱 늘린다 */
function frozen(r: Row): boolean {
  const left = nf(r, F.fighter.stop);
  if (left > 0) {
    setNf(r, F.fighter.stop, left - 1);
    halt(r);
    const c = core(r.t);
    c.animStart[r.row] = (c.animStart[r.row] ?? 0) + 1;
    return true;
  }
  setNf(r, F.fighter.t, nf(r, F.fighter.t) + 1);
  return false;
}

/** 맞아 밀려나는 중 (hurt·down): 밀리는 속도 kvx 를 마찰로 줄인다 */
function slide(r: Row, p: Brawl, friction: number) {
  const c = core(r.t), kvx = nf(r, F.fighter.kvx);
  c.vx[r.row] = kvx;
  c.vy[r.row] = 0;
  setNf(r, F.fighter.kvx, Math.abs(kvx) < p.slideStop ? 0 : kvx * friction);
}

/** 공격을 시작한다: 상태·휘두른 번호(swing, 휘두를 때마다 1 늘어 같은 공격의 두 번째 타격을 가린다) */
function begin(ctx: Ctx, r: Row, s: string) {
  enter(ctx, r, s);
  setNf(r, F.fighter.swing, nf(r, F.fighter.swing) + 1);
}

/** hurt·down·getup: 밀려났다 일어난다. 처리했으면 true. down 이 끝났는데 hp 가 없으면 onOut 을 한 번 부른다 */
function reel(ctx: Ctx, r: Row, p: Brawl, rec: Infer<typeof recover>, done: () => void, onOut: () => void): boolean {
  const s = state(r), tk = nf(r, F.fighter.t);
  if (s === "hurt") {
    slide(r, p, p.friction[0]);
    if (tk >= rec.hurt) done();
  } else if (s === "down" || s === "land") {
    slide(r, p, p.friction[1]);
    if (tk >= rec.down && nf(r, F.fighter.hp) > 0) enter(ctx, r, "getup");
    else if (tk === rec.down) onOut();
  } else if (s === "getup") {
    core(r.t).vx[r.row] = 0;
    if (tk >= rec.getup) done();
  } else return false;
  return true;
}

/** 기록할 액션 → 글자 (hero.keys 에 "글자@sceneTick" 을 공백으로 잇는다). 펀치(A)도 적어, 방향 사이에 펀치가 끼면 커맨드가 아니다 */
const KEYS: Record<string, string> = { left: "L", right: "R", up: "U", down: "D", attack: "A" };
const KEEP_KEYS = 6;

/** 지금 낼 커맨드 기술: 상태 s 에서 (공격 중이면 그 첫 타격 뒤) 방금 눌린 버튼과 hero.keys 끝 방향들이 맞는 첫 커맨드 */
function pickCommand(ctx: Ctx, p: Brawl, r: Row, s: string, pressed: (button: string) => boolean): Command | undefined {
  const mv = p.moves[`hero_${s}`];
  if (mv && nf(r, F.fighter.t) <= mv.hitAt[0]) return undefined;
  const face = core(r.t).facing[r.row] || 1;
  const rel: Record<string, string> = { U: "up", D: "down", R: face > 0 ? "fore" : "back", L: face > 0 ? "back" : "fore" };
  const hist = String(fieldCol(r.t, F.hero.keys)?.[r.row] ?? "")
    .split(" ")
    .filter(Boolean)
    .map((k) => ({ d: rel[k[0]] ?? k[0], t: Number(k.slice(2)) }));
  let punchLast = false; // 펀치가 마지막 입력이어야 한다 (펀치 뒤에 누른 방향은 커맨드가 아니다)
  while (hist.length && hist[hist.length - 1].d === "A") {
    hist.pop(); // 지금(또는 기억해 둔) 펀치: 그 앞의 방향만 본다
    punchLast = true;
  }
  const now = ctx.game.sceneTick;
  for (const c of p.commands) {
    if (!c.from.includes(s) || !pressed(c.button) || hist.length < c.keys.length) continue;
    if (c.button === "attack" && !punchLast) continue;
    const tail = hist.slice(hist.length - c.keys.length);
    const fits = tail.every((h, k) => h.d === c.keys[k] && (k === 0 || h.t - tail[k - 1].t <= p.commandGap));
    if (fits && now - tail[tail.length - 1].t <= p.commandGap + p.buffer) return c;
  }
  return undefined;
}

/** 커맨드 기술을 시작한다: 방향 기록을 비우고, turn 이면 돌아서서, 이름을 띄운다 */
function startCommand(ctx: Ctx, p: Brawl, r: Row, c: Command) {
  const id = r.t.ids[r.row], cr = core(r.t);
  ctx.setField(id, F.hero.keys, "");
  setNf(r, F.hero.buffer, 0);
  if (c.turn) cr.facing[r.row] = -(cr.facing[r.row] || 1);
  begin(ctx, r, c.move);
  const g = vars(ctx.game);
  g[V.moveText] = c.label;
  g[V.moveTicks] = p.moveTicks;
  ctx.emit(p.commandEvent, id);
}

/** 주인공 한 틱: 걷기·콤보·점프킥·회전 공격·구르기 / 맞으면 밀려났다 일어나 invuln 틱 무적 */
function heroThink(ctx: Ctx, p: Brawl, r: Row) {
  const c = core(r.t), i = r.row, id = r.t.ids[i];
  const inp = ctx.input, hit = ctx.pressed;
  if (hit.has("attack")) setNf(r, F.hero.buffer, p.buffer);
  const pressedKeys = Object.keys(KEYS).filter((d) => hit.has(d));
  if (pressedKeys.length) {
    const old = String(fieldCol(r.t, F.hero.keys)?.[i] ?? "").split(" ").filter(Boolean);
    const now = pressedKeys.map((d) => `${KEYS[d]}@${ctx.game.sceneTick}`);
    ctx.setField(id, F.hero.keys, [...old, ...now].slice(-KEEP_KEYS).join(" "));
  }
  if (frozen(r)) return;
  const s = state(r), tk = nf(r, F.fighter.t), face = c.facing[i] || 1;
  const buf = nf(r, F.hero.buffer);
  const pressed = (button: string) => hit.has(button) || (button === "attack" && buf > 0);
  const dx = (inp.has("right") ? 1 : 0) - (inp.has("left") ? 1 : 0), dy = (inp.has("down") ? 1 : 0) - (inp.has("up") ? 1 : 0);
  if (s === "idle" || s === "walk") {
    const hp = nf(r, F.fighter.hp);
    halt(r);
    if (dx) c.facing[i] = dx; // 누르고 있는 쪽으로 치고 구른다
    const cmd = pickCommand(ctx, p, r, s, pressed);
    if (cmd && !p.weapons[String(fieldCol(r.t, F.hero.weapon)?.[i] ?? "")]) startCommand(ctx, p, r, cmd);
    else if (hit.has("special") && hp > p.specialCost) {
      setNf(r, F.fighter.hp, hp - p.specialCost);
      ctx.emit(p.specialEvent, id);
      begin(ctx, r, p.special);
    } else if (hit.has("kick")) begin(ctx, r, p.kick);
    else if (hit.has("roll")) {
      setNf(r, F.fighter.inv, p.rollTicks);
      ctx.emit(p.rollEvent, id);
      enter(ctx, r, "roll");
    } else if (buf > 0) {
      setNf(r, F.hero.buffer, 0);
      const gun = p.weapons[String(fieldCol(r.t, F.hero.weapon)?.[i] ?? "")];
      if (gun) {
        const ammo = nf(r, F.hero.ammo) - 1;
        setNf(r, F.hero.ammo, ammo);
        if (ammo <= 0) ctx.setField(id, F.hero.weapon, ""); // 마지막 발이면 버린다 (쏘는 그림은 그대로)
        begin(ctx, r, gun.fire);
      } else begin(ctx, r, p.combo[0]);
    } else {
      c.vx[i] = dx * p.speed;
      c.vy[i] = dy * p.speedY;
      become(ctx, r, dx || dy ? "walk" : "idle");
    }
    return;
  }
  c.vy[i] = 0;
  const mv = p.moves[`hero_${s}`];
  const idle = () => {
    if (state(r) === "getup") setNf(r, F.fighter.inv, p.invuln);
    enter(ctx, r, "idle");
  };
  if (mv) {
    c.vx[i] = face * (mv.step ?? 0);
    const at = p.combo.indexOf(s);
    const cmd = pickCommand(ctx, p, r, s, pressed);
    if (cmd) startCommand(ctx, p, r, cmd);
    else if (at >= 0 && at + 1 < p.combo.length && buf > 0 && tk > mv.hitAt[0]) {
      setNf(r, F.hero.buffer, 0);
      begin(ctx, r, p.combo[at + 1]);
    } else if (tk >= mv.ticks) idle();
  } else if (s === "roll") {
    c.vx[i] = face * p.rollSpeed;
    if (tk >= p.rollTicks) idle();
  } else if (!reel(ctx, r, p, p.heroRecover, idle, () => ctx.emit(p.knockoutEvent, id))) c.vx[i] = 0;
}

/** 적이 지금 공격 중(예비동작 포함)인가: windup 이거나 그 종류의 공격 상태 */
const attacking = (p: Brawl, r: Row) => state(r) === "windup" || !!p.moves[`${kindOf(r)}_${state(r)}`];

type Scene = { hx: number; hy: number; heroDown: boolean; hero: boolean; cam: number; view: number };

/** 보스만의 한 틱 (서 있거나 걸을 때·부르기·돌진). 처리했으면 true, 걷기·맞기는 적 공통 */
function bossThink(ctx: Ctx, p: Brawl, r: Row, b: Infer<typeof brain>, at: Scene): boolean {
  const c = core(r.t), i = r.row, id = r.t.ids[i];
  const hp = nf(r, F.fighter.hp), max = nf(r, F.fighter.maxHp);
  const s = state(r), tk = nf(r, F.fighter.t), phase = nf(r, F.boss.phase);
  const rest = () => {
    setNf(r, F.foe.cool, ctx.rng.int(b.cool[0], b.cool[1]));
    enter(ctx, r, "idle");
  };
  const ready = s === "idle" || s === "walk";
  if (ready && phase < p.summonAt.length && hp <= max * p.summonAt[phase]) {
    setNf(r, F.boss.phase, phase + 1);
    halt(r);
    enter(ctx, r, "summon");
    ctx.emit(p.summonEvent, id);
    return true;
  }
  if (s === "summon") {
    halt(r);
    if (tk >= p.summonTicks) enter(ctx, r, "idle");
    return true;
  }
  if (s === "charge") {
    const face = c.facing[i] || 1, dy = at.hy - c.y[i];
    c.vx[i] = face * p.chargeSpeed;
    c.vy[i] = Math.abs(dy) < p.settle ? 0 : Math.sign(dy) * p.chargeSteer;
    const edge = face > 0 ? c.x[i] > at.cam + at.view - p.edge : c.x[i] < at.cam + p.edge;
    if (tk >= p.chargeTicks || edge) rest();
    return true;
  }
  if (ready && at.hero && nf(r, F.foe.cool) <= 0) {
    const n = nf(r, F.boss.count);
    c.facing[i] = at.hx < c.x[i] ? -1 : 1;
    if (n % p.chargeEvery === p.chargeEvery - 1) {
      setNf(r, F.boss.count, n + 1);
      ctx.emit(p.chargeEvent, id);
      begin(ctx, r, "charge");
      return true;
    }
    if (Math.abs(at.hx - c.x[i]) < p.slamRange[0] && Math.abs(at.hy - c.y[i]) < p.slamRange[1]) {
      setNf(r, F.boss.count, n + 1);
      halt(r);
      enter(ctx, r, "windup");
      return true;
    }
  }
  return false;
}

/** 공중(air) 한 틱: 밀리며 떨어지다 땅에 닿으면 land */
function fly(ctx: Ctx, p: Brawl, r: Row) {
  const c = core(r.t), kvx = nf(r, F.fighter.kvx);
  const vz = nf(r, "height.vz") - p.air.gravity * (1 + p.air.heavier * nf(r, F.fighter.juggle)) * ctx.dt;
  const z = nf(r, "height.z") + vz * ctx.dt;
  c.vx[r.row] = kvx;
  c.vy[r.row] = 0;
  setNf(r, F.fighter.kvx, kvx * p.air.friction);
  if (z > 0) {
    setNf(r, "height.z", z);
    setNf(r, "height.vz", vz);
    return;
  }
  setNf(r, "height.z", 0);
  setNf(r, "height.vz", 0);
  setNf(r, F.fighter.juggle, 0);
  enter(ctx, r, "land");
}

/** 적 한 틱: 주인공 옆 gap 자리로 다가가 쉬는 틱이 끝나면 (동시 공격 maxAttackers 명까지) windup → attack / 맞으면 밀려났다 일어나거나 dead. busy 는 지금 공격 중인 적 수 */
function foeThink(ctx: Ctx, p: Brawl, r: Row, at: Scene, busy: { n: number }) {
  const c = core(r.t), i = r.row, id = r.t.ids[i];
  if (frozen(r)) return;
  const kind = kindOf(r), b = p.brains[kind], s = state(r), tk = nf(r, F.fighter.t);
  if (!b) return;
  const rest = () => {
    setNf(r, F.foe.cool, ctx.rng.int(b.cool[0], b.cool[1]));
    enter(ctx, r, "idle");
  };
  const boss = !!fieldCol(r.t, F.boss.phase);
  if (boss && bossThink(ctx, p, r, b, at)) return;
  const mv = p.moves[`${kind}_${s}`];
  if (s === "idle" || s === "walk") {
    if (!at.hero) {
      halt(r);
      become(ctx, r, "idle");
      return;
    }
    // 주인공 옆 (같은 쪽) gap 자리. 그 자리가 화면 밖이면 반대쪽으로, 그래도 화면 안 edge px 안쪽으로
    const lo = at.cam + p.edge, hi = at.cam + at.view - p.edge;
    let side = c.x[i] < at.hx ? -1 : 1;
    if (at.hx + side * b.gap < lo || at.hx + side * b.gap > hi) side = -side;
    const dx = clamp(at.hx + side * b.gap, lo, hi) - c.x[i], dy = at.hy - c.y[i];
    c.facing[i] = at.hx < c.x[i] ? -1 : 1;
    const inPlace = Math.abs(dx) < p.settle && Math.abs(dy) < b.lane; // 화면 끝에 잘린 목표 자리도 이 자리다
    const onScreen = c.x[i] > at.cam && c.x[i] < at.cam + at.view;
    if (!boss && inPlace && onScreen && !at.heroDown && nf(r, F.foe.cool) <= 0 && busy.n < p.maxAttackers) {
      busy.n += 1;
      halt(r);
      enter(ctx, r, "windup");
      return;
    }
    c.vx[i] = Math.abs(dx) < p.settle ? 0 : Math.sign(dx) * b.speed;
    c.vy[i] = Math.abs(dy) < p.settle ? 0 : Math.sign(dy) * b.speedY;
    become(ctx, r, c.vx[i] || c.vy[i] ? "walk" : "idle");
  } else if (s === "windup") {
    halt(r);
    if (tk >= b.windup) begin(ctx, r, b.attack);
  } else if (s === "dead") {
    halt(r);
  } else if (s === "air") fly(ctx, p, r);
  else if (mv) {
    c.vx[i] = (c.facing[i] || 1) * (mv.step ?? 0) * (tk < (mv.stepTicks ?? mv.ticks) ? 1 : 0);
    c.vy[i] = 0;
    if (tk >= mv.ticks) rest();
  } else
    reel(ctx, r, p, p.foeRecover, rest, () => {
      enter(ctx, r, "dead");
      ctx.setField(id, F.blink.ticks, p.deadTicks);
      ctx.setField(id, F.lifespan.ticks, p.deadTicks);
      ctx.emit(p.koEvent, id);
    });
}

/** 타격 판정: 공격 상태의 hitAt 틱마다 앞 상자 안 상대 편을 친다. 쏘는 공격은 탄을 쏘고, 탄은 쏜 쪽의 상대 편(주인공 탄은 적, 적 탄은 주인공)과 겹치면 그 공격 값으로 친다. 쓰러진 주인공은 든 무기를 떨군다 */
function hits(ctx: Ctx, p: Brawl) {
  const g = vars(ctx.game);
  const fighters = ctx.rows(C.fighter);
  const safe = (r: Row) => {
    const s = state(r);
    const spent = s === "air" && (nf(r, F.fighter.juggle) >= p.air.hits || nf(r, F.fighter.hp) <= 0); // 저글링 한도를 넘었거나 쓰러진 채 떠 있다
    return nf(r, F.fighter.inv) > 0 || s === "down" || s === "land" || s === "getup" || s === "dead" || spent || (isHero(r) && p.dodge.includes(s));
  };
  /** 이 공격의 이 타격(k 번째, once 면 0)에 이미 맞았나: 맞은 쪽이 마지막으로 맞은 공격(누가·몇 번째 휘두름·몇 번째 타격)을 기억한다 */
  const already = (vic: Row, by: number, swing: number, k: number) => nf(vic, F.fighter.lastBy) === by && nf(vic, F.fighter.lastSwing) === swing && nf(vic, F.fighter.lastHit) === k;
  /** 쓰러진 주인공은 든 무기를 남은 총알과 함께 그 자리에 떨군다 */
  const dropWeapon = (r: Row) => {
    const w = p.weapons[String(fieldCol(r.t, F.hero.weapon)?.[r.row] ?? "")];
    if (!w) return;
    const c = core(r.t), e = ctx.spawn(w.item, { pos: { x: c.x[r.row], y: c.y[r.row] } });
    ctx.setField(e, F.pickup.ammo, nf(r, F.hero.ammo));
    ctx.setField(r.t.ids[r.row], F.hero.weapon, "");
  };
  const strike = (att: Row | undefined, vic: Row, mv: Attack, dir: number, k: number, byHero: boolean) => {
    const cv = core(vic.t), j = vic.row, vid = vic.t.ids[j];
    setNf(vic, F.fighter.lastBy, att ? att.t.ids[att.row] : 0);
    setNf(vic, F.fighter.lastSwing, att ? nf(att, F.fighter.swing) : 0);
    setNf(vic, F.fighter.lastHit, k);
    const boost = byHero ? 1 + p.powerBoost * g[V.power] : 1;
    const hp = nf(vic, F.fighter.hp) - Math.round(mv.damage * boost);
    setNf(vic, F.fighter.hp, hp);
    setNf(vic, F.fighter.stop, mv.stop);
    if (att) setNf(att, F.fighter.stop, mv.stop);
    cv.facing[j] = -dir;
    const pow = ctx.spawn(p.pow, { pos: { x: cv.x[j], y: cv.y[j] - mv.height } });
    ctx.emit(p.hitEvent, pow, vid);
    const steady = nf(vic, F.fighter.superArmor) > 0; // 슈퍼 아머: 쓰러지지도 움찔하지도 않고 하던 일을 잇는다 (hp 가 0 이 될 때만 쓰러진다)
    const aloft = state(vic) === "air";
    if (!isHero(vic) && !steady && (aloft || mv.lift)) {
      // 띄우기·저글링: 공중에서 맞을 때마다 juggle 이 늘어 더 빨리 떨어진다
      if (aloft) setNf(vic, F.fighter.juggle, nf(vic, F.fighter.juggle) + 1);
      setNf(vic, "height.vz", aloft ? p.air.lift : (mv.lift ?? 0));
      setNf(vic, F.fighter.kvx, dir * mv.knock * p.air.knock);
      enter(ctx, vic, "air");
      if (!aloft || hp <= 0) ctx.emit(p.smashEvent, vid);
    } else if (hp <= 0 || (mv.launch && !steady)) {
      setNf(vic, F.fighter.kvx, dir * mv.knock);
      enter(ctx, vic, "down");
      if (isHero(vic)) dropWeapon(vic);
      ctx.emit(p.smashEvent, vid);
    } else if (!nf(vic, F.fighter.armor) && !steady) {
      setNf(vic, F.fighter.kvx, dir * mv.knock);
      enter(ctx, vic, "hurt");
    }
    if (isHero(vic)) ctx.emit(p.heroHitEvent, vid);
    else if (byHero) {
      g[V.score] += p.hitScore;
      g[V.combo] = g[V.comboTicks] > 0 ? g[V.combo] + 1 : 1;
      g[V.comboTicks] = p.comboTicks;
    }
  };
  for (const a of fighters) {
    if (nf(a, F.fighter.stop) > 0) continue;
    const name = `${kindOf(a)}_${state(a)}`, mv = p.moves[name];
    const k = mv ? mv.hitAt.indexOf(nf(a, F.fighter.t)) : -1;
    if (!mv || k < 0) continue;
    const ca = core(a.t), face = ca.facing[a.row] || 1;
    if (mv.shot) {
      const e = ctx.spawn(mv.shot, { pos: { x: ca.x[a.row] + face * mv.reach[1], y: ca.y[a.row] }, vel: { x: face * (mv.speed ?? 0), y: 0 }, facing: face });
      ctx.setField(e, F.pellet.move, name);
      ctx.setField(e, F.pellet.byHero, isHero(a));
      ctx.emit(p.shotEvent, a.t.ids[a.row]);
      continue;
    }
    const hitNo = mv.once ? 0 : k, by = a.t.ids[a.row], swing = nf(a, F.fighter.swing);
    const heroSide = isHero(a);
    for (const v of fighters) {
      if (v === a || isHero(v) === heroSide || safe(v) || already(v, by, swing, hitNo)) continue;
      const cv = core(v.t);
      const dx = (cv.x[v.row] - ca.x[a.row]) * face, dy = Math.abs(cv.y[v.row] - ca.y[a.row]);
      const halfW = cv.w[v.row] / 2;
      if (dy > mv.depth || dx + halfW < mv.reach[0] || dx - halfW > mv.reach[1] || nf(v, "height.z") > mv.height + p.air.reach) continue;
      strike(a, v, mv, Math.sign(cv.x[v.row] - ca.x[a.row]) || face, hitNo, heroSide);
    }
  }
  for (const t of ctx.tables(C.pellet)) {
    const c = core(t), move = fieldCol(t, F.pellet.move), byHero = fieldCol(t, F.pellet.byHero);
    for (let i = 0; i < t.ids.length; i++) {
      const mv = p.moves[String(move?.[i] ?? "")];
      if (!mv || !ctx.alive(t.ids[i])) continue;
      for (const v of fighters) {
        const mine = !!byHero?.[i];
        if (isHero(v) === mine || safe(v)) continue;
        const cv = core(v.t);
        if (Math.abs(cv.y[v.row] - c.y[i]) > mv.depth || Math.abs(cv.x[v.row] - c.x[i]) > (cv.w[v.row] + c.w[i]) / 2 || nf(v, "height.z") > mv.height + p.air.reach) continue;
        strike(undefined, v, mv, Math.sign(c.vx[i]) || 1, 0, mine);
        ctx.destroy(t.ids[i]);
        break;
      }
    }
  }
  if (g[V.comboTicks] > 0) g[V.comboTicks] -= 1;
  else g[V.combo] = 0;
  g[V.comboText] = g[V.combo] >= 2 ? `${g[V.combo]} HITS` : "";
  if (g[V.moveTicks] > 0) g[V.moveTicks] -= 1;
  else g[V.moveText] = "";
}

/**
 * 싸움: 주인공·적·보스가 한 틱 생각하고 (moves 의 공격 표 하나를 모두가 쓴다) 타격을 판정한다. 각자의 상태 시계는 fighter.t, 타격 정지(fighter.stop) 동안은 멈춘다.
 * 주인공: 걷기, attack 은 combo 순서로 이어 치고 (누른 것을 hero.buffer 틱 기억, 다음 타는 앞 타의 첫 타격 뒤부터), kick 은 점프킥, special 은 hp 를 specialCost 만큼 써서 회전 공격 (hp 가 그보다 많을 때),
 * roll 은 rollTicks 동안 무적으로 구른다. 커맨드: 방향 액션을 누를 때마다 hero.keys 에 기록하고, commands 의 keys 를 commandGap 틱 안에 차례로 누른 뒤 button 이면 move 를 낸다
 * (from 상태에서, 공격 중이면 첫 타격 뒤 캔슬. 버튼이 펀치면 펀치가 마지막 입력일 때만. 무기를 든 채 서 있을 때는 내지 않는다). vars.moveText 에 이름을 moveTicks 틱 띄우고 commandEvent. dodge 상태면 맞지 않는다. hurt·down 은 밀려나고 heroRecover 틱 뒤 일어나 invuln 틱 무적, hp 가 없으면 down 끝에 knockoutEvent.
 * 적: brains[종류] 로 주인공 옆 gap 자리로 걸어가 쉬는 틱(foe.cool)이 끝나고 공격 중인 적이 maxAttackers 보다 적으면 windup → attack, 끝나면 cool 범위에서 쉰다.
 * down 이 끝나면 hp 가 남았으면 getup, 아니면 dead (깜빡이다 사라진다, koEvent). 겹치면 위아래로 밀어 낸다.
 * 보스: chargeEvery 번째 공격마다 돌진(charge: chargeTicks 동안 chargeSpeed 로, 주인공 줄 쪽으로 chargeSteer, 화면 끝에서 멈춤), 아니면 slamRange 안에서 windup → slam.
 * hp 가 summonAt[i] 비율 아래로 처음 내려가면 summon 상태 (summonEvent, 부하는 stage 가 부른다). bossHp·bossMax 변수.
 * 타격: hitAt 틱마다 앞 상자 안 상대 편을 친다 → hp·둘 다 stop 틱 정지·knock 밀림, hp 0 이거나 launch 면 down (superArmor 면 hp 0 일 때만), 아니면 armor·superArmor 가 없을 때 hurt, pow 와 hitEvent(a=pow)·smashEvent·heroHitEvent.
 * 공중: lift 공격에 맞거나 떠 있는 동안 맞은 적(superArmor 제외)은 air 상태로 뜬다 (air 의 저글링 규칙: 맞을수록 빨리 떨어지고 hits 번 뒤로는 안 맞는다, 땅에 닿으면 down).
 * 주인공의 공격 피해(탄 포함)는 1 + powerBoost × vars.power 배. 주인공이 치면 score += hitScore, comboTicks 안에 다음 타면 combo 를 잇는다. shot 공격은 탄(pellet.move = 공격 이름, byHero)을 쏘고 (shotEvent), 탄은 상대 편과 겹치면 그 공격으로 친다.
 * 무기: hero.weapon 이 weapons 에 있으면 attack 은 그 무기의 fire 상태로 쏘고 hero.ammo 를 하나 쓴다 (마지막 발이면 버린다). 쓰러지면 weapons[무기].item 을 남은 총알(pickup.ammo)과 함께 떨군다.
 * 그림: hero.pose = 무기를 들고 서 있거나 걸으면 "상태_무기", 아니면 fsm.state (animate 가 읽는다). vars.weaponText = "무기 이름 ×총알"
 */
const brawl = system(
  brawlShape,
  "싸움: 주인공 조작(콤보·점프킥·회전 공격·무적 구르기)·적 생각(gap 자리, 동시 공격 maxAttackers)·보스(돌진·내려찍기·부르기)·타격 판정(moves 표 하나, 타격 정지·밀림·down) / 상태 시계 fighter.t / 점수·콤보",
  (ctx, p) => {
    const g = vars(ctx.game);
    const heroRow = ctx.rows(C.hero)[0];
    const hc = heroRow ? core(heroRow.t) : undefined;
    const at: Scene = {
      hero: !!heroRow,
      hx: hc && heroRow ? hc.x[heroRow.row] : 0,
      hy: hc && heroRow ? hc.y[heroRow.row] : 0,
      heroDown: !heroRow || ["down", "getup"].includes(state(heroRow)),
      cam: ctx.game.camera.x,
      view: viewWidth(ctx),
    };
    if (heroRow) heroThink(ctx, p, heroRow);
    const rows = ctx.rows(C.foe);
    const busy = { n: rows.filter((r) => attacking(p, r)).length };
    for (const r of rows) foeThink(ctx, p, r, at, busy);
    // 걷는 적끼리 겹치면 위아래로 밀어 낸다 (줄지어 겹쳐 서지 않게)
    const walkers = rows.filter((r) => ["idle", "walk"].includes(state(r)) && nf(r, F.fighter.stop) <= 0);
    for (let a = 0; a < walkers.length; a++)
      for (let k = a + 1; k < walkers.length; k++) {
        const one = walkers[a], two = walkers[k], ca = core(one.t), cb = core(two.t);
        const dx = ca.x[one.row] - cb.x[two.row], dy = ca.y[one.row] - cb.y[two.row];
        if (Math.abs(dx) < p.apart[0] && Math.abs(dy) < p.apart[1]) {
          const push = dy >= 0 ? p.push : -p.push;
          ca.vy[one.row] += push;
          cb.vy[two.row] -= push;
        }
      }
    const boss = ctx.rows(C.boss)[0];
    g[V.bossHp] = boss ? Math.max(0, nf(boss, F.fighter.hp)) : 0;
    if (boss) g[V.bossMax] = nf(boss, F.fighter.maxHp);
    hits(ctx, p);
    // 그림 고르기: 무기를 든 주인공이 서 있거나 걸으면 "상태_무기" 자세, 아니면 상태 그대로. HUD 에 무기 이름·남은 총알
    if (heroRow) {
      const w = String(fieldCol(heroRow.t, F.hero.weapon)?.[heroRow.row] ?? ""), s = state(heroRow), gun = p.weapons[w];
      ctx.setField(heroRow.t.ids[heroRow.row], F.hero.pose, gun && (s === "idle" || s === "walk") ? `${s}_${w}` : s);
      g[V.weaponText] = gun ? `${gun.label} ×${nf(heroRow, F.hero.ammo)}` : "";
    }
  },
);

/**
 * 무대: zones[씬 이름] 이 그 스테이지의 구역들 (x = 잠글 화면의 가운데, waves = 웨이브마다 부를 프리팹들).
 * 카메라 목표(camrig)는 주인공을 따라 오른쪽으로만 가고, 다음 구역(vars.zone 번째)의 가운데에 닿으면 화면을 잠근다 (locked, lockEvent).
 * 잠긴 동안 웨이브를 차례로 화면 양 끝에서 spawnOut px 밖에 부르고 (남은 적이 nextAt 이하일 때 다음 웨이브, waveEvent), 다 쓰러뜨리면 풀고 구역의 drop 아이템을 가운데에 놓고 go 글을 blinkTicks 마다 깜빡인다 (clearEvent).
 * 부르는 적은 spawnGap px 씩 떨어져 서고 쉬는 틱 spawnCool[0] + 순서 × spawnCool[1] 뒤 싸운다. summon 이벤트마다 summon 프리팹들을 같은 방법으로 부른다.
 * 주인공·적의 발은 바닥 띠 band 안 (위아래 spawnInset px 안쪽에서 태어남), 주인공은 화면 안 margin 에 가둔다. 마지막 구역 뒤 월드 오른쪽 끝 exit px 안에 닿으면 stages 의 다음 씬으로
 * (마지막 스테이지면 적이 다 쓰러지고 주인공이 서 있을 때 win, winTicks 뒤 winScene). banner 글은 bannerTicks 뒤 지운다
 */
const stage = system(
  {
    stages: arr(ref("scene"), "스테이지 씬 순서: 끝에 닿으면 다음 씬으로"),
    zones: dict(arr(obj({ x: num(), waves: arr(arr(ref("prefab"))), drop: opt(ref("prefab")) }))),
    band: pair(num()),
    margin: num(),
    nextAt: num(),
    spawnOut: num(),
    spawnGap: num(),
    spawnInset: num(),
    spawnCool: pair(num()),
    summon: arr(ref("prefab")),
    summonOn: ref("event"),
    goText: str(),
    blinkTicks: num(),
    bannerTicks: num(),
    exit: num(),
    winTicks: num(),
    winScene: ref("scene"),
    lockEvent: emits(),
    clearEvent: emits(),
    waveEvent: emits(),
  },
  "무대: 카메라는 오른쪽으로만, 구역(zones[씬]) 가운데에서 잠그고 웨이브를 부르고 다 쓰러뜨리면 풀어 go / summonOn 이벤트에 summon 부하를 부른다 / 발은 band 안, 주인공은 화면 안 / 끝에 닿으면 stages 의 다음 씬 (마지막이면 win 뒤 winScene)",
  (ctx, p) => {
    const g = vars(ctx.game);
    const heroRow = ctx.rows(C.hero)[0];
    const rig = ctx.rows(C.camrig)[0];
    if (ctx.game.sceneTick === p.bannerTicks) g[V.banner] = "";
    const zones = p.zones[ctx.game.scene] ?? [];
    const zone = zones[g[V.zone]];
    const foes = ctx.rows(C.foe).filter((r) => state(r) !== "dead");
    const width = ctx.def.world.width, view = viewWidth(ctx), half = view / 2;
    /** names 를 화면(가운데 mid) 양 끝 밖에서 번갈아 부른다 */
    const call = (names: string[], mid: number, flip: number) =>
      names.forEach((name, k) => {
        const fromLeft = (k + flip) % 2 === 1, out = half + p.spawnOut + k * p.spawnGap;
        const y = p.band[0] + p.spawnInset + ctx.rng.int(0, p.band[1] - p.band[0] - 2 * p.spawnInset);
        const e = ctx.spawn(name, { pos: { x: fromLeft ? mid - out : mid + out, y }, facing: fromLeft ? 1 : -1 });
        ctx.setField(e, F.foe.cool, p.spawnCool[0] + k * p.spawnCool[1]);
      });
    for (const r of ctx.rows(C.fighter)) {
      const c = core(r.t), h = c.h[r.row] / 2;
      c.y[r.row] = clamp(c.y[r.row], p.band[0] - h, p.band[1] - h);
    }
    if (ctx.events(p.summonOn).length) call(p.summon, ctx.game.camera.x + half, 0);
    if (!heroRow || !rig) return;
    const hc = core(heroRow.t), rc = core(rig.t), h = heroRow.row, hid = heroRow.t.ids[h];
    if (g[V.locked] && zone) rc.x[rig.row] = zone.x;
    else {
      rc.x[rig.row] = Math.min(zone ? zone.x : width - half, Math.max(rc.x[rig.row], hc.x[h]));
      if (zone && hc.x[h] >= zone.x) {
        g[V.locked] = true;
        g[V.go] = "";
        g[V.wave] = 0;
        ctx.emit(p.lockEvent, hid);
      }
    }
    // 주인공을 화면 안에 (잠겼으면 구역 안)
    const left = g[V.locked] && zone ? zone.x - half : ctx.game.camera.x;
    hc.x[h] = Math.max(left + p.margin, Math.min(Math.min(left + view, width) - p.margin, hc.x[h])); // 칸이 좁으면 왼쪽 끝 (clamp 는 오른쪽)
    if (g[V.locked] && zone) {
      if (g[V.wave] < zone.waves.length && foes.length <= p.nextAt) {
        call(zone.waves[g[V.wave]], zone.x, g[V.wave]);
        g[V.wave] += 1;
        ctx.emit(p.waveEvent, hid);
      } else if (g[V.wave] >= zone.waves.length && foes.length === 0) {
        g[V.locked] = false;
        g[V.zone] += 1;
        g[V.go] = p.goText;
        if (zone.drop) ctx.spawn(zone.drop, { pos: { x: zone.x, y: (p.band[0] + p.band[1]) / 2 } });
        ctx.emit(p.clearEvent, hid);
      }
    }
    if (!zone && !g[V.locked]) {
      const next = p.stages[p.stages.indexOf(ctx.game.scene) + 1];
      if (!next) {
        if (["idle", "walk"].includes(state(heroRow)) && foes.length === 0) {
          g[V.go] = "";
          halt(heroRow);
          enter(ctx, heroRow, "win");
        }
        if (state(heroRow) === "win" && nf(heroRow, F.fighter.t) >= p.winTicks) ctx.goto(p.winScene);
      } else if (hc.x[h] >= width - p.exit) ctx.goto(next);
    }
    g[V.goBlink] = g[V.go] !== "" && Math.floor(ctx.game.sceneTick / p.blinkTicks) % 2 === 0 ? g[V.go] : "";
  },
);

/**
 * 규칙: hp·maxHp 변수에 주인공 체력을 적는다. 쓰러진 적(ko)마다 score += 종류별 koScore, drops[종류] 의 아이템마다 chance 확률로 그 자리(화면 안 dropInset px 안쪽, dropGap 씩 띄워)에 떨군다.
 * 서 있거나 걷는 주인공이 아이템(pickup)과 가로·세로 pickupReach 안에 겹치면 줍는다: hp += heal (maxHp 까지), power += power (maxPower 까지), weapon 이 있으면 그 무기를 ammo 발과 함께 든다 (hero.weapon·ammo, 들고 있던 무기는 버린다), pickupEvent(a=아이템). 주인공이 쓰러져 못 일어나면(knockout)
 * lives 가 남았으면 lives-1·hp 를 채우고 일어나며 (reviveEvent, blast px 안의 적(superArmor 제외)을 blastKnock 으로 날려 쓰러뜨린다), 아니면 loseScene 으로. best = max(best, score)
 */
const rules = system(
  {
    koScore: dict(num()),
    drops: dict(arr(obj({ prefab: ref("prefab"), chance: num() }))),
    dropInset: num(),
    dropGap: num(),
    pickupReach: pair(num()),
    maxPower: num(),
    pickupEvent: emits(),
    loseScene: ref("scene"), ko: ref("event"), knockout: ref("event"), reviveEvent: emits(), blast: num(),
    blastKnock: num(),
  },
  "규칙: 주인공 체력 변수 / 적을 쓰러뜨리면 종류별 점수·확률로 아이템을 떨군다 / 아이템을 주우면 회복(heal)·힘(power)·무기(weapon, 든 무기는 바꿔 든다) / 주인공이 쓰러져 못 일어나면 목숨을 써서 일어나며 주변 적을 쓰러뜨리거나, 목숨이 없으면 loseScene / best",
  (ctx, p) => {
    const g = vars(ctx.game);
    for (const { a } of ctx.events(p.ko)) {
      const l = ctx.locate(a);
      if (!l) continue;
      g[V.score] += p.koScore[kindOf(l)] ?? 0;
      // 화면 밖으로 날아가 쓰러져도 주울 수 있게 화면 안 dropInset px 안쪽에, 겹치지 않게 dropGap px 씩 띄워 떨군다
      const cam = ctx.game.camera.x, x = clamp(core(l.t).x[l.row], cam + p.dropInset, cam + viewWidth(ctx) - p.dropInset);
      let n = 0;
      for (const drop of p.drops[kindOf(l)] ?? []) {
        if (ctx.rng.next() >= drop.chance) continue;
        ctx.spawn(drop.prefab, { pos: { x: x + n * p.dropGap, y: core(l.t).y[l.row] } });
        n += 1;
      }
    }
    const heroRow = ctx.rows(C.hero)[0];
    if (heroRow) {
      const hc = core(heroRow.t), h = heroRow.row;
      const free = ["idle", "walk"].includes(state(heroRow)); // 쓰러진 채로는 줍지 않는다
      for (const it of free ? ctx.rows(C.pickup) : []) {
        const c = core(it.t);
        if (!ctx.alive(it.t.ids[it.row]) || Math.abs(c.x[it.row] - hc.x[h]) > p.pickupReach[0] || Math.abs(c.y[it.row] - hc.y[h]) > p.pickupReach[1]) continue;
        setNf(heroRow, F.fighter.hp, Math.min(nf(heroRow, F.fighter.maxHp), nf(heroRow, F.fighter.hp) + nf(it, F.pickup.heal)));
        g[V.power] = Math.min(p.maxPower, g[V.power] + nf(it, F.pickup.power));
        const weapon = String(fieldCol(it.t, F.pickup.weapon)?.[it.row] ?? "");
        if (weapon) {
          ctx.setField(heroRow.t.ids[heroRow.row], F.hero.weapon, weapon);
          setNf(heroRow, F.hero.ammo, nf(it, F.pickup.ammo));
        }
        ctx.emit(p.pickupEvent, it.t.ids[it.row]);
        ctx.destroy(it.t.ids[it.row]);
      }
      g[V.hp] = Math.max(0, nf(heroRow, F.fighter.hp));
      g[V.maxHp] = nf(heroRow, F.fighter.maxHp);
      if (ctx.events(p.knockout).length) {
        if (g[V.lives] > 1) {
          g[V.lives] -= 1;
          setNf(heroRow, F.fighter.hp, nf(heroRow, F.fighter.maxHp));
          enter(ctx, heroRow, "getup");
          ctx.emit(p.reviveEvent, heroRow.t.ids[heroRow.row]);
          const hx = core(heroRow.t).x[heroRow.row];
          for (const r of ctx.rows(C.foe)) {
            const s = state(r), dx = core(r.t).x[r.row] - hx;
            if (s === "dead" || s === "down" || s === "land" || s === "air" || nf(r, F.fighter.superArmor) > 0 || Math.abs(dx) > p.blast) continue;
            setNf(r, F.fighter.kvx, (Math.sign(dx) || 1) * p.blastKnock);
            enter(ctx, r, "down");
          }
        } else {
          g[V.lives] = 0;
          ctx.goto(p.loseScene);
        }
      }
    }
    if (g[V.score] > g[V.best]) g[V.best] = g[V.score];
  },
);

export const systems: SystemRegistry = { brawl, stage, rules };
