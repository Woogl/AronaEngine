// Knuckle Road 전용 시스템 (게임 규칙): 주인공 조작·적 생각·타격 판정·구역 잠금과 웨이브·승패. 수치는 game.json with.
import { core, fieldCol, numCol } from "../../engine/sim/ecs.ts";
import { arr, bool, dict, emits, num, obj, opt, pair, ref, str, system } from "../../engine/sim/params.ts";
import type { Ctx, SystemRegistry } from "../../engine/sim/types.ts";
import type { SystemTable } from "../../engine/sim/ecs.ts";
import { C, F, V, vars } from "./components.gen.ts";

/** 공격 한 가지: ticks 동안 이어지고 hitAt 틱마다 앞쪽 reach[0]~reach[1] px(뒤가 음수)·위아래 depth px 안의 상대를 친다.
 *  once 면 한 상대를 한 번만, launch 면 쓰러뜨린다. step 은 앞으로 나가는 속도(px/s). shot 이 있으면 치지 않고 그 프리팹을 speed 로 쏜다 */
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
  once: opt(bool()),
  step: opt(num()),
  shot: opt(ref("prefab")),
  speed: opt(num()),
});
type Attack = { ticks: number; hitAt: number[]; reach: [number, number]; depth: number; damage: number; knock: number; stop: number; height: number; launch?: boolean; once?: boolean; step?: number; shot?: string; speed?: number };

/** 적 종류마다 생각하는 값: speed 로 다가가 상대와 가로 gap px 에서 멈추고 (위아래는 lane px 안으로), 쉬는 틱 cool 이 끝나면 windup 틱 예비동작 뒤 attack 상태 */
const brain = obj({ speed: num(), gap: num(), lane: num(), cool: pair(num()), windup: num(), attack: str() });

/** 행 하나를 쉽게 다루는 묶음 */
type Row = { t: SystemTable; row: number };
const col = (t: SystemTable, path: string) => numCol(t, path);

/** 그 행의 숫자 필드 읽기·쓰기 */
function nf(r: Row, path: string): number {
  return col(r.t, path)?.[r.row] ?? 0;
}
function setNf(r: Row, path: string, v: number) {
  const c = col(r.t, path);
  if (c) c[r.row] = v;
}
function state(r: Row): string {
  return String(fieldCol(r.t, F.fsm.state)?.[r.row] ?? "");
}
function kindOf(r: Row): string {
  return String(fieldCol(r.t, F.fighter.kind)?.[r.row] ?? "");
}
/** 상태를 처음부터 다시 (같은 상태면 시계만 0) */
function restart(ctx: Ctx, r: Row, s: string) {
  if (state(r) === s) setNf(r, F.fsm.ticks, 0);
  else ctx.setFsm(r.t.ids[r.row], s);
}

/** 타격 정지 중이면 멈춰 두고 true: 속도 0, 상태 시계와 그림 시계를 한 틱 되돌린다 (자세가 그대로 멈춘다) */
function frozen(r: Row): boolean {
  const left = nf(r, F.fighter.stop);
  if (left <= 0) return false;
  setNf(r, F.fighter.stop, left - 1);
  const c = core(r.t);
  c.vx[r.row] = 0;
  c.vy[r.row] = 0;
  setNf(r, F.fsm.ticks, nf(r, F.fsm.ticks) - 1);
  c.animStart[r.row] = (c.animStart[r.row] ?? 0) + 1;
  return true;
}

/** 맞아 밀려나는 중 (hurt·down): 밀리는 속도 kvx 를 마찰로 줄인다 */
function slide(r: Row, friction: number) {
  const c = core(r.t), kvx = nf(r, F.fighter.kvx);
  c.vx[r.row] = kvx;
  c.vy[r.row] = 0;
  setNf(r, F.fighter.kvx, Math.abs(kvx) < 8 ? 0 : kvx * friction);
}

/** 공격을 시작한다: 상태·휘두른 틱(swing) */
function begin(ctx: Ctx, r: Row, s: string) {
  restart(ctx, r, s);
  setNf(r, F.fighter.swing, ctx.game.tick);
}

