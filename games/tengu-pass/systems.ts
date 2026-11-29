// Tengu Pass 전용 시스템: 닌자 조작(베기·수리검·말 걸기), 적 움직임, 텐구 보스, 피해·드롭, 줍기, 출구·잠긴 문, 대화 분기, 설정. 수치·이름은 game.json 의 with.
import { core, fieldCol, numCol, type SystemTable } from "../../engine/sim/ecs.ts";
import { angleOf, cosSin } from "../../engine/sim/math.ts";
import { emits, num, ref, system } from "../../engine/sim/params.ts";
import { solidAt } from "../../engine/sim/tilemap.ts";
import type { Ctx, SystemRegistry } from "../../engine/sim/types.ts";
import { C, F, V, vars } from "./components.gen.ts";

/** 방향 번호 → 글자·단위 벡터 (아래 위 왼쪽 오른쪽: 팩 시트의 열 순서) */
const DIR = ["d", "u", "l", "r"] as const;
const DX = [0, 0, -1, 1], DY = [1, -1, 0, 0];
/** 베기 그림 각도 (그림은 오른쪽을 본다) */
const SLASH_ANGLE = [90, 270, 180, 0];

const dirOf = (vx: number, vy: number, keep: number) => (vx === 0 && vy === 0 ? keep : Math.abs(vx) > Math.abs(vy) ? (vx < 0 ? 2 : 3) : vy < 0 ? 1 : 0);
const len = (x: number, y: number) => Math.sqrt(x * x + y * y);

/** 이름으로 읽고 쓰는 진행 표시 변수 (상자·문·열쇠 이름은 프리팹 데이터에 적혀 있다) */
type Flags = Record<string, number | string | boolean>;
const flags = (ctx: Ctx) => vars(ctx.game) as unknown as Flags;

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
const arrive = system({}, "씬 첫 틱: spawnX 가 0 보다 크면 플레이어를 (spawnX, spawnY) 로 옮기고 둘을 0 으로. chest.flag 변수가 참인 상자는 열린 그림으로, gate.flag 변수가 참인 문은 지운다. boss 가 있으면 bossHp 를 bossMax 로", (ctx) => {
  if (ctx.game.sceneTick !== 0) return;
  const v = vars(ctx.game), f = flags(ctx);
  const h = hero(ctx);
  if (h && v[V.spawnX] > 0) (core(h.t).x[h.row] = v[V.spawnX]), (core(h.t).y[h.row] = v[V.spawnY]), (v[V.spawnX] = 0), (v[V.spawnY] = 0);
  for (const { t, row } of ctx.rows(C.chest)) if (f[String(fieldCol(t, F.chest.flag)?.[row])] === true) core(t).sprite[row] = "chest_open";
  for (const { t, row } of ctx.rows(C.gate)) if (f[String(fieldCol(t, F.gate.flag)?.[row])] === true) ctx.destroy(t.ids[row]);
  if (ctx.rows(C.boss).length) v[V.bossHp] = v[V.bossMax];
});

