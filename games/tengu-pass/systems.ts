// Tengu Pass 전용 시스템: 닌자 조작(베기·모아 베기·구르기·수리검·말 걸기), 적 움직임, 텐구 보스, 피해·드롭, 줍기, 상자, 출구·잠긴 문, 대화 분기, 설정. 수치·이름은 game.json 의 with.
import { core, fieldCol, numCol, type SystemTable } from "../../engine/sim/ecs.ts";
import { angleOf, cosSin } from "../../engine/sim/math.ts";
import { arr, bool, dict, emits, num, obj, opt, ref, system } from "../../engine/sim/params.ts";
import { solidAt } from "../../engine/sim/tilemap.ts";
import type { Ctx, SystemRegistry } from "../../engine/sim/types.ts";
import { numVar } from "../../engine/sim/vars.ts";
import { C, F, V, vars } from "./components.gen.ts";

/** 방향 번호 → 글자·단위 벡터 (아래 위 왼쪽 오른쪽: 팩 시트의 열 순서) */
const DIR = ["d", "u", "l", "r"] as const;
const DX = [0, 0, -1, 1], DY = [1, -1, 0, 0];
/** 베기 그림 각도 (그림은 오른쪽을 본다) */
const SLASH_ANGLE = [90, 270, 180, 0];

const dirOf = (vx: number, vy: number, keep: number) => (vx === 0 && vy === 0 ? keep : Math.abs(vx) > Math.abs(vy) ? (vx < 0 ? 2 : 3) : vy < 0 ? 1 : 0);
const len = (x: number, y: number) => Math.sqrt(x * x + y * y);

/** 첫 플레이어의 위치·행 */
function hero(ctx: Ctx) {
  const r = ctx.rows(C.player)[0];
  if (!r) return undefined;
  const c = core(r.t);
  return { id: r.t.ids[r.row], t: r.t, row: r.row, x: c.x[r.row], y: c.y[r.row] };
}

/** (x, y) 에서 reach 안에 있는 tag 엔티티 중 가장 가까운 것 */
function near(ctx: Ctx, tag: string, x: number, y: number, reach: number) {
  let best: { t: SystemTable; row: number } | undefined, bd = reach;
  for (const r of ctx.rows(tag)) {
    const d = len(core(r.t).x[r.row] - x, core(r.t).y[r.row] - y);
    if (d <= bd) (bd = d), (best = r);
  }
  return best;
}

/** 씬에 들어올 때: 출구가 정한 자리에 플레이어를 놓고, 이미 연 상자·문을 맞춘다 */
const arrive = system({}, "씬 첫 틱: spawnX 가 0 보다 크면 플레이어를 (spawnX, spawnY) 로 옮기고 둘을 0 으로. boss 가 있으면 bossHp 를 bossMax 로", (ctx) => {
  if (ctx.game.sceneTick !== 0) return;
  const v = vars(ctx.game);
  const h = hero(ctx);
  if (h && v[V.spawnX] > 0) (core(h.t).x[h.row] = v[V.spawnX]), (core(h.t).y[h.row] = v[V.spawnY]), (v[V.spawnX] = 0), (v[V.spawnY] = 0);
  if (ctx.rows(C.boss).length) v[V.bossHp] = v[V.bossMax];
});