/**
 * 주인공: 서 있거나 걸을 때 방향 액션으로 걷고 (위아래는 speedY), attack 은 combo 순서로 이어 치고 (누른 것을 buffer 틱 기억, 다음 타는 앞 타의 첫 타격 뒤부터),
 * kick 은 점프킥, special 은 hp 를 specialCost 만큼 써서 회전 공격 (hp 가 그보다 많을 때), roll 은 rollTicks 동안 무적으로 구른다.
 * hurt·down 은 밀려나고 hurtTicks·downTicks 뒤 일어나 (getup, getupTicks) invuln 틱 동안 무적. 타격 정지(fighter.stop) 동안은 멈춘다
 */
const hero = system(
  {
    speed: num(),
    speedY: num(),
    moves: dict(attack),
    combo: arr(str()),
    buffer: num(),
    kick: str(),
    special: str(),
    specialCost: num(),
    rollTicks: num(),
    rollSpeed: num(),
    hurtTicks: num(),
    downTicks: num(),
    getupTicks: num(),
    invuln: num(),
    rollEvent: emits(),
    specialEvent: emits(),
  },
  "주인공 조작: 걷기·콤보(combo, buffer 틱 선입력)·점프킥(kick)·hp 를 쓰는 회전 공격(special)·무적 구르기(roll) / hurt·down 은 밀려났다 일어나 invuln 틱 무적 / 타격 정지 중엔 멈춤",
  (ctx, p) => {
    for (const r of ctx.rows(C.hero)) {
      const c = core(r.t), i = r.row, id = r.t.ids[i];
      const inp = ctx.input, hit = ctx.pressed;
      const buf = nf(r, F.hero.buffer);
      setNf(r, F.hero.buffer, hit.has("attack") ? p.buffer : Math.max(0, buf - 1));
      if (nf(r, F.fighter.inv) > 0) setNf(r, F.fighter.inv, nf(r, F.fighter.inv) - 1);
      if (frozen(r)) continue;
      const s = state(r), tk = nf(r, F.fsm.ticks), face = c.facing[i] || 1;
      const mv = p.moves[`hero_${s}`] as Attack | undefined;
      if (s === "idle" || s === "walk") {
        const hp = nf(r, F.fighter.hp);
        let acted = true;
        if (hit.has("special") && hp > p.specialCost) {
          setNf(r, F.fighter.hp, hp - p.specialCost);
          ctx.emit(p.specialEvent, id);
          begin(ctx, r, p.special);
        } else if (hit.has("kick")) begin(ctx, r, p.kick);
        else if (hit.has("roll")) {
          const dx = (inp.has("right") ? 1 : 0) - (inp.has("left") ? 1 : 0);
          if (dx) c.facing[i] = dx;
          setNf(r, F.fighter.inv, p.rollTicks);
          ctx.emit(p.rollEvent, id);
          restart(ctx, r, "roll");
        } else if (buf > 0 || hit.has("attack")) {
          setNf(r, F.hero.buffer, 0);
          begin(ctx, r, p.combo[0]);
        } else acted = false;
        if (acted) {
          c.vx[i] = 0;
          c.vy[i] = 0;
          continue;
        }
        const dx = (inp.has("right") ? 1 : 0) - (inp.has("left") ? 1 : 0), dy = (inp.has("down") ? 1 : 0) - (inp.has("up") ? 1 : 0);
        c.vx[i] = dx * p.speed;
        c.vy[i] = dy * p.speedY;
        if (dx) c.facing[i] = dx;
        ctx.setFsm(id, dx || dy ? "walk" : "idle");
        continue;
      }
      c.vy[i] = 0;
      if (mv) {
        c.vx[i] = face * (mv.step ?? 0);
        const at = p.combo.indexOf(s);
        if (at >= 0 && at + 1 < p.combo.length && nf(r, F.hero.buffer) > 0 && tk > mv.hitAt[0]) {
          setNf(r, F.hero.buffer, 0);
          begin(ctx, r, p.combo[at + 1]);
        } else if (tk >= mv.ticks) ctx.setFsm(id, "idle");
      } else if (s === "roll") {
        c.vx[i] = face * p.rollSpeed;
        if (tk >= p.rollTicks) ctx.setFsm(id, "idle");
      } else if (s === "hurt") {
        slide(r, 0.85);
        if (tk >= p.hurtTicks) ctx.setFsm(id, "idle");
      } else if (s === "down") {
        slide(r, 0.9);
        if (tk >= p.downTicks && nf(r, F.fighter.hp) > 0) ctx.setFsm(id, "getup");
      } else if (s === "getup") {
        c.vx[i] = 0;
        if (tk >= p.getupTicks) {
          setNf(r, F.fighter.inv, p.invuln);
          ctx.setFsm(id, "idle");
        }
      } else c.vx[i] = 0;
    }
  },
);