/** 닌자 조작 */
const heroSystem = system(
  {
    attackTicks: num(),
    slash: ref("prefab"),
    reach: num(),
    star: ref("prefab"),
    starSpeed: num(),
    npc: ref("component"),
    talk: ref("scene"),
    talkReach: num(),
    swing: emits(),
    toss: emits(),
    open: emits(),
  },
  "player(hero) 마다: 넉백 중(hero.kt)이면 hero.kx·ky 로 밀리고, 아니면 inputMove 가 정한 속도로 걸으며 걷는 쪽을 hero.dir(아래·위·왼쪽·오른쪽)로. " +
    "attack 을 새로 누르면 바라보는 쪽 talkReach 앞에 npc 가 있으면 talk 에 npc.who 를 적고 talk 씬을 올리고, 잠긴 gate 면 talk=locked 로 올리고, 닫힌 chest 면 열어(chest.flag 변수를 참, chest.gives 변수 +1, open 이벤트) 주고, " +
    "아니면 attackTicks 동안 베며(속도 1/4) reach 앞에 slash 를 만든다(swing). throw 를 새로 누르면 stars 를 하나 써서 star 를 starSpeed 로 던진다(toss). hero.pose 를 atk_/walk_/idle_ + 방향 글자로",
  (ctx, p) => {
    const v = vars(ctx.game), f = flags(ctx);
    for (const t of ctx.tables(C.player, C.hero)) {
      const c = core(t);
      const dir = numCol(t, F.hero.dir), atk = numCol(t, F.hero.atk), kt = numCol(t, F.hero.kt), kx = numCol(t, F.hero.kx), ky = numCol(t, F.hero.ky);
      const pose = fieldCol(t, F.hero.pose);
      if (!dir || !atk || !kt || !kx || !ky || !pose) continue;
      for (let r = 0; r < t.ids.length; r++) {
        const moving = c.vx[r] !== 0 || c.vy[r] !== 0;
        if (atk[r] === 0) dir[r] = dirOf(c.vx[r], c.vy[r], dir[r]);
        const d = dir[r];
        if (ctx.pressed.has("attack") && atk[r] === 0 && kt[r] === 0) {
          const fx = c.x[r] + DX[d] * p.talkReach, fy = c.y[r] + DY[d] * p.talkReach;
          const npc = near(ctx, p.npc, fx, fy, 14);
          const gate = near(ctx, C.gate, fx, fy, 14);
          const chest = near(ctx, C.chest, fx, fy, 14);
          if (npc) {
            v[V.talk] = String(fieldCol(npc.t, F.npc.who)?.[npc.row] ?? "");
            ctx.push(p.talk);
          } else if (gate) {
            v[V.talk] = "locked";
            ctx.push(p.talk);
          } else if (chest && f[String(fieldCol(chest.t, F.chest.flag)?.[chest.row])] !== true) {
            const flag = String(fieldCol(chest.t, F.chest.flag)?.[chest.row]), gives = String(fieldCol(chest.t, F.chest.gives)?.[chest.row]);
            f[flag] = true;
            f[gives] = Number(f[gives] ?? 0) + 1;
            core(chest.t).sprite[chest.row] = "chest_open";
            ctx.emit(p.open, chest.t.ids[chest.row]);
          } else {
            atk[r] = p.attackTicks;
            const s = ctx.spawn(p.slash, { pos: { x: c.x[r] + DX[d] * p.reach, y: c.y[r] + DY[d] * p.reach + (d < 2 ? 0 : 4) } });
            ctx.setField(s, F.look.angle, SLASH_ANGLE[d]);
            ctx.emit(p.swing, t.ids[r]);
          }
        } else if (ctx.pressed.has("throw") && atk[r] === 0 && kt[r] === 0 && v[V.stars] > 0) {
          v[V.stars] -= 1;
          ctx.spawn(p.star, { pos: { x: c.x[r], y: c.y[r] - 4 }, vel: { x: DX[d] * p.starSpeed, y: DY[d] * p.starSpeed } });
          ctx.emit(p.toss, t.ids[r]);
        }
        if (kt[r] > 0) (kt[r] -= 1), (c.vx[r] = kx[r]), (c.vy[r] = ky[r]);
        else if (atk[r] > 0) (c.vx[r] *= 0.25), (c.vy[r] *= 0.25);
        pose[r] = `${atk[r] > 0 ? "atk" : moving ? "walk" : "idle"}_${DIR[d]}`;
        if (atk[r] > 0) atk[r] -= 1;
      }
    }
  },
);

/** 적 움직임 (보스 빼고) */
const foes = system(
  { player: ref("component") },
  "foe 마다 무적(foe.inv)을 줄이고, 넉백 중(foe.kt)이면 foe.kx·ky 로 밀린다. 아니면 종류대로: slime 은 70틱마다 22틱 동안 뛰고(sight 안이면 플레이어 쪽, 아니면 아무 쪽), " +
    "snake·bat·ghost 는 sight 안이면 플레이어를 쫓고(bat 은 흔들리며) 아니면 90틱마다 방향을 바꿔 반 속도로 돌아다니고, archer 는 플레이어와 60~100px 거리를 지킨다 (쏘기는 shoot). body.pose 를 움직이는(서 있으면 플레이어) 쪽 방향 글자로",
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
          const phase = tt[r] % 70;
          if (phase === 1 && !sees) wander(70, 0);
          if (phase < 22) sees ? toward(speed[r]) : ((c.vx[r] = wx[r] * speed[r]), (c.vy[r] = wy[r] * speed[r]));
          else (c.vx[r] = 0), (c.vy[r] = 0);
        } else if (kind.includes(C.archer)) {
          if (!sees) wander(120, speed[r] / 2);
          else if (d < 60) toward(-speed[r]);
          else if (d > 100) toward(speed[r]);
          else (c.vx[r] = 0), (c.vy[r] = 0);
        } else if (sees) {
          toward(speed[r]);
          if (kind.includes(C.bat)) {
            const [, s] = cosSin((tt[r] * 12) % 360);
            (c.vx[r] += (-dy / d) * s * 30), (c.vy[r] += (dx / d) * s * 30);
          }
        } else wander(90, speed[r] / 2);
        const moving = Math.abs(c.vx[r]) + Math.abs(c.vy[r]) > 1;
        pose[r] = DIR[moving ? dirOf(c.vx[r], c.vy[r], 0) : dirOf(dx, dy, 0)];
      }
    }
  },
);