/** 닌자 조작 */
const heroSystem = system(
  {
    attackTicks: num(),
    attackSlow: num(),
    slash: ref("prefab"),
    reach: num(),
    sideDrop: num(),
    chargeTicks: num(),
    spin: ref("prefab"),
    rollTicks: num(),
    rollSpeed: num(),
    rollCool: num(),
    star: ref("prefab"),
    starSpeed: num(),
    starLift: num(),
    npc: ref("component"),
    talk: ref("scene"),
    talkReach: num(),
    pickReach: num(),
    swing: emits(),
    charged: emits(),
    whirl: emits(),
    roll: emits(),
    toss: emits(),
    pry: emits(),
    rattle: emits(),
  },
  "player(hero) 마다: 넉백 중(hero.kt)이면 hero.kx·ky 로 밀린다. roll 을 새로 누르면 rollTicks 동안 움직이는(서 있으면 보는) 쪽으로 rollSpeed 로 구르고(그동안 guard 가 피해를 거른다) 끝나고 rollCool 틱 뒤 다시(roll). 아니면 inputMove 가 정한 속도로 걸으며 걷는 쪽을 hero.dir(아래·위·왼쪽·오른쪽)로. " +
    "attack 을 새로 누르면 바라보는 쪽 talkReach 앞 pickReach 안에 npc 가 있으면 talk 에 npc.who 를 적고 talk 씬을 올리고, gate 면 rattle(a=플레이어, b=문), 열지 않은 chest 면 pry(a=플레이어, b=상자), " +
    "아니면 attackTicks 동안 베며(속도 ×attackSlow) reach 앞(옆으로 벨 땐 sideDrop 아래)에 slash 를 만든다(swing). 벤 뒤 attack 을 chargeTicks 틱 누르고 있으면 기운이 모이고(charged) 떼면 제자리에 spin 을 만든다(whirl). " +
    "throw 를 새로 누르면 stars 를 하나 써서 star 를 starLift 위에서 starSpeed 로 던진다(toss). hero.pose 를 roll_/atk_(기운이 모였을 때도)/walk_/idle_ + 방향 글자로",
  (ctx, p) => {
    const v = vars(ctx.game);
    for (const t of ctx.tables(C.player, C.hero)) {
      const c = core(t);
      const dir = numCol(t, F.hero.dir), atk = numCol(t, F.hero.atk), kt = numCol(t, F.hero.kt), kx = numCol(t, F.hero.kx), ky = numCol(t, F.hero.ky);
      const roll = numCol(t, F.hero.roll), rx = numCol(t, F.hero.rx), ry = numCol(t, F.hero.ry), cool = numCol(t, F.hero.cool), charge = numCol(t, F.hero.charge);
      const pose = fieldCol(t, F.hero.pose);
      if (!dir || !atk || !kt || !kx || !ky || !roll || !rx || !ry || !cool || !charge || !pose) continue;
      for (let r = 0; r < t.ids.length; r++) {
        const id = t.ids[r];
        const moving = c.vx[r] !== 0 || c.vy[r] !== 0;
        if (atk[r] === 0 && roll[r] === 0) dir[r] = dirOf(c.vx[r], c.vy[r], dir[r]);
        const d = dir[r];
        const free = atk[r] === 0 && kt[r] === 0 && roll[r] === 0;
        if (cool[r] > 0) cool[r] -= 1;
        if (ctx.pressed.has("roll") && free && cool[r] === 0) {
          const m = len(c.vx[r], c.vy[r]);
          (rx[r] = moving ? c.vx[r] / m : DX[d]), (ry[r] = moving ? c.vy[r] / m : DY[d]);
          (roll[r] = p.rollTicks), (cool[r] = p.rollTicks + p.rollCool), (charge[r] = 0);
          ctx.emit(p.roll, id);
        } else if (ctx.pressed.has("attack") && free) {
          const fx = c.x[r] + DX[d] * p.talkReach, fy = c.y[r] + DY[d] * p.talkReach;
          const npc = near(ctx, p.npc, fx, fy, p.pickReach);
          const gate = near(ctx, C.gate, fx, fy, p.pickReach);
          const chest = near(ctx, C.chest, fx, fy, p.pickReach);
          if (npc) {
            v[V.talk] = String(fieldCol(npc.t, F.npc.who)?.[npc.row] ?? "");
            ctx.push(p.talk);
          } else if (gate) ctx.emit(p.rattle, id, gate.t.ids[gate.row]);
          else if (chest && fieldCol(chest.t, F.chest.opened)?.[chest.row] !== true) ctx.emit(p.pry, id, chest.t.ids[chest.row]);
          else {
            (atk[r] = p.attackTicks), (charge[r] = 1);
            const s = ctx.spawn(p.slash, { pos: { x: c.x[r] + DX[d] * p.reach, y: c.y[r] + DY[d] * p.reach + (d < 2 ? 0 : p.sideDrop) } });
            ctx.setField(s, F.look.angle, SLASH_ANGLE[d]);
            ctx.emit(p.swing, id);
          }
        } else if (ctx.pressed.has("throw") && free && v[V.stars] > 0) {
          v[V.stars] -= 1;
          ctx.spawn(p.star, { pos: { x: c.x[r], y: c.y[r] - p.starLift }, vel: { x: DX[d] * p.starSpeed, y: DY[d] * p.starSpeed } });
          ctx.emit(p.toss, id);
        }
        // 모아 베기: 벤 뒤 누르고 있으면 기운이 모이고, 떼면 빙글 돈다
        if (charge[r] > 0 && ctx.input.has("attack") && kt[r] === 0) {
          charge[r] += 1;
          if (charge[r] === p.chargeTicks) ctx.emit(p.charged, id);
        } else if (charge[r] > 0) {
          if (charge[r] >= p.chargeTicks && kt[r] === 0) {
            atk[r] = p.attackTicks;
            ctx.spawn(p.spin, { pos: { x: c.x[r], y: c.y[r] } });
            ctx.emit(p.whirl, id);
          }
          charge[r] = 0;
        }
        if (kt[r] > 0) (kt[r] -= 1), (c.vx[r] = kx[r]), (c.vy[r] = ky[r]), (roll[r] = 0);
        else if (roll[r] > 0) (roll[r] -= 1), (c.vx[r] = rx[r] * p.rollSpeed), (c.vy[r] = ry[r] * p.rollSpeed);
        else if (atk[r] > 0) (c.vx[r] *= p.attackSlow), (c.vy[r] *= p.attackSlow);
        const charged = charge[r] >= p.chargeTicks;
        pose[r] = `${roll[r] > 0 ? "roll" : atk[r] > 0 || charged ? "atk" : moving ? "walk" : "idle"}_${DIR[d]}`;
        if (atk[r] > 0) atk[r] -= 1;
      }
    }
  },
);