/** 적이 지금 공격 중(예비동작 포함)인가 */
const attacking = (s: string) => s === "windup" || s === "strike" || s === "shoot" || s === "slam" || s === "charge";

/**
 * 적: brains[종류] 값으로 주인공 옆 (같은 쪽, 가로 gap)으로 걸어가 쉬는 틱(foe.cool)이 끝나고 동시에 공격하는 적이 maxAttackers 보다 적으면 windup → attack 상태.
 * 공격이 끝나면 cool 범위에서 다시 쉰다. hurt·down 은 밀려나고, down 이 끝나면 hp 가 남았으면 getup, 아니면 dead (blink·lifespan 으로 깜빡이다 사라진다, koEvent).
 * 서로 겹치면 위아래로 밀어 낸다. 보스(boss 컴포넌트)는 bossBrain 이 따로 고른다 (걷기·맞기는 여기)
 */
const foes = system(
  {
    brains: dict(brain),
    moves: dict(attack),
    maxAttackers: num(),
    hurtTicks: num(),
    downTicks: num(),
    getupTicks: num(),
    deadTicks: num(),
    apart: num(),
    edge: num("적이 서는 자리를 화면 양 끝에서 이만큼 안쪽으로 (px)"),
    koEvent: emits(),
  },
  "적 생각: 주인공 옆 gap 자리로 다가가 쉬는 틱이 끝나면 (동시 공격 maxAttackers 명까지) windup → attack / 맞으면 밀려나고 down 뒤 getup 또는 dead(koEvent, 깜빡이다 사라짐) / 서로 겹치면 위아래로 밀어 냄",
  (ctx, p) => {
    const heroRow = ctx.rows(C.hero)[0];
    const hx = heroRow ? core(heroRow.t).x[heroRow.row] : 0, hy = heroRow ? core(heroRow.t).y[heroRow.row] : 0;
    const heroDown = !heroRow || ["down", "getup"].includes(state(heroRow));
    const rows = ctx.rows(C.foe);
    let busy = rows.filter((r) => attacking(state(r))).length;
    for (const r of rows) {
      const c = core(r.t), i = r.row, id = r.t.ids[i];
      if (frozen(r)) continue;
      const kind = kindOf(r), b = p.brains[kind], s = state(r), tk = nf(r, F.fsm.ticks);
      if (!b) continue;
      const cool = nf(r, F.foe.cool);
      if (cool > 0) setNf(r, F.foe.cool, cool - 1);
      const rest = () => setNf(r, F.foe.cool, ctx.rng.int(b.cool[0], b.cool[1]));
      if (s === "idle" || s === "walk") {
        if (!heroRow) {
          c.vx[i] = 0;
          c.vy[i] = 0;
          ctx.setFsm(id, "idle");
          continue;
        }
        // 주인공 옆 (같은 쪽) gap 자리. 그 자리가 화면 밖이면 반대쪽으로, 그래도 화면 안 edge px 안쪽으로
        const cam = ctx.game.camera.x;
        let side = c.x[i] < hx ? -1 : 1;
        if (hx + side * b.gap < cam + p.edge || hx + side * b.gap > cam + 960 - p.edge) side = -side;
        const tx = Math.max(cam + p.edge, Math.min(cam + 960 - p.edge, hx + side * b.gap)), ty = hy;
        const dx = tx - c.x[i], dy = ty - c.y[i];
        c.facing[i] = hx < c.x[i] ? -1 : 1;
        const near = Math.abs(dx) < 10 + Math.max(0, Math.abs(hx - c.x[i]) - b.gap) && Math.abs(dy) < b.lane && c.x[i] > cam && c.x[i] < cam + 960;
        if (near && !heroDown && cool <= 0 && busy < p.maxAttackers && !fieldCol(r.t, F.boss.phase)) {
          busy += 1;
          c.vx[i] = 0;
          c.vy[i] = 0;
          restart(ctx, r, "windup");
          continue;
        }
        c.vx[i] = Math.abs(dx) < 6 ? 0 : Math.sign(dx) * b.speed;
        c.vy[i] = Math.abs(dy) < 4 ? 0 : Math.sign(dy) * b.speed * 0.7;
        ctx.setFsm(id, c.vx[i] || c.vy[i] ? "walk" : "idle");
      } else if (s === "windup") {
        c.vx[i] = 0;
        c.vy[i] = 0;
        if (tk >= b.windup) begin(ctx, r, b.attack);
      } else if (s === "hurt") {
        slide(r, 0.85);
        if (tk >= p.hurtTicks) {
          rest();
          ctx.setFsm(id, "idle");
        }
      } else if (s === "down") {
        slide(r, 0.9);
        if (tk >= p.downTicks) {
          if (nf(r, F.fighter.hp) > 0) ctx.setFsm(id, "getup");
          else {
            ctx.setFsm(id, "dead");
            ctx.setField(id, "blink.ticks", p.deadTicks);
            ctx.setField(id, "lifespan.ticks", p.deadTicks);
            ctx.emit(p.koEvent, id);
          }
        }
      } else if (s === "getup") {
        c.vx[i] = 0;
        if (tk >= p.getupTicks) {
          rest();
          ctx.setFsm(id, "idle");
        }
      } else if (s === "dead") {
        c.vx[i] = 0;
      } else {
        const mv = p.moves[`${kind}_${s}`] as Attack | undefined;
        if (mv && s !== "charge") {
          c.vx[i] = (c.facing[i] || 1) * (mv.step ?? 0) * (tk < mv.ticks / 2 ? 1 : 0);
          c.vy[i] = 0;
          if (tk >= mv.ticks) {
            rest();
            ctx.setFsm(id, "idle");
          }
        }
      }
    }
    // 겹친 적끼리 위아래로 밀어 낸다 (줄지어 겹쳐 서지 않게)
    for (let a = 0; a < rows.length; a++)
      for (let k = a + 1; k < rows.length; k++) {
        const one = rows[a], two = rows[k], ca = core(one.t), cb = core(two.t);
        const dx = ca.x[one.row] - cb.x[two.row], dy = ca.y[one.row] - cb.y[two.row];
        if (Math.abs(dx) < p.apart && Math.abs(dy) < p.apart / 3) {
          const push = dy >= 0 ? 30 : -30;
          ca.vy[one.row] += push;
          cb.vy[two.row] -= push;
        }
      }
  },
);