/** 텐구 보스: 걷기 → 돌진 → (2단계부터) 깃털 부채 → (3단계) 깃털 고리 + 유령 부르기 */
const tengu = system(
  { player: ref("component"), feather: ref("prefab"), ghost: ref("prefab"), phase2: num(), phase3: num(), talk: ref("scene"), won: ref("scene") },
  "boss 가 밀리는 중(foe.kt)이면 foe.kx·ky 로 밀리기만 한다. boss 가 있는 씬 둘째 틱에 bossMet 이 거짓이면 참으로 하고 talk=tengu 로 talk 씬을 올린다. boss 의 fsm 상태: walk(플레이어 쪽으로) → dash(30틱 멈춰 노리고(boss.dx·dy) 30틱 빠르게 돌진) → bossHp 가 phase2 이하면 fan(깃털 3갈래 두 번) → phase3 이하면 storm(깃털 10갈래 고리 두 번, 유령 하나) → walk. " +
    "단계가 오를수록 빠르다. bossHp 가 0 이하면 dead: 멈추고 120틱 뒤 quest=done 으로 won 씬으로",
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
      const stage = v[V.bossHp] > p.phase2 ? 1 : v[V.bossHp] > p.phase3 ? 2 : 3;
      const dx = px - c.x[row], dy = py - c.y[row], d = len(dx, dy) || 1;
      const fire = (count: number, spread: number, speed: number) => {
        const base = angleOf(dx, dy);
        for (let i = 0; i < count; i++) {
          const a = count === 1 ? base : spread >= 360 ? base + (360 / count) * i : base - spread / 2 + (spread / (count - 1)) * i;
          const [cx, cy] = cosSin(((a % 360) + 360) % 360);
          ctx.spawn(p.feather, { pos: { x: c.x[row], y: c.y[row] - 10 }, vel: { x: cx * speed, y: cy * speed } });
        }
      };
      (c.vx[row] = 0), (c.vy[row] = 0);
      // 베이면 잠깐 뒤로 밀린다 (combat 이 foe.kx·ky·kt 를 정한다)
      if (kt && kt[row] > 0 && v[V.bossHp] > 0) {
        kt[row] -= 1;
        (c.vx[row] = numCol(t, F.foe.kx)?.[row] ?? 0), (c.vy[row] = numCol(t, F.foe.ky)?.[row] ?? 0);
        continue;
      }
      if (v[V.bossHp] <= 0) {
        if (st !== "dead") ctx.setFsm(id, "dead");
        else if (ft === 120) (v[V.quest] = "done"), ctx.goto(p.won);
        continue;
      }
      if (st === "idle") ctx.setFsm(id, "walk");
      else if (st === "walk") {
        const sp = 30 + stage * 12;
        (c.vx[row] = (dx / d) * sp), (c.vy[row] = (dy / d) * sp);
        if (ft >= 140 - stage * 25) ctx.setFsm(id, "dash");
      } else if (st === "dash") {
        if (ft === 0 && bx && by) (bx[row] = dx / d), (by[row] = dy / d);
        if (ft >= 30 && ft < 60 && bx && by) (c.vx[row] = bx[row] * (160 + stage * 20)), (c.vy[row] = by[row] * (160 + stage * 20));
        if (ft >= 75) ctx.setFsm(id, stage >= 3 ? "storm" : stage >= 2 ? "fan" : "walk");
      } else if (st === "fan") {
        if (ft === 15 || ft === 45) fire(3, 50, 90);
        if (ft >= 70) ctx.setFsm(id, "walk");
      } else if (st === "storm") {
        if (ft === 15) fire(10, 360, 75);
        if (ft === 45) fire(10, 378, 90);
        if (ft === 50) ctx.spawn(p.ghost, { pos: { x: c.x[row], y: c.y[row] + 20 } });
        if (ft >= 80) ctx.setFsm(id, "walk");
      }
    }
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
    invTicks: num(),
    kill: emits(),
    hit: emits(),
    over: ref("scene"),
    drink: emits(),
  },
  "cut·pierce(a=칼·수리검, b=foe): 무적이 아니면 blade.dmg·star.dmg 만큼 foe.hp 를 깎고(수리검은 사라짐) invTicks 동안 무적·깜빡임, 플레이어 반대쪽으로 knock px/s(보스는 절반)로 knockTicks 동안 밀고(보스는 bossHp 도 맞추고, 남은 hp 가 bossHeartEvery 의 배수가 될 때마다 heart 를 떨군다) hit. " +
    "hp 가 0 이하인 (보스 아닌) foe 는 poof 를 남기고 사라지며 foe.drop% 로 coin(넷 중 하나는 heart)을 떨군다(kill). crack(b=항아리): 부수고 60% coin·15% heart. " +
    "hurt(a=플레이어, b=맞힌 것): hp 를 1 깎고 b 반대쪽으로 밀고, 맞힌 것이 shot 이면 지운다. hp 가 0 이하면 potions 를 하나 써서 maxHp 로(drink), 없으면 over 씬으로. star·shot 이 solid 타일에 닿으면 사라진다",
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
      if (!inv || !hp || inv[l.row] > 0) continue;
      const src = ctx.get(ev.a);
      const dmg = ev.type === p.pierce ? Number(src?.components.star?.dmg ?? 1) : Number(src?.components.blade?.dmg ?? 1);
      if (ev.type === p.pierce) ctx.destroy(ev.a);
      hp[l.row] -= dmg;
      inv[l.row] = p.invTicks;
      ctx.setField(ev.b, F.blink.ticks, p.invTicks);
      ctx.emit(p.hit, ev.b);
      const c = core(l.t);
      const boss = l.t.components.includes(C.boss), push = boss ? 2 : 1;
      const ox = h ? c.x[l.row] - h.x : 0, oy = h ? c.y[l.row] - h.y : 1, d = len(ox, oy) || 1;
      ctx.setField(ev.b, F.foe.kx, (ox / d) * (p.knock / push));
      ctx.setField(ev.b, F.foe.ky, (oy / d) * (p.knock / push));
      ctx.setField(ev.b, F.foe.kt, p.knockTicks);
      if (boss) {
        v[V.bossHp] = Math.max(0, hp[l.row]);
        ctx.emit(p.stagger, ev.b);
        if (hp[l.row] > 0 && hp[l.row] % p.bossHeartEvery === 0) ctx.spawn(p.heart, { at: ev.b });
        continue;
      }
      if (hp[l.row] <= 0) {
        ctx.emit(p.kill, ev.b);
        ctx.spawn(p.poof, { at: ev.b });
        const pct = numCol(l.t, F.foe.drop)?.[l.row] ?? 0;
        drop(ev.b, Math.round((pct * 3) / 4), Math.round(pct / 4));
        ctx.destroy(ev.b);
      }
    }
    for (const ev of ctx.events(p.crack)) {
      if (!ctx.alive(ev.b)) continue;
      if (ctx.get(ev.a)?.components.star) ctx.destroy(ev.a);
      ctx.emit(p.smash, ev.b);
      drop(ev.b, 60, 15);
      ctx.destroy(ev.b);
    }
    for (const ev of ctx.events(p.hurt)) {
      const l = ctx.locate(ev.a), src = ctx.get(ev.b);
      if (!l) continue;
      v[V.hp] -= 1;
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
  { leave: ref("event"), bump: ref("event"), unlock: emits() },
  "leave(b=exit): spawnX·spawnY 를 exit.x·y 로 하고 exit.to 씬으로 (쓰러지면 다시 설 곳 home·homeX·homeY 도 그 자리로). bump(a=플레이어, b=gate): gate.need 변수가 1 이상이면 하나 쓰고 gate.flag 변수를 참으로 하고 문을 지운다(unlock). 아니면 플레이어를 문 밖(위·아래 중 가까운 쪽)으로 밀어낸다",
  (ctx, p) => {
    const v = vars(ctx.game), f = flags(ctx);
    for (const { b } of ctx.events(p.leave)) {
      const e = ctx.get(b)?.components.exit;
      if (!e) continue;
      (v[V.spawnX] = Number(e.x)), (v[V.spawnY] = Number(e.y));
      (v[V.home] = String(e.to)), (v[V.homeX] = v[V.spawnX]), (v[V.homeY] = v[V.spawnY]);
      ctx.goto(String(e.to));
      return;
    }
    for (const { a, b } of ctx.events(p.bump)) {
      const g = ctx.get(b), l = ctx.locate(a);
      if (!g || !l || !ctx.alive(b)) continue;
      const need = String(g.components.gate?.need), flag = String(g.components.gate?.flag);
      if (Number(f[need] ?? 0) > 0) {
        f[need] = Number(f[need]) - 1;
        f[flag] = true;
        ctx.emit(p.unlock, b);
        // 같은 줄의 다른 문짝도 함께 연다
        for (const { t, row } of ctx.rows(C.gate)) if (fieldCol(t, F.gate.flag)?.[row] === flag) ctx.destroy(t.ids[row]);
        continue;
      }
      const c = core(l.t), half = (g.collider?.h ?? 16) / 2 + 4.5;
      c.y[l.row] = c.y[l.row] < g.pos.y ? g.pos.y - half : g.pos.y + half;
      c.vy[l.row] = 0;
    }
  },
);