/** 상자: 씬에 들어올 때 이미 연 상자를 열린 그림으로, pry 로 열면 든 것을 준다 */
const chests = system(
  { pry: ref("event"), chests: dict(obj({ opened: ref("var"), gives: ref("numberVar"), fill: opt(bool(), false) })), opened: emits(), grow: emits() },
  "chest 의 chest.id 로 chests 에서 찾는다. 씬 첫 틱: opened 변수가 참인 상자는 chest.opened 를 참, 그림을 <그림>_open 으로. pry(b=상자): 아직 안 열었으면 열고 opened 변수를 참, gives 변수 +1(opened). fill 이면 hp 를 maxHp 로 채운다(grow: 하트 그릇)",
  (ctx, p) => {
    const v = vars(ctx.game), g = ctx.game.vars;
    const open = (t: SystemTable, row: number) => {
      const col = fieldCol(t, F.chest.opened);
      if (col) col[row] = true;
      core(t).sprite[row] = `${core(t).sprite[row]}_open`;
    };
    const entry = (t: SystemTable, row: number) => p.chests[String(fieldCol(t, F.chest.id)?.[row])];
    if (ctx.game.sceneTick === 0) for (const { t, row } of ctx.rows(C.chest)) if (g[entry(t, row)?.opened ?? ""] === true) open(t, row);
    for (const { b } of ctx.events(p.pry)) {
      const l = ctx.locate(b);
      if (!l || fieldCol(l.t, F.chest.opened)?.[l.row] === true) continue;
      const e = entry(l.t, l.row);
      if (!e) continue;
      open(l.t, l.row);
      (g[e.opened] = true), (g[e.gives] = numVar(g, e.gives) + 1);
      ctx.emit(p.opened, b);
      if (e.fill) (v[V.hp] = v[V.maxHp]), ctx.emit(p.grow, b);
    }
  },
);

/** 적 움직임 (보스 빼고) */
const foes = system(
  { player: ref("component"), hopEvery: num(), hopTicks: num(), wanderEvery: num(), wanderPace: num(), archerWanderEvery: num(), keep: arr(num()), sway: num(), swayStep: num(), still: num() },
  "foe 마다 무적(foe.inv)을 줄이고, 넉백 중(foe.kt)이면 foe.kx·ky 로 밀린다. 아니면 종류대로: slime 은 hopEvery 틱마다 hopTicks 틱 동안 뛰고(sight 안이면 플레이어 쪽, 아니면 아무 쪽), " +
    "snake·bat·ghost 는 sight 안이면 플레이어를 쫓고(bat 은 swayStep 도/틱 박자로 sway px/s 만큼 옆으로 흔들리며) 아니면 wanderEvery 틱마다 방향을 바꿔 speed×wanderPace 로 돌아다니고, archer 는 플레이어와 keep [가까이, 멀리] px 거리를 지킨다(안 보이면 archerWanderEvery 로 돌아다님, 쏘기는 shoot). body.pose 를 움직이는(속도 합이 still px/s 이하면 서 있는 것으로 보고 플레이어) 쪽 방향 글자로",
  (ctx, p) => {
    const h = ctx.rows(p.player)[0];
    const px = h ? core(h.t).x[h.row] : 0, py = h ? core(h.t).y[h.row] : 0;
    for (const t of ctx.tables(C.foe, C.body)) {
      if (t.components.includes(C.boss)) continue;
      const c = core(t), kind = t.components;
      const hp = numCol(t, F.foe.hp), speed = numCol(t, F.foe.speed), sight = numCol(t, F.foe.sight), tt = numCol(t, F.foe.t), inv = numCol(t, F.foe.inv);
      const kt = numCol(t, F.foe.kt), kx = numCol(t, F.foe.kx), ky = numCol(t, F.foe.ky), wx = numCol(t, F.foe.wx), wy = numCol(t, F.foe.wy);
      const pose = fieldCol(t, F.body.pose);
      if (!hp || !speed || !sight || !tt || !inv || !kt || !kx || !ky || !wx || !wy || !pose) continue;
      for (let r = 0; r < t.ids.length; r++) {
        if (inv[r] > 0) inv[r] -= 1;
        tt[r] += 1;
        if (kt[r] > 0) {
          (kt[r] -= 1), (c.vx[r] = kx[r]), (c.vy[r] = ky[r]);
          continue;
        }
        const dx = px - c.x[r], dy = py - c.y[r], d = len(dx, dy);
        const sees = h !== undefined && d < sight[r] && d > 0;
        const toward = (s: number) => ((c.vx[r] = (dx / d) * s), (c.vy[r] = (dy / d) * s));
        const wander = (every: number, s: number) => {
          if (tt[r] % every === 1) {
            const [cx, cy] = cosSin(ctx.rng.int(0, 7) * 45);
            (wx[r] = cx), (wy[r] = cy);
          }
          (c.vx[r] = wx[r] * s), (c.vy[r] = wy[r] * s);
        };
        if (kind.includes(C.slime)) {
          const phase = tt[r] % p.hopEvery;
          if (phase === 1 && !sees) wander(p.hopEvery, 0);
          if (phase < p.hopTicks) sees ? toward(speed[r]) : ((c.vx[r] = wx[r] * speed[r]), (c.vy[r] = wy[r] * speed[r]));
          else (c.vx[r] = 0), (c.vy[r] = 0);
        } else if (kind.includes(C.archer)) {
          if (!sees) wander(p.archerWanderEvery, speed[r] * p.wanderPace);
          else if (d < p.keep[0]) toward(-speed[r]);
          else if (d > p.keep[1]) toward(speed[r]);
          else (c.vx[r] = 0), (c.vy[r] = 0);
        } else if (sees) {
          toward(speed[r]);
          if (kind.includes(C.bat)) {
            const [, s] = cosSin((tt[r] * p.swayStep) % 360);
            (c.vx[r] += (-dy / d) * s * p.sway), (c.vy[r] += (dx / d) * s * p.sway);
          }
        } else wander(p.wanderEvery, speed[r] * p.wanderPace);
        const moving = Math.abs(c.vx[r]) + Math.abs(c.vy[r]) > p.still;
        pose[r] = DIR[moving ? dirOf(c.vx[r], c.vy[r], 0) : dirOf(dx, dy, 0)];
      }
    }
  },
);