/**
 * 보스: 쉬는 동안 걷기는 foes 가 하고, 공격 차례(foe.cool 끝)에는 세 번째마다 돌진(charge: chargeTicks 동안 chargeSpeed 로 앞으로, 화면 끝에서 멈춤), 아니면 windup → slam.
 * hp 가 summonAt[i] 비율 아래로 처음 내려가면 summon 상태로 minions 를 화면 양 끝에서 부른다 (summonEvent). bossHp·bossMax 변수에 체력을 적는다
 */
const bossBrain = system(
  { chargeTicks: num(), chargeSpeed: num(), summonAt: arr(num()), summonTicks: num(), minions: arr(ref("prefab")), cool: pair(num()), summonEvent: emits(), chargeEvent: emits() },
  "보스: 세 번째 공격마다 돌진(charge), 아니면 내려찍기(slam) / hp 가 summonAt 비율 아래로 처음 내려가면 summon 으로 minions 를 부른다 / bossHp·bossMax 변수",
  (ctx, p) => {
    const g = vars(ctx.game);
    const heroRow = ctx.rows(C.hero)[0];
    const cam = ctx.game.camera;
    if (!ctx.rows(C.boss).length) g[V.bossHp] = 0;
    for (const r of ctx.rows(C.boss)) {
      const c = core(r.t), i = r.row, id = r.t.ids[i];
      const hp = nf(r, F.fighter.hp), max = nf(r, F.fighter.maxHp);
      g[V.bossHp] = Math.max(0, hp);
      g[V.bossMax] = max;
      if (nf(r, F.fighter.stop) > 0) continue;
      const s = state(r), tk = nf(r, F.fsm.ticks), phase = nf(r, F.boss.phase);
      if (s === "dead" || s === "down" || s === "getup" || s === "hurt") continue;
      // 부르기
      if (phase < p.summonAt.length && hp <= max * p.summonAt[phase] && (s === "idle" || s === "walk")) {
        setNf(r, F.boss.phase, phase + 1);
        c.vx[i] = 0;
        c.vy[i] = 0;
        restart(ctx, r, "summon");
        ctx.emit(p.summonEvent, id);
        p.minions.forEach((m, k) => {
          const left = k % 2 === 0;
          const e = ctx.spawn(m, { pos: { x: left ? cam.x - 60 : cam.x + 1020, y: 400 + ((k * 47) % 110) }, facing: left ? 1 : -1 });
          ctx.setField(e, F.foe.cool, 40 + k * 20);
        });
        continue;
      }
      if (s === "summon") {
        c.vx[i] = 0;
        if (tk >= p.summonTicks) ctx.setFsm(id, "idle");
        continue;
      }
      if (s === "charge") {
        const face = c.facing[i] || 1;
        c.vx[i] = face * p.chargeSpeed;
        c.vy[i] = 0;
        const edge = face > 0 ? c.x[i] > cam.x + 960 - 80 : c.x[i] < cam.x + 80;
        if (tk >= p.chargeTicks || edge) {
          setNf(r, F.foe.cool, ctx.rng.int(p.cool[0], p.cool[1]));
          ctx.setFsm(id, "idle");
        }
        continue;
      }
      if ((s === "idle" || s === "walk") && heroRow && nf(r, F.foe.cool) <= 0) {
        const n = nf(r, F.boss.count);
        const hx = core(heroRow.t).x[heroRow.row], hy = core(heroRow.t).y[heroRow.row];
        c.facing[i] = hx < c.x[i] ? -1 : 1;
        if (n % 3 === 2) {
          setNf(r, F.boss.count, n + 1);
          c.y[i] = c.y[i] + (hy - c.y[i]) * 0.5; // 돌진은 주인공 줄 쪽으로 반쯤 맞춰 든다
          ctx.emit(p.chargeEvent, id);
          begin(ctx, r, "charge");
        } else if (Math.abs(hx - c.x[i]) < 220 && Math.abs(hy - c.y[i]) < 40) {
          setNf(r, F.boss.count, n + 1);
          c.vx[i] = 0;
          c.vy[i] = 0;
          restart(ctx, r, "windup");
        }
      }
    }
  },
);