/** 타이틀: 새 판 */
const newGame = system({}, "씬 첫 틱: lang·volume·volumeMax·camZoom 을 뺀 모든 변수를 game.json 의 처음 값으로 되돌린다 (새 모험)", (ctx) => {
  if (ctx.game.sceneTick !== 0) return;
  const f = flags(ctx), keep = new Set<string>([V.lang, V.volume, V.volumeMax, V.camZoom]);
  for (const [k, val] of Object.entries(ctx.def.vars ?? {})) if (!keep.has(k)) f[k] = val;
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
    kid: ref("dialogue"),
    sign: ref("dialogue"),
    tengu: ref("dialogue"),
    locked: ref("dialogue"),
    choice: ref("event"),
    end: ref("event"),
    potionPrice: num(),
    starsPrice: num(),
    starsPack: num(),
    gift: num(),
    buy: emits(),
  },
  "씬 첫 틱: talk(elder·merchant·kid·sign·tengu·locked)에 맞는 대사를 대화창에 걸고 face 그림을 face_<누구>로 (locked 는 주인공). 촌장은 quest 가 none 이면 elderAsk, accepted 면 elderWait, done 이면 elderThanks. " +
    "choice: elderAsk 의 첫 선택지면 quest=accepted, stars+gift, elderAccept (아니면 elderDecline). shop 의 0 은 물약(potionPrice), 1 은 수리검 starsPack 개(starsPrice): coins 가 되면 사고(buy) shopThanks, 모자라면 shopPoor, 2 는 shopBye. end: 대화 씬을 내린다. dialogue 뒤에 둔다",
  (ctx, p) => {
    const v = vars(ctx.game);
    const say = (box: number, id: string) => (ctx.setField(box, F.dialogue.id, id), ctx.setField(box, F.dialogue.line, 0));
    if (ctx.game.sceneTick === 0) {
      const who = v[V.talk];
      const id: Record<string, string> = { merchant: p.shop, kid: p.kid, sign: p.sign, tengu: p.tengu, locked: p.locked };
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
        const price = pick === 0 ? p.potionPrice : p.starsPrice;
        if (pick === 2) say(a, p.shopBye);
        else if (v[V.coins] < price) say(a, p.shopPoor);
        else {
          v[V.coins] -= price;
          if (pick === 0) v[V.potions] += 1;
          else v[V.stars] += p.starsPack;
          ctx.emit(p.buy, a);
          say(a, p.shopThanks);
        }
      }
    }
    if (ctx.events(p.end).length) ctx.pop();
  },
);

export const systems: SystemRegistry = { arrive, hero: heroSystem, foes, tengu, combat, collect, doors, newGame, retry, settings, talk };