/** 텐구 보스: 걷기 → 돌진 → (2단계부터) 깃털 부채 → (3단계) 깃털 고리 + 유령 부르기 */
const tengu = system(
  {
    player: ref("component"),
    feather: ref("prefab"),
    featherLift: num(),
    ghost: ref("prefab"),
    ghostDrop: num(),
    phase2: num(),
    phase3: num(),
    walkSpeed: arr(num()),
    walkTicks: arr(num()),
    aimTicks: num(),
    rushTicks: num(),
    dashTicks: num(),
    dashSpeed: arr(num()),
    fan: obj({ at: arr(num()), count: num(), spread: num(), speed: num(), ticks: num() }),
    storm: obj({ at: arr(num()), count: num(), turn: arr(num()), speed: arr(num()), ghostAt: num(), ticks: num() }),
    deadTicks: num(),
    talk: ref("scene"),
    won: ref("scene"),
  },
  "boss 가 밀리는 중(foe.kt)이면 foe.kx·ky 로 밀리기만 한다. boss 가 있는 씬 둘째 틱에 bossMet 이 거짓이면 참으로 하고 talk=tengu 로 talk 씬을 올린다. 단계는 1, bossHp 가 phase2 이하면 2, phase3 이하면 3 (배열 수치는 단계별). boss 의 fsm 상태: " +
    "walk(walkSpeed 로 플레이어 쪽으로 walkTicks 틱) → dash(aimTicks 틱 멈춰 노리고(boss.dx·dy) rushTicks 틱 dashSpeed 로 돌진, dashTicks 에 끝) → 2단계면 fan(fan.at 틱마다 깃털 count 갈래 spread 도 부채, ticks 에 끝) → 3단계면 storm(storm.at 틱마다 깃털 count 개 고리를 turn 도 돌려 speed 로, ghostAt 에 ghostDrop 아래 유령 하나, ticks 에 끝) → walk. 깃털은 featherLift 위에서 나온다. " +
    "bossHp 가 0 이하면 dead: 멈추고 남은 탄(shot)과 다른 foe 를 지우고 deadTicks 틱 뒤 quest=done 으로 won 씬으로",
  (ctx, p) => {
    const v = vars(ctx.game);
    const rows = ctx.rows(C.boss);
    if (!rows.length) return;
    if (ctx.game.sceneTick === 1 && !v[V.bossMet]) {
      v[V.bossMet] = true;
      v[V.talk] = "tengu";
      ctx.push(p.talk);
      return;
    }
    const h = ctx.rows(p.player)[0];
    const px = h ? core(h.t).x[h.row] : 0, py = h ? core(h.t).y[h.row] : 0;
    for (const { t, row } of rows) {
      const c = core(t), id = t.ids[row];
      const st = String(fieldCol(t, F.fsm.state)?.[row]), ft = numCol(t, F.fsm.ticks)?.[row] ?? 0;
      const bx = numCol(t, F.boss.dx), by = numCol(t, F.boss.dy), inv = numCol(t, F.foe.inv), kt = numCol(t, F.foe.kt);
      if (inv && inv[row] > 0) inv[row] -= 1;
      const stage = v[V.bossHp] > p.phase2 ? 0 : v[V.bossHp] > p.phase3 ? 1 : 2;
      const dx = px - c.x[row], dy = py - c.y[row], d = len(dx, dy) || 1;
      const feather = (a: number, speed: number) => {
        const [cx, cy] = cosSin(((a % 360) + 360) % 360);
        ctx.spawn(p.feather, { pos: { x: c.x[row], y: c.y[row] - p.featherLift }, vel: { x: cx * speed, y: cy * speed } });
      };
      (c.vx[row] = 0), (c.vy[row] = 0);
      // 베이면 잠깐 뒤로 밀린다 (combat 이 foe.kx·ky·kt 를 정한다)
      if (kt && kt[row] > 0 && v[V.bossHp] > 0) {
        kt[row] -= 1;
        (c.vx[row] = numCol(t, F.foe.kx)?.[row] ?? 0), (c.vy[row] = numCol(t, F.foe.ky)?.[row] ?? 0);
        continue;
      }
      if (v[V.bossHp] <= 0) {
        if (st !== "dead") {
          ctx.setFsm(id, "dead");
          for (const s of ctx.rows(C.shot)) ctx.destroy(s.t.ids[s.row]);
          for (const f of ctx.rows(C.foe)) if (!f.t.components.includes(C.boss)) ctx.destroy(f.t.ids[f.row]);
        } else if (ft === p.deadTicks) (v[V.quest] = "done"), ctx.goto(p.won);
        continue;
      }
      if (st === "idle") ctx.setFsm(id, "walk");
      else if (st === "walk") {
        const sp = p.walkSpeed[stage];
        (c.vx[row] = (dx / d) * sp), (c.vy[row] = (dy / d) * sp);
        if (ft >= p.walkTicks[stage]) ctx.setFsm(id, "dash");
      } else if (st === "dash") {
        if (ft === 0 && bx && by) (bx[row] = dx / d), (by[row] = dy / d);
        if (ft >= p.aimTicks && ft < p.aimTicks + p.rushTicks && bx && by) (c.vx[row] = bx[row] * p.dashSpeed[stage]), (c.vy[row] = by[row] * p.dashSpeed[stage]);
        if (ft >= p.dashTicks) ctx.setFsm(id, stage === 2 ? "storm" : stage === 1 ? "fan" : "walk");
      } else if (st === "fan") {
        const { at, count, spread, speed, ticks } = p.fan;
        if (at.includes(ft)) for (let i = 0; i < count; i++) feather(angleOf(dx, dy) - spread / 2 + (spread / (count - 1)) * i, speed);
        if (ft >= ticks) ctx.setFsm(id, "walk");
      } else if (st === "storm") {
        const { at, count, turn, speed, ghostAt, ticks } = p.storm;
        const k = at.indexOf(ft);
        if (k >= 0) for (let i = 0; i < count; i++) feather(angleOf(dx, dy) + turn[k] + (360 / count) * i, speed[k]);
        if (ft === ghostAt) ctx.spawn(p.ghost, { pos: { x: c.x[row], y: c.y[row] + p.ghostDrop } });
        if (ft >= ticks) ctx.setFsm(id, "walk");
      }
    }
  },
);