/**
 * 타격 판정: 공격 상태(moves 의 "종류_상태")의 hitAt 틱마다 앞쪽 상자 안의 상대 편(주인공 ↔ 적)을 친다. 무적(fighter.inv > 0)·쓰러진(down·getup·dead)·구르는 중·점프킥 중인 주인공은 맞지 않는다.
 * 맞으면 hp 를 줄이고, 둘 다 stop 틱 멈추고, launch 거나 hp 가 0 이면 down (아니면 armor 가 없을 때 hurt) 으로 knock 만큼 밀려난다. 맞은 자리에 pow 를 띄우고 hitEvent(a=pow) (쓰러뜨리면 smashEvent 도).
 * 주인공이 치면 score += hitScore, combo 를 이어 간다 (comboTicks 안에 다음 타). 쏘는 공격(shot)은 그 틱에 탄을 만든다 (shotEvent).
 * 탄(pellet)은 주인공과 위아래 depth 안에서 겹치면 친다
 */
const combat = system(
  {
    moves: dict(attack),
    pow: ref("prefab"),
    hitScore: num(),
    comboTicks: num(),
    pelletDepth: num(),
    hitEvent: emits(),
    smashEvent: emits(),
    shotEvent: emits(),
    heroHitEvent: emits(),
  },
  "타격 판정: moves 의 hitAt 틱마다 앞 상자 안 상대를 친다 (hp·타격 정지 stop·밀림 knock·launch 면 down) / pow 와 hitEvent·smashEvent / 주인공 타격이면 점수·콤보 / shot 이면 탄을 쏜다 / 탄은 주인공과 겹치면 친다",
  (ctx, p) => {
    const g = vars(ctx.game);
    const fighters = ctx.rows(C.fighter);
    const isHero = (r: Row) => !!fieldCol(r.t, F.hero.buffer);
    const safe = (r: Row) => {
      const s = state(r);
      return nf(r, F.fighter.inv) > 0 || s === "down" || s === "getup" || s === "dead" || (isHero(r) && (s === "roll" || s === "kick"));
    };
    const strike = (att: Row | undefined, vic: Row, mv: Attack, dir: number, key: number) => {
      const cv = core(vic.t), j = vic.row, vid = vic.t.ids[j];
      setNf(vic, F.fighter.last, key);
      const hp = nf(vic, F.fighter.hp) - mv.damage;
      setNf(vic, F.fighter.hp, hp);
      setNf(vic, F.fighter.stop, mv.stop);
      if (att) setNf(att, F.fighter.stop, mv.stop);
      cv.facing[j] = -dir;
      const pow = ctx.spawn(p.pow, { pos: { x: cv.x[j] - dir * 6, y: cv.y[j] - mv.height } });
      ctx.emit(p.hitEvent, pow, vid);
      if (mv.launch || hp <= 0) {
        setNf(vic, F.fighter.kvx, dir * mv.knock);
        restart(ctx, vic, "down");
        ctx.emit(p.smashEvent, vid);
      } else if (!nf(vic, F.fighter.armor)) {
        setNf(vic, F.fighter.kvx, dir * mv.knock);
        restart(ctx, vic, "hurt");
      }
      if (isHero(vic)) ctx.emit(p.heroHitEvent, vid);
      else if (att && isHero(att)) {
        g[V.score] += p.hitScore;
        g[V.combo] = g[V.comboTicks] > 0 ? g[V.combo] + 1 : 1;
        g[V.comboTicks] = p.comboTicks;
      }
    };
    for (const a of fighters) {
      const s = state(a), tk = nf(a, F.fsm.ticks);
      if (nf(a, F.fighter.stop) > 0) continue;
      const mv = p.moves[`${kindOf(a)}_${s}`] as Attack | undefined;
      const k = mv ? mv.hitAt.indexOf(tk) : -1;
      if (!mv || k < 0) continue;
      const ca = core(a.t), face = ca.facing[a.row] || 1;
      if (mv.shot) {
        const e = ctx.spawn(mv.shot, { pos: { x: ca.x[a.row] + face * mv.reach[1], y: ca.y[a.row] }, vel: { x: face * (mv.speed ?? 0), y: 0 }, facing: face });
        ctx.setField(e, F.pellet.dmg, mv.damage);
        ctx.emit(p.shotEvent, a.t.ids[a.row]);
        continue;
      }
      const key = a.t.ids[a.row] * 1e7 + nf(a, F.fighter.swing) * 4 + (mv.once ? 0 : k);
      const heroSide = isHero(a);
      for (const v of fighters) {
        if (v === a || isHero(v) === heroSide || safe(v) || nf(v, F.fighter.last) === key) continue;
        const cv = core(v.t);
        const dx = (cv.x[v.row] - ca.x[a.row]) * face, dy = Math.abs(cv.y[v.row] - ca.y[a.row]);
        const halfW = cv.w[v.row] / 2;
        if (dy > mv.depth || dx + halfW < mv.reach[0] || dx - halfW > mv.reach[1]) continue;
        strike(a, v, mv, Math.sign(cv.x[v.row] - ca.x[a.row]) || face, key);
      }
    }
    // 탄
    for (const t of ctx.tables(C.pellet)) {
      const c = core(t), dmg = numCol(t, F.pellet.dmg);
      for (let i = 0; i < t.ids.length; i++) {
        if (!ctx.alive(t.ids[i])) continue;
        for (const v of fighters) {
          if (!isHero(v) || safe(v)) continue;
          const cv = core(v.t);
          if (Math.abs(cv.y[v.row] - c.y[i]) > p.pelletDepth || Math.abs(cv.x[v.row] - c.x[i]) > (cv.w[v.row] + c.w[i]) / 2) continue;
          const dir = Math.sign(c.vx[i]) || 1;
          strike(undefined, v, { ticks: 0, hitAt: [], reach: [0, 0], depth: 0, damage: dmg?.[i] ?? 0, knock: 140, stop: 4, height: 52 }, dir, -t.ids[i]);
          ctx.destroy(t.ids[i]);
          break;
        }
      }
    }
    if (g[V.comboTicks] > 0) g[V.comboTicks] -= 1;
    else g[V.combo] = 0;
    g[V.comboText] = g[V.combo] >= 2 ? `${g[V.combo]} HITS` : "";
  },
);