/** 피해 거르기: 구르는 중이거나 보스가 이미 쓰러졌으면 닿아도 맞지 않는다 (hurt 앞에 둔다) */
const guard = system(
  { touch: ref("event"), ouch: emits() },
  "touch(a=플레이어, b=적·탄)마다, a 가 구르는 중(hero.roll > 0)이 아니고 쓰러진 보스(boss 가 있는데 bossHp 0 이하)가 없으면 ouch(a, b) 를 다시 낸다. overlap 과 hurt 사이에 둔다",
  (ctx, p) => {
    const down = ctx.rows(C.boss).length > 0 && vars(ctx.game)[V.bossHp] <= 0;
    for (const { a, b } of ctx.events(p.touch)) if (!down && !(Number(ctx.get(a)?.components.hero?.roll ?? 0) > 0)) ctx.emit(p.ouch, a, b);
  },
);

/** 피해·넉백·드롭·쓰러짐 */
const combat = system(
  {
    cut: ref("event"),
    pierce: ref("event"),
    crack: ref("event"),
    hurt: ref("event"),
    smash: emits(),
    stagger: emits(),
    poof: ref("prefab"),
    coin: ref("prefab"),
    heart: ref("prefab"),
    knock: num(),
    knockTicks: num(),
    bossHeartEvery: num(),
    bossKnock: num(),
    heartShare: num(),
    potCoin: num(),
    potHeart: num(),
    invTicks: num(),
    kill: emits(),
    hit: emits(),
    over: ref("scene"),
    drink: emits(),
  },
  "cut·pierce(a=칼·수리검, b=foe): 무적이 아니면 blade.dmg·star.dmg 만큼 foe.hp 를 깎고(수리검은 사라짐) invTicks 동안 무적·깜빡임, 플레이어 반대쪽으로 knock px/s(보스는 ×bossKnock)로 knockTicks 동안 밀고(보스는 bossHp 도 맞추고, 깎인 hp 가 bossHeartEvery 의 배수를 넘을 때마다 heart 를 떨군다) hit. " +
    "hp 가 0 이하인 (보스 아닌) foe 는 poof 를 남기고 사라지며 foe.drop% 로 coin(heartShare 개 중 하나는 heart)을 떨군다(kill). crack(b=항아리): 부수고 potCoin% coin·potHeart% heart. " +
    "hurt(a=플레이어, b=맞힌 것): hp 를 맞힌 것의 foe.dmg·shot.dmg 만큼 깎고 b 반대쪽으로 밀고, 맞힌 것이 shot 이면 지운다. hp 가 0 이하면 potions 를 하나 써서 maxHp 로(drink), 없으면 over 씬으로. star·shot 이 solid 타일에 닿으면 사라진다",
  (ctx, p) => {
    const v = vars(ctx.game);
    const h = hero(ctx);
    const drop = (at: number, coinPct: number, heartPct: number) => {
      const roll = ctx.rng.int(0, 99);
      if (roll < heartPct) ctx.spawn(p.heart, { at });
      else if (roll < heartPct + coinPct) ctx.spawn(p.coin, { at });
    };
    for (const ev of ctx.events(p.cut, p.pierce)) {
      const l = ctx.locate(ev.b);
      if (!l || !ctx.alive(ev.a)) continue;
      const inv = numCol(l.t, F.foe.inv), hp = numCol(l.t, F.foe.hp);
      if (!inv || !hp || inv[l.row] > 0 || hp[l.row] <= 0) continue;
      const src = ctx.get(ev.a);
      const dmg = ev.type === p.pierce ? Number(src?.components.star?.dmg ?? 1) : Number(src?.components.blade?.dmg ?? 1);
      if (ev.type === p.pierce) ctx.destroy(ev.a);
      hp[l.row] -= dmg;
      inv[l.row] = p.invTicks;
      ctx.setField(ev.b, F.blink.ticks, p.invTicks);
      ctx.emit(p.hit, ev.b);
      const c = core(l.t);
      const boss = l.t.components.includes(C.boss), push = boss ? p.bossKnock : 1;
      const ox = h ? c.x[l.row] - h.x : 0, oy = h ? c.y[l.row] - h.y : 1, d = len(ox, oy) || 1;
      ctx.setField(ev.b, F.foe.kx, (ox / d) * p.knock * push);
      ctx.setField(ev.b, F.foe.ky, (oy / d) * p.knock * push);
      ctx.setField(ev.b, F.foe.kt, p.knockTicks);
      if (boss) {
        v[V.bossHp] = Math.max(0, hp[l.row]);
        ctx.emit(p.stagger, ev.b);
        if (hp[l.row] > 0) for (let n = Math.floor((hp[l.row] + dmg) / p.bossHeartEvery) - Math.floor(hp[l.row] / p.bossHeartEvery); n > 0; n--) ctx.spawn(p.heart, { at: ev.b });
        continue;
      }
      if (hp[l.row] <= 0) {
        ctx.emit(p.kill, ev.b);
        ctx.spawn(p.poof, { at: ev.b });
        const pct = numCol(l.t, F.foe.drop)?.[l.row] ?? 0;
        drop(ev.b, pct - Math.round(pct / p.heartShare), Math.round(pct / p.heartShare));
        ctx.destroy(ev.b);
      }
    }
    for (const ev of ctx.events(p.crack)) {
      if (!ctx.alive(ev.b)) continue;
      if (ctx.get(ev.a)?.components.star) ctx.destroy(ev.a);
      ctx.emit(p.smash, ev.b);
      drop(ev.b, p.potCoin, p.potHeart);
      ctx.destroy(ev.b);
    }
    for (const ev of ctx.events(p.hurt)) {
      const l = ctx.locate(ev.a), src = ctx.get(ev.b);
      if (!l) continue;
      v[V.hp] -= Number(src?.components.foe?.dmg ?? src?.components.shot?.dmg ?? 1);
      const c = core(l.t);
      const ox = src ? c.x[l.row] - src.pos.x : 0, oy = src ? c.y[l.row] - src.pos.y : 1, d = len(ox, oy) || 1;
      ctx.setField(ev.a, F.hero.kx, (ox / d) * p.knock);
      ctx.setField(ev.a, F.hero.ky, (oy / d) * p.knock);
      ctx.setField(ev.a, F.hero.kt, p.knockTicks);
      if (src?.components.shot) ctx.destroy(ev.b);
      if (v[V.hp] <= 0) {
        if (v[V.potions] > 0) (v[V.potions] -= 1), (v[V.hp] = v[V.maxHp]), ctx.emit(p.drink, ev.a);
        else ctx.goto(p.over);
      }
    }
    for (const t of ctx.tables([C.star, C.shot])) {
      const c = core(t);
      for (let r = 0; r < t.ids.length; r++) if (solidAt(ctx.def, c.x[r], c.y[r])) ctx.destroy(t.ids[r]);
    }
  },
);

/** 줍기 */
const collect = system({ pickup: ref("event"), got: emits() }, "pickup 이벤트(b=주운 것)마다 지우고 pickup.kind 가 coin 이면 coins+1, heart 면 hp+1 (maxHp 까지), got", (ctx, p) => {
  const v = vars(ctx.game);
  for (const { b } of ctx.events(p.pickup)) {
    const e = ctx.get(b);
    if (!e) continue;
    ctx.destroy(b);
    if (e.components.pickup?.kind === "heart") v[V.hp] = Math.min(v[V.maxHp], v[V.hp] + 1);
    else v[V.coins] += 1;
    ctx.emit(p.got, b);
  }
});

/** 출구·잠긴 문 */
const doors = system(
  { leave: ref("event"), bump: ref("event"), rattle: ref("event"), gates: dict(obj({ need: ref("numberVar"), opened: ref("var") })), talk: ref("scene"), gap: num(), unlock: emits() },
  "leave(b=exit): spawnX·spawnY 를 exit.x·y 로 하고 exit.to 씬으로 (쓰러지면 다시 설 곳 home·homeX·homeY 도 그 자리로). gate 는 gate.id 로 gates 에서 찾는다: 씬 첫 틱에 opened 변수가 참인 문은 지운다. " +
    "bump(문에 닿음)·rattle(문 앞에서 attack)(a=플레이어, b=문): need 변수가 1 이상이면 하나 쓰고 opened 변수를 참으로 하고 같은 id 의 문을 모두 지운다(unlock). 아니면 rattle 은 talk=locked 로 talk 씬을 올리고, bump 는 플레이어를 문 밖(위·아래 중 가까운 쪽, 두 몸 사이 gap px)으로 밀어낸다",
  (ctx, p) => {
    const v = vars(ctx.game), g = ctx.game.vars;
    const idOf = (t: SystemTable, row: number) => String(fieldCol(t, F.gate.id)?.[row]);
    if (ctx.game.sceneTick === 0) for (const { t, row } of ctx.rows(C.gate)) if (g[p.gates[idOf(t, row)]?.opened ?? ""] === true) ctx.destroy(t.ids[row]);
    for (const { b } of ctx.events(p.leave)) {
      const e = ctx.get(b)?.components.exit;
      if (!e) continue;
      (v[V.spawnX] = Number(e.x)), (v[V.spawnY] = Number(e.y));
      (v[V.home] = String(e.to)), (v[V.homeX] = v[V.spawnX]), (v[V.homeY] = v[V.spawnY]);
      ctx.goto(String(e.to));
      return;
    }
    for (const ev of ctx.events(p.bump, p.rattle)) {
      const gl = ctx.locate(ev.b), l = ctx.locate(ev.a);
      if (!gl || !l || !ctx.alive(ev.b)) continue;
      const id = idOf(gl.t, gl.row), e = p.gates[id];
      if (!e) continue;
      if (numVar(g, e.need) > 0) {
        (g[e.need] = numVar(g, e.need) - 1), (g[e.opened] = true);
        ctx.emit(p.unlock, ev.b);
        // 같은 줄의 다른 문짝도 함께 연다
        for (const { t, row } of ctx.rows(C.gate)) if (idOf(t, row) === id) ctx.destroy(t.ids[row]);
        continue;
      }
      if (ev.type === p.rattle) {
        v[V.talk] = "locked";
        ctx.push(p.talk);
        continue;
      }
      const c = core(l.t), gate = ctx.get(ev.b), me = ctx.get(ev.a);
      const half = (gate?.collider?.h ?? 0) / 2 + (me?.collider?.h ?? 0) / 2 + p.gap, gy = core(gl.t).y[gl.row];
      c.y[l.row] = c.y[l.row] < gy ? gy - half : gy + half;
      c.vy[l.row] = 0;
    }
  },
);