/**
 * 무대: zones[씬 이름] 이 그 스테이지의 구역들 (x = 잠글 화면의 가운데, waves = 웨이브마다 공백으로 나눈 프리팹 이름).
 * 카메라 목표(camrig)는 주인공을 따라 오른쪽으로만 가고, 다음 구역(vars.zone 번째)의 가운데에 닿으면 화면을 잠근다 (locked, lockEvent).
 * 잠긴 동안 웨이브를 차례로 화면 양 끝 밖에서 부르고 (남은 적이 nextAt 이하일 때 다음 웨이브, waveEvent), 다 쓰러뜨리면 풀고 go 글을 깜빡인다 (clearEvent).
 * 주인공·적의 발은 바닥 띠 band 안, 주인공은 화면 안 margin 에 가둔다. 마지막 구역 뒤 월드 오른쪽 끝에 닿으면 vars.next 씬으로 (next 가 비었으면 주인공 win, winTicks 뒤 winScene). banner 글은 bannerTicks 뒤 지운다
 */
const stage = system(
  {
    zones: dict(arr(obj({ x: num(), waves: arr(str()) }))),
    band: pair(num()),
    margin: num(),
    nextAt: num(),
    goText: str(),
    bannerTicks: num(),
    winTicks: num(),
    winScene: ref("scene"),
    lockEvent: emits(),
    clearEvent: emits(),
    waveEvent: emits(),
  },
  "무대: 카메라는 오른쪽으로만, 구역(zones[씬]) 가운데에서 잠그고 웨이브를 부르고 다 쓰러뜨리면 풀어 go / 발은 band 안, 주인공은 화면 안 / 끝에 닿으면 next 씬 (마지막이면 win 뒤 winScene)",
  (ctx, p) => {
    const g = vars(ctx.game);
    const heroRow = ctx.rows(C.hero)[0];
    const rig = ctx.rows(C.camrig)[0];
    if (ctx.game.sceneTick === p.bannerTicks) g[V.banner] = "";
    const zones = p.zones[ctx.game.scene] ?? [];
    const zone = zones[g[V.zone]];
    const foes = ctx.rows(C.foe).filter((r) => state(r) !== "dead");
    const width = ctx.def.world.width;
    // 발을 바닥 띠 안에
    for (const r of ctx.rows(C.fighter)) {
      const c = core(r.t), half = c.h[r.row] / 2;
      c.y[r.row] = Math.max(p.band[0] - half, Math.min(p.band[1] - half, c.y[r.row]));
    }
    if (!heroRow || !rig) return;
    const hc = core(heroRow.t), rc = core(rig.t), h = heroRow.row, hid = heroRow.t.ids[h];
    // 카메라 목표
    if (g[V.locked] && zone) rc.x[rig.row] = zone.x;
    else {
      rc.x[rig.row] = Math.min(zone ? zone.x : width - 480, Math.max(rc.x[rig.row], hc.x[h]));
      if (zone && hc.x[h] >= zone.x) {
        g[V.locked] = true;
        g[V.go] = "";
        g[V.wave] = 0;
        ctx.emit(p.lockEvent, hid);
      }
    }
    // 주인공을 화면 안에 (잠겼으면 구역 안)
    const left = g[V.locked] && zone ? zone.x - 480 : Math.max(ctx.game.camera.x, rc.x[rig.row] - 520);
    hc.x[h] = Math.max(left + p.margin, Math.min(Math.min(left + 960, width) - p.margin, hc.x[h]));
    // 웨이브
    if (g[V.locked] && zone) {
      if (g[V.wave] < zone.waves.length && foes.length <= p.nextAt) {
        zone.waves[g[V.wave]]
          .split(" ")
          .filter(Boolean)
          .forEach((name, k) => {
            const fromLeft = (k + g[V.wave]) % 2 === 1;
            const y = p.band[0] + 20 + ctx.rng.int(0, p.band[1] - p.band[0] - 40);
            const e = ctx.spawn(name, { pos: { x: fromLeft ? zone.x - 540 - k * 40 : zone.x + 540 + k * 40, y }, facing: fromLeft ? 1 : -1 });
            ctx.setField(e, F.foe.cool, 30 + k * 25);
          });
        g[V.wave] += 1;
        ctx.emit(p.waveEvent, hid);
      } else if (g[V.wave] >= zone.waves.length && foes.length === 0) {
        g[V.locked] = false;
        g[V.zone] += 1;
        g[V.go] = p.goText;
        ctx.emit(p.clearEvent, hid);
      }
    }
    // 끝
    if (!zone && !g[V.locked]) {
      if (g[V.next] === "") {
        if (state(heroRow) !== "win" && foes.length === 0) {
          g[V.go] = "";
          hc.vx[h] = 0;
          hc.vy[h] = 0;
          ctx.setFsm(hid, "win");
        }
        if (state(heroRow) === "win" && nf(heroRow, F.fsm.ticks) >= p.winTicks) ctx.goto(p.winScene);
      } else if (hc.x[h] >= width - p.margin - 80) ctx.goto(String(g[V.next]));
    }
    g[V.goBlink] = g[V.go] !== "" && Math.floor(ctx.game.sceneTick / 20) % 2 === 0 ? g[V.go] : "";
  },
);