/** 타이틀: 새 판 */
const newGame = system({}, "씬 첫 틱: lang·volume·volumeMax·camZoom 을 뺀 모든 변수를 game.json 의 처음 값으로 되돌린다 (새 모험)", (ctx) => {
  if (ctx.game.sceneTick !== 0) return;
  const keep = new Set<string>([V.lang, V.volume, V.volumeMax, V.camZoom]);
  for (const [k, val] of Object.entries(ctx.def.vars ?? {})) if (!keep.has(k)) ctx.game.vars[k] = val;
});

/** 쓰러진 뒤 다시: 마지막으로 들어온 지역의 입구에서 */
const retry = system({ on: ref("event") }, "on 이벤트에 hp 를 maxHp 로, spawnX·spawnY 를 homeX·homeY 로 하고 home 씬으로 (열쇠·연 문·엽전은 그대로)", (ctx, p) => {
  const v = vars(ctx.game);
  if (!ctx.events(p.on).length) return;
  (v[V.hp] = v[V.maxHp]), (v[V.spawnX] = v[V.homeX]), (v[V.spawnY] = v[V.homeY]);
  ctx.goto(v[V.home]);
});

/** 설정 화면: 소리 크기 */
const settings = system({ volume: ref("event"), volumeStep: num() }, "volume 이벤트마다 volume 을 volumeStep 만큼 올리고 volumeMax 를 넘으면 0 으로. focus 뒤에 둔다", (ctx, p) => {
  const v = vars(ctx.game);
  ctx.events(p.volume).forEach(() => (v[V.volume] = v[V.volume] + p.volumeStep > v[V.volumeMax] ? 0 : v[V.volume] + p.volumeStep));
});