/**
 * 규칙: hp·maxHp 변수에 주인공 체력을 적는다. 쓰러진 적(koEvent)마다 score += 종류별 koScore. 주인공 hp 가 0 이 되어 down 이 끝나면
 * lives 가 남았으면 lives-1·hp 를 채우고 일어나며 (reviveEvent, 주변 적을 쓰러뜨린다), 아니면 loseScene 으로. best = max(best, score)
 */
const rules = system(
  { koScore: dict(num()), downTicks: num(), loseScene: ref("scene"), ko: ref("event"), reviveEvent: emits(), blast: num() },
  "규칙: 주인공 체력 변수 / 적을 쓰러뜨리면 종류별 점수 / 주인공이 쓰러지면 목숨을 써서 일어나며 주변 적을 쓰러뜨리거나, 목숨이 없으면 loseScene / best",
  (ctx, p) => {
    const g = vars(ctx.game);
    for (const { a } of ctx.events(p.ko)) {
      const l = ctx.locate(a);
      if (l) g[V.score] += p.koScore[kindOf(l)] ?? 0;
    }
    const heroRow = ctx.rows(C.hero)[0];
    if (heroRow) {
      const hp = nf(heroRow, F.fighter.hp);
      g[V.hp] = Math.max(0, hp);
      g[V.maxHp] = nf(heroRow, F.fighter.maxHp);
      if (hp <= 0 && state(heroRow) === "down" && nf(heroRow, F.fsm.ticks) >= p.downTicks) {
        if (g[V.lives] > 1) {
          g[V.lives] -= 1;
          setNf(heroRow, F.fighter.hp, nf(heroRow, F.fighter.maxHp));
          ctx.setFsm(heroRow.t.ids[heroRow.row], "getup");
          ctx.emit(p.reviveEvent, heroRow.t.ids[heroRow.row]);
          const hx = core(heroRow.t).x[heroRow.row];
          for (const r of ctx.rows(C.foe)) {
            const s = state(r);
            if (s === "dead" || s === "down" || Math.abs(core(r.t).x[r.row] - hx) > p.blast) continue;
            setNf(r, F.fighter.kvx, Math.sign(core(r.t).x[r.row] - hx) * 300 || 300);
            restart(ctx, r, "down");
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

export const systems: SystemRegistry = { hero, foes, bossBrain, combat, stage, rules };