/** 대화의 분기: 누구와 어떤 상태에서 말하는지로 대사·얼굴을 고르고, 선택지(부탁 받기·가게)를 처리한다 */
const talk = system(
  {
    elderAsk: ref("dialogue"),
    elderAccept: ref("dialogue"),
    elderDecline: ref("dialogue"),
    elderWait: ref("dialogue"),
    elderThanks: ref("dialogue"),
    shop: ref("dialogue"),
    shopThanks: ref("dialogue"),
    shopPoor: ref("dialogue"),
    shopBye: ref("dialogue"),
    shopSold: ref("dialogue"),
    kid: ref("dialogue"),
    sign: ref("dialogue"),
    tengu: ref("dialogue"),
    locked: ref("dialogue"),
    choice: ref("event"),
    end: ref("event"),
    potionPrice: num(),
    starsPrice: num(),
    starsPack: num(),
    heartPrice: num(),
    gift: num(),
    buy: emits(),
  },
  "씬 첫 틱: talk(elder·merchant·kid·sign·tengu·locked)에 맞는 대사를 대화창에 걸고 face 그림을 face_<누구>로 (locked 는 주인공). 촌장은 quest 가 none 이면 elderAsk, accepted 면 elderWait, done 이면 elderThanks. " +
    "choice: elderAsk 의 첫 선택지면 quest=accepted, stars+gift, elderAccept (아니면 elderDecline). shop 의 0 은 물약(potionPrice), 1 은 수리검 starsPack 개(starsPrice), 2 는 하트 그릇(heartPrice, 한 번만: 이미 샀으면 shopSold, 사면 maxHp+1·hp 가득·heartSold): coins 가 되면 사고(buy) shopThanks, 모자라면 shopPoor, 3 은 shopBye. end: 대화 씬을 내린다. dialogue 뒤에 둔다",
  (ctx, p) => {
    const v = vars(ctx.game);
    const say = (box: number, id: string) => (ctx.setField(box, F.dialogue.id, id), ctx.setField(box, F.dialogue.line, 0));
    if (ctx.game.sceneTick === 0) {
      const who = v[V.talk];
      const id: Record<string, string> = { merchant: p.shop, kid: p.kid, sign: p.sign, tengu: p.tengu, locked: p.locked };
      // 씬만 따로 열면(UI 감사) talk 가 비어 있다: 팻말 대사로 보여 준다
      const line = who === "elder" ? (v[V.quest] === "none" ? p.elderAsk : v[V.quest] === "done" ? p.elderThanks : p.elderWait) : (id[who] ?? p.sign);
      for (const { t, row } of ctx.rows(C.dialogue)) say(t.ids[row], line);
      for (const { t, row } of ctx.rows(C.face)) if (core(t).sprite[row] !== "facebox") core(t).sprite[row] = `face_${who === "locked" ? "hero" : who}`;
    }
    for (const { a } of ctx.events(p.choice)) {
      const box = ctx.get(a);
      if (!box) continue;
      const pick = Number(box.components.dialogue.choice), id = String(box.components.dialogue.id);
      if (id === p.elderAsk) {
        if (pick === 0) (v[V.quest] = "accepted"), (v[V.stars] += p.gift), say(a, p.elderAccept);
        else say(a, p.elderDecline);
      } else if (id === p.shop) {
        const price = [p.potionPrice, p.starsPrice, p.heartPrice][pick] ?? 0;
        if (pick >= 3) say(a, p.shopBye);
        else if (pick === 2 && v[V.heartSold]) say(a, p.shopSold);
        else if (v[V.coins] < price) say(a, p.shopPoor);
        else {
          v[V.coins] -= price;
          if (pick === 0) v[V.potions] += 1;
          else if (pick === 1) v[V.stars] += p.starsPack;
          else (v[V.heartSold] = true), (v[V.maxHp] += 1), (v[V.hp] = v[V.maxHp]);
          ctx.emit(p.buy, a);
          say(a, p.shopThanks);
        }
      }
    }
    if (ctx.events(p.end).length) ctx.pop();
  },
);

export const systems: SystemRegistry = { arrive, hero: heroSystem, chests, foes, tengu, guard, combat, collect, doors, newGame, retry, settings, talk };
