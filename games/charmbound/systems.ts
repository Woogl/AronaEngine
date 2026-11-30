// Charmbound 전용 시스템: 닌자 조작(말 걸기·구르기), 필드 요괴 움직임과 마주침, 턴제 요괴 전투(다섯 기운 상성·부적으로 인연 맺기·성장), 동료 표, 사당지기 시련, 대화 분기, 상자·문·출구, 설정. 수치·이름은 game.json 의 with.
import { core, fieldCol, numCol, type SystemTable } from "../../engine/sim/ecs.ts";
import { cosSin, len } from "../../engine/sim/math.ts";
import { arr, dict, emits, entry, num, obj, opt, ref, str, system } from "../../engine/sim/params.ts";
import type { Ctx, SystemRegistry } from "../../engine/sim/types.ts";
import { numVar } from "../../engine/sim/vars.ts";
import { C, F, V, vars } from "./components.gen.ts";

/** 방향 번호 → 글자·단위 벡터 (아래 위 왼쪽 오른쪽: 팩 시트의 열 순서) */
const DIR = ["d", "u", "l", "r"] as const;
const DX = [0, 0, -1, 1], DY = [1, -1, 0, 0];

const dirOf = (vx: number, vy: number, keep: number) => (vx === 0 && vy === 0 ? keep : Math.abs(vx) > Math.abs(vy) ? (vx < 0 ? 2 : 3) : vy < 0 ? 1 : 0);

/** (x, y) 에서 reach 안에 있는 tag 엔티티 중 가장 가까운 것 */
function near(ctx: Ctx, tag: string, x: number, y: number, reach: number) {
  let best: { t: SystemTable; row: number } | undefined, bd = reach;
  for (const r of ctx.rows(tag)) {
    const d = len(core(r.t).x[r.row] - x, core(r.t).y[r.row] - y);
    if (d <= bd) (bd = d), (best = r);
  }
  return best;
}

/** 지금 언어로 locale 문자열을 꺼내 %a·%b·%c 를 채운다 (전투 기록처럼 이름을 문장 속에 넣는 글) */
function say(ctx: Ctx, key: string, args: Record<string, string | number> = {}): string {
  const loc = ctx.def.locale;
  const i = loc?.langs && loc.var ? Math.max(0, loc.langs.indexOf(String(ctx.game.vars[loc.var]))) : 0;
  const entry = loc && Object.hasOwn(loc.strings, key) ? loc.strings[key] : undefined;
  // 입력 장치마다 다른 글(뒤로 가는 버튼 안내)은 {@키} 로 남겨 화면이 그 장치·언어의 글로 바꾸게 한다 (%a·%b·%c 를 쓰지 않는 글만)
  if (entry && typeof entry === "object" && !Array.isArray(entry)) return `{@${key}}`;
  const text = (Array.isArray(entry) ? entry[i] : entry) ?? key;
  return text.replace(/%([abc])/g, (_, k: string) => String(args[k] ?? ""));
}

/** 씬에 들어올 때: 출구가 정한 자리에 플레이어를 놓는다 */
const arrive = system({}, "씬 첫 틱: spawnX 가 0 보다 크면 플레이어를 (spawnX, spawnY) 로 옮기고 둘을 0 으로", (ctx) => {
  if (ctx.game.sceneTick !== 0) return;
  const v = vars(ctx.game);
  const h = ctx.rows(C.player)[0];
  if (h && v[V.spawnX] > 0) (core(h.t).x[h.row] = v[V.spawnX]), (core(h.t).y[h.row] = v[V.spawnY]), (v[V.spawnX] = 0), (v[V.spawnY] = 0);
});

/** 닌자 조작: 걷기·구르기·말 걸기 */
const heroSystem = system(
  {
    rollTicks: num(),
    rollSpeed: num(),
    rollCool: num(),
    npc: ref("component"),
    talk: ref("scene"),
    talkReach: num(),
    pickReach: num(),
    roll: emits(),
    pry: emits(),
    rattle: emits(),
  },
  "player(hero) 마다: roll 을 새로 누르면 rollTicks 동안 움직이는(서 있으면 보는) 쪽으로 rollSpeed 로 구르고(그동안은 요괴에 닿아도 마주치지 않는다) 끝나고 rollCool 틱 뒤 다시(roll). 아니면 inputMove 가 정한 속도로 걸으며 걷는 쪽을 hero.dir(아래·위·왼쪽·오른쪽)로. " +
    "attack 을 새로 누르면 바라보는 쪽 talkReach 앞 pickReach 안에 npc 가 있으면 talk 에 npc.who 를 적고 talk 씬을 올리고, gate 면 rattle(a=플레이어, b=문), 열지 않은 chest 면 pry(a=플레이어, b=상자). hero.pose 를 roll_/walk_/idle_ + 방향 글자로",
  (ctx, p) => {
    const v = vars(ctx.game);
    for (const t of ctx.tables(C.player, C.hero)) {
      const c = core(t);
      const dir = numCol(t, F.hero.dir), roll = numCol(t, F.hero.roll), rx = numCol(t, F.hero.rx), ry = numCol(t, F.hero.ry), cool = numCol(t, F.hero.cool);
      const pose = fieldCol(t, F.hero.pose);
      if (!dir || !roll || !rx || !ry || !cool || !pose) continue;
      for (let r = 0; r < t.ids.length; r++) {
        const id = t.ids[r];
        const moving = c.vx[r] !== 0 || c.vy[r] !== 0;
        if (roll[r] === 0) dir[r] = dirOf(c.vx[r], c.vy[r], dir[r]);
        const d = dir[r];
        if (cool[r] > 0) cool[r] -= 1;
        if (ctx.pressed.has("roll") && roll[r] === 0 && cool[r] === 0) {
          const m = len(c.vx[r], c.vy[r]);
          (rx[r] = moving ? c.vx[r] / m : DX[d]), (ry[r] = moving ? c.vy[r] / m : DY[d]);
          (roll[r] = p.rollTicks), (cool[r] = p.rollTicks + p.rollCool);
          ctx.emit(p.roll, id);
        } else if (ctx.pressed.has("attack") && roll[r] === 0) {
          const fx = c.x[r] + DX[d] * p.talkReach, fy = c.y[r] + DY[d] * p.talkReach;
          const npc = near(ctx, p.npc, fx, fy, p.pickReach);
          const gate = near(ctx, C.gate, fx, fy, p.pickReach);
          const chest = near(ctx, C.chest, fx, fy, p.pickReach);
          if (npc) {
            v[V.talk] = String(fieldCol(npc.t, F.npc.who)?.[npc.row] ?? "");
            ctx.push(p.talk);
          } else if (gate) ctx.emit(p.rattle, id, gate.t.ids[gate.row]);
          else if (chest && fieldCol(chest.t, F.chest.opened)?.[chest.row] !== true) ctx.emit(p.pry, id, chest.t.ids[chest.row]);
        }
        if (roll[r] > 0) (roll[r] -= 1), (c.vx[r] = rx[r] * p.rollSpeed), (c.vy[r] = ry[r] * p.rollSpeed);
        pose[r] = `${roll[r] > 0 ? "roll" : moving ? "walk" : "idle"}_${DIR[d]}`;
      }
    }
  },
);

/** 상자: 씬에 들어올 때 이미 연 상자를 열린 그림으로, pry 로 열면 든 것을 준다 */
const chests = system(
  { pry: ref("event"), chests: dict(obj({ opened: ref("var"), gives: ref("numberVar"), amount: num() })), opened: emits() },
  "chest 의 chest.id 로 chests 에서 찾는다. 씬 첫 틱: opened 변수가 참인 상자는 chest.opened 를 참, 그림을 <그림>_open 으로. pry(b=상자): 아직 안 열었으면 열고 opened 변수를 참, gives 변수 + amount(opened)",
  (ctx, p) => {
    const g = ctx.game.vars;
    const open = (t: SystemTable, row: number) => {
      const col = fieldCol(t, F.chest.opened);
      if (col) col[row] = true;
      core(t).sprite[row] = `${core(t).sprite[row]}_open`;
    };
    const chestOf = (t: SystemTable, row: number) => p.chests[String(fieldCol(t, F.chest.id)?.[row])];
    if (ctx.game.sceneTick === 0) for (const { t, row } of ctx.rows(C.chest)) if (g[chestOf(t, row)?.opened ?? ""] === true) open(t, row);
    for (const { b } of ctx.events(p.pry)) {
      const l = ctx.locate(b);
      if (!l || fieldCol(l.t, F.chest.opened)?.[l.row] === true) continue;
      const e = chestOf(l.t, l.row);
      if (!e) continue;
      open(l.t, l.row);
      (g[e.opened] = true), (g[e.gives] = numVar(g, e.gives) + e.amount);
      ctx.emit(p.opened, b);
    }
  },
);

/** 덤벼들기 전 붉게 깜빡이는 박자: pulse 틱 중 앞 절반만 켠다 */
const warnOn = (tick: number, pulse: number) => tick % pulse < pulse / 2;

/** 필드 요괴 움직임 */
const foes = system(
  {
    player: ref("component"),
    hopEvery: num(),
    hopTicks: num(),
    wanderEvery: num(),
    wanderPace: num(),
    sway: num(),
    swayStep: num(),
    still: num(),
    lunge: obj({ range: num(), wind: num(), dash: num(), rest: num(), speed: num() }),
    pulse: num(),
    warn: num(),
  },
  "foe 마다 행동 태그대로: hopper 는 hopEvery 틱마다 hopTicks 틱 동안 뛰고(sight 안이면 플레이어 쪽, 아니면 아무 쪽), " +
    "chaser·swayer 는 sight 안이면 플레이어를 쫓고(swayer 는 swayStep 도/틱 박자로 sway px/s 만큼 옆으로 흔들리며) 아니면 wanderEvery 틱마다 방향을 바꿔 speed×wanderPace 로 돌아다닌다. " +
    "chaser 는 플레이어가 lunge.range 안에 오면 덤벼든다(foe.lt 로 셈): wind 틱 멈춰 붉게 깜빡이며(pulse 틱 박자로 look.mix 를 warn) 노리고 → dash 틱 lunge.speed 로 그쪽으로 뛰어들고 → rest 틱 멈춰 숨을 고른다(이때 구르면 피해 간다). " +
    "body.pose 를 body.look + _ + 움직이는(속도 합이 still px/s 이하면 서 있는 것으로 보고 플레이어) 쪽 방향 글자로",
  (ctx, p) => {
    const h = ctx.rows(p.player)[0];
    const px = h ? core(h.t).x[h.row] : 0, py = h ? core(h.t).y[h.row] : 0;
    for (const t of ctx.tables(C.foe, C.body)) {
      const c = core(t), kind = t.components;
      const speed = numCol(t, F.foe.speed), sight = numCol(t, F.foe.sight), tt = numCol(t, F.foe.t);
      const wx = numCol(t, F.foe.wx), wy = numCol(t, F.foe.wy);
      const pose = fieldCol(t, F.body.pose), look = fieldCol(t, F.body.look), lt = numCol(t, F.foe.lt), mix = numCol(t, F.look.mix);
      if (!speed || !sight || !tt || !wx || !wy || !pose || !look || !lt || !mix) continue;
      const { range, wind, dash, rest } = p.lunge;
      for (let r = 0; r < t.ids.length; r++) {
        tt[r] += 1;
        mix[r] = 0;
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
        if (kind.includes(C.hopper)) {
          const phase = tt[r] % p.hopEvery;
          if (phase === 1 && !sees) wander(p.hopEvery, 0);
          if (phase < p.hopTicks) sees ? toward(speed[r]) : ((c.vx[r] = wx[r] * speed[r]), (c.vy[r] = wy[r] * speed[r]));
          else (c.vx[r] = 0), (c.vy[r] = 0);
        } else if (kind.includes(C.chaser) && (lt[r] > 0 || (sees && d < range))) {
          if (lt[r] === 0) lt[r] = wind + dash + rest;
          lt[r] -= 1;
          if (lt[r] >= dash + rest) {
            (c.vx[r] = 0), (c.vy[r] = 0);
            if (d > 0) (wx[r] = dx / d), (wy[r] = dy / d);
            if (warnOn(tt[r], p.pulse)) mix[r] = p.warn;
          } else if (lt[r] >= rest) (c.vx[r] = wx[r] * p.lunge.speed), (c.vy[r] = wy[r] * p.lunge.speed);
          else (c.vx[r] = 0), (c.vy[r] = 0);
        } else if (sees && (kind.includes(C.chaser) || kind.includes(C.swayer))) {
          toward(speed[r]);
          if (kind.includes(C.swayer)) {
            const [, s] = cosSin((tt[r] * p.swayStep) % 360);
            (c.vx[r] += (-dy / d) * s * p.sway), (c.vy[r] += (dx / d) * s * p.sway);
          }
        } else wander(p.wanderEvery, speed[r] * p.wanderPace);
        const moving = Math.abs(c.vx[r]) + Math.abs(c.vy[r]) > p.still;
        pose[r] = `${look[r]}_${DIR[moving ? dirOf(c.vx[r], c.vy[r], 0) : dirOf(dx, dy, 0)]}`;
      }
    }
  },
);

/** 여덟 방향 */
const DIRS8 = 8;

/** 동물: 해치지 않고 느릿느릿 돌아다닌다 */
const critters = system({ every: num(), stagger: num(), stops: num(), speed: num() }, "critter 마다 every 틱마다(엔티티 번호×stagger 틱씩 엇갈려) 여덟 방향과 멈춤 stops 개 중 하나를 골라 speed px/s 로 걷거나 멈춘다. 그림은 걷는 쪽으로 좌우가 뒤집힌다", (ctx, p) => {
  for (const t of ctx.tables(C.critter)) {
    const c = core(t);
    for (let r = 0; r < t.ids.length; r++) {
      if ((ctx.game.sceneTick + t.ids[r] * p.stagger) % p.every !== 0) continue;
      const k = ctx.rng.int(0, DIRS8 + p.stops - 1);
      if (k >= DIRS8) (c.vx[r] = 0), (c.vy[r] = 0);
      else {
        const [cx, cy] = cosSin((k * 360) / DIRS8);
        (c.vx[r] = cx * p.speed), (c.vy[r] = cy * p.speed);
        if (cx !== 0) c.facing[r] = cx < 0 ? -1 : 1;
      }
    }
  }
});

// ---------- 요괴·동료 자료 ----------

/** 동료 칸 하나의 변수 이름들 */
type Slot = { sp: string; lv: string; hp: string; xp: string; max: string; tag: string };
const slotParam = obj({ sp: ref("var"), lv: ref("numberVar"), hp: ref("numberVar"), xp: ref("numberVar"), max: ref("numberVar"), tag: ref("var") });
/** 요괴 종 (with.species): 기운·바탕 능력치·인연 맺기 쉬움(%, 0 이면 맺지 못함)·전투 그림·깨어남(at 레벨이 되면 into 종으로) */
type Species = { name: string; element: string; hp: number; atk: number; def: number; spd: number; bind: number; front: string; back: string; scale: number; into?: string; at?: number };
const speciesParam = dict(
  obj({ name: str(), element: str(), hp: num(), atk: num(), def: num(), spd: num(), bind: num(), front: ref("picture"), back: ref("picture"), scale: num(), into: opt(str()), at: opt(num()) }),
);
/** 기운: 이기는 기운, 기술 효과, 이 기운 요괴가 배우는 기술 (레벨) */
type Element = { name: string; beats: string; color: string; learn: { lv: number; move: string }[] };
const elementParam = dict(obj({ name: str(), beats: str(), color: str(), learn: arr(obj({ lv: num(), move: str() })) }));
/** 기술: 기운·세기 (heal 이면 최대 기운의 그만큼 비율을 되찾는다)·효과 */
type Move = { name: string; element: string; power: number; heal: number; fx: string };
const moveParam = dict(obj({ name: str(), element: str(), power: num(), heal: num(), fx: ref("prefab") }));
/** 레벨에 따른 능력치: 바탕 × (lv + base) / div */
const growthParam = obj({ base: num(), div: num() });
type Growth = { base: number; div: number };

const statAt = (base: number, lv: number, gr: Growth) => Math.floor((base * (lv + gr.base)) / gr.div);
/** 그 레벨에 쓰는 기술 (배운 순서로 마지막 most 개까지, 되찾는 기술은 뒤로) */
function movesOf(sp: Species | undefined, lv: number, elements: Record<string, Element>, common: { lv: number; move: string }[], most: number, moves: Record<string, Move>): string[] {
  if (!sp) return [];
  const learned = [...common, ...(elements[sp.element]?.learn ?? [])].filter((m) => m.lv <= lv).sort((a, b) => a.lv - b.lv);
  const heals = (m: string) => (moves[m]?.heal > 0 ? 1 : 0);
  return learned
    .slice(-most)
    .map((m) => m.move)
    .sort((a, b) => heals(a) - heals(b));
}

/** 필드에서 요괴에 닿으면 전투로: 지역 레벨, 우두머리(lord)는 쓰러뜨리면 다시 나오지 않는다 */
const encounter = system(
  { touch: ref("event"), battle: ref("scene"), first: ref("var"), levels: dict(arr(num())), lordBonus: num(), calm: num(), pending: ref("var"), gift: ref("var") },
  "씬 첫 틱: lord.down 변수가 참인 우두머리를 지운다. calm 변수가 0 보다 크면 1 씩 줄이고(그동안은 닿아도 마주치지 않음, 닌자가 깜빡임) " +
    "touch(a=플레이어, b=요괴)마다 첫 동료(first)가 있고 플레이어가 구르는 중이 아니면: foeSp=요괴의 body.look, foeLv=이 씬 levels [최소, 최대] 사이 (우두머리는 최대 + lordBonus), foeLord=우두머리면 lord.down, 아니면 빈 글, foeKeeper 를 비우고 요괴를 지운 뒤 battle 씬을 올린다. " +
    "gift 변수(막 받은 첫 동료)가 있으면 첫 만남 battle 씬을, pending 변수(사당지기 이름)가 있으면 비우고 그 사당지기와 battle 씬을 연다",
  (ctx, p) => {
    const g = ctx.game.vars, v = vars(ctx.game);
    if (ctx.game.sceneTick === 0) for (const { t, row } of ctx.rows(C.lord)) if (g[String(fieldCol(t, F.lord.down)?.[row])] === true) ctx.destroy(t.ids[row]);
    const start = (sp: string, lv: number, lord: string, keeper: string) => {
      (v[V.foeSp] = sp), (v[V.foeLv] = lv), (v[V.foeLord] = lord), (v[V.foeKeeper] = keeper), (v[V.keeperStep] = 0), (v[V.calm] = p.calm);
      ctx.push(p.battle);
    };
    if (g[p.gift]) return start("", 0, "", "");
    if (g[p.pending]) {
      const k = String(g[p.pending]);
      g[p.pending] = "";
      return start("", 0, "", k);
    }
    if (v[V.calm] > 0) {
      v[V.calm] -= 1;
      for (const { t, row } of ctx.rows(C.player)) ctx.setField(t.ids[row], F.blink.ticks, v[V.calm]);
      return;
    }
    if (!g[p.first]) return;
    for (const { a, b } of ctx.events(p.touch)) {
      const me = ctx.get(a), foe = ctx.get(b);
      if (!me || !foe || Number(me.components.hero?.roll ?? 0) > 0) continue;
      const [lo, hi] = p.levels[ctx.game.scene] ?? [1, 1];
      const lord = foe.components.lord ? String(foe.components.lord.down) : "";
      ctx.destroy(b);
      return start(String(foe.components.body?.look ?? ""), lord ? hi + p.lordBonus : ctx.rng.int(lo, hi), lord, "");
    }
  },
);

/** 사당지기 (with.keepers): 요괴 팀, 이기면 참이 되는 인장 변수, 상금, 이긴 뒤 갈 씬 */
type Keeper = { name: string; team: { sp: string; lv: number }[]; seal: string; prize: number; after?: string };
const keeperParam = dict(obj({ name: str(), team: arr(obj({ sp: str(), lv: num() })), seal: ref("var"), prize: num(), after: opt(ref("scene")) }));

/** 턴제 요괴 전투 (battle 씬): 동료 표도 여기서 맞춘다 */
const battle = system(
  {
    slots: arr(slotParam),
    species: speciesParam,
    elements: elementParam,
    moves: moveParam,
    common: arr(obj({ lv: num(), move: str() })),
    most: num(),
    growth: growthParam,
    keepers: keeperParam,
    strong: num(),
    weak: num(),
    spread: arr(num()),
    powerDiv: num(),
    levelDiv: num(),
    actTicks: num(),
    flashTicks: num(),
    foeHealAt: num(),
    fleeOdds: num(),
    endTicks: num(),
    xpPer: num(),
    xpNeed: num(),
    benchXp: num(),
    keeperXp: num(),
    coinPer: num(),
    bindMax: num(),
    bindHurt: num(),
    salve: num(),
    salveFx: ref("prefab"),
    grid: arr(ref("event")),
    back: arr(ref("action")),
    ledger: ref("var"),
    lost: ref("scene"),
    gift: ref("var"),
    giftLv: num(),
    bound: ref("numberVar"),
    seals: ref("numberVar"),
    grounds: dict(ref("picture")),
    where: ref("var"),
    fxAt: obj({ foe: obj({ x: num(), y: num() }), me: obj({ x: num(), y: num() }) }),
    hit: emits(),
    faint: emits(),
    bind: emits(),
    level: emits(),
    cure: emits(),
    won: emits(),
    awaken: emits(),
  },
  "매 틱 동료 표를 맞춘다: 칸마다 max 를 그 종·레벨의 최대 기운(바탕 × (lv + growth.base) / growth.div), 기운이 음수면 max 로, tag 를 '이름 Lv'(빈 칸은 빈 글). bound 는 ledger(인연을 맺은 종을 쉼표로 이은 글)의 종 수. " +
    "씬 첫 틱: gift 변수(종)가 있으면 첫 만남이다: 첫 빈 칸에 giftLv 레벨로 넣고(ledger 에도, 기운은 가득) gift 를 비우고, 내 쪽에만 그 요괴를 보이고 logMeet 를 띄운 뒤 끝낸다. 아니면 arena 그림을 grounds[where 변수](없으면 grounds 의 첫 것)로, 첫 칸부터 기운이 남은 동료를 내보내고(active), 상대를 준비한다: 첫 칸부터 기운이 남은 동료를 내보내고(active), 상대를 준비한다: foeKeeper 가 있으면 그 사당지기 팀의 keeperStep 번째, 아니면 foeSp·foeLv. 그림(mon 의 side: foe 는 종의 front, me 는 back, look.scale 은 종의 scale)·이름표(nameplate: '이름 Lv')·기운표(elplate: 기운 이름, 바탕은 그 기운 색)·myHp·myMax·myLv·myXp·myXpMax 를 맞춘다. " +
    "명령 상자: button.emit 이 grid[i] 인 버튼 넷(2×2)의 글을 battleMenu 변수(top·fight·bag·party)에 따라 쓴다. top = 싸우기·가방·동료·도망, fight = 기술 넷(없으면 '-', 포커스된 기술의 기운·세기·상성을 log 에), bag = 부적·약·(빈 칸)·뒤로, party = 기운이 남은 뒤 동료 이름(칸 차례로 셋까지, 포커스된 동료의 레벨·기운을 log 에)·뒤로. 하위 메뉴에서 back 액션을 새로 누르면 top 으로. 메뉴가 바뀌거나 menu 차례가 오면 포커스를 첫 칸에. " +
    "phase 가 menu 일 때만 고른다: 기술 = 아래 차례, 부적(야생만, 동료 칸이 비어 있어야: 확률 bind×(bindHurt - 남은 기운 비율)%, bindMax% 까지. 맺으면(bind) 빈 칸에 넣고 ledger 에 더한다), 약(salve 비율만큼 되찾음), 동료 = 고른 동료로 바꾸기, 도망(야생만, 빠르기가 같거나 빠르면 늘, 아니면 fleeOdds%). " +
    "기술을 고르면 상대도 쓸 기술을 하나 고르고 빠른 쪽부터 한 번씩: 피해 = 세기/powerDiv × 공격/방어 × (lv + levelDiv)/levelDiv × 상성(기술 기운이 상대 기운을 이기면 strong, 상대 기운이 기술 기운을 이기면 weak) × spread[0]~spread[1]% (1 이상). " +
    "기술 하나마다 actTicks 틱 기다리며 기록(log)을 보여 주고, 맞은 쪽 자리(fxAt)에 기술 fx 를 띄우고 번쩍인다(hit). 상대가 쓰러지면(faint) 내 동료가 경험 foeLv×xpPer(사당지기는 ×keeperXp)·엽전 foeLv×coinPer 를 얻고, 기운이 남은 다른 동료도 그 benchXp 배를 얻는다. 경험이 lv×xpNeed 를 넘으면 레벨이 오르고(level) 새 기술을 익히며, 종의 at 레벨이 되면 into 종으로 깨어난다(awaken). " +
    "사당지기는 팀 다음 요괴가 나오고, 다 쓰러지면 인장 변수를 참으로·seals 변수 +1·엽전 prize(won), after 가 있으면 그 씬으로. 우두머리를 이기거나 맺으면 foeLord 변수를 참으로. 내 동료가 쓰러지면 다음 동료가 나오고, 없으면 lost 씬으로. 끝나면 endTicks 뒤 battle 씬을 내린다",
  (ctx, p) => {
    const g = ctx.game.vars, v = vars(ctx.game);
    const spec = p.species as Record<string, Species>, els = p.elements as Record<string, Element>, mvs = p.moves as Record<string, Move>, kps = p.keepers as Record<string, Keeper>;
    const slots = p.slots as Slot[];
    const addLedger = (sp: string) => {
      const list = String(g[p.ledger]).split(",").filter(Boolean);
      if (!list.includes(sp)) g[p.ledger] = [...list, sp].join(",");
    };
    const free = slots.find((s) => !g[s.sp]);
    const meet = ctx.game.sceneTick === 0 && Boolean(g[p.gift]) && free !== undefined;
    if (meet && free) (g[free.sp] = String(g[p.gift])), (g[free.lv] = p.giftLv), (g[free.xp] = 0), (g[free.hp] = -1), addLedger(String(g[p.gift]));
    g[p.gift] = "";
    // 동료 표
    for (const s of slots) {
      const sp = spec[String(g[s.sp])];
      g[s.max] = sp ? statAt(sp.hp, numVar(g, s.lv), p.growth) : 0;
      if (numVar(g, s.hp) < 0) g[s.hp] = g[s.max];
      g[s.tag] = sp ? `${say(ctx, sp.name)} Lv${numVar(g, s.lv)}` : "";
    }
    const ledger = String(g[p.ledger]);
    g[p.bound] = ledger ? ledger.split(",").length : 0;
    const slot = () => slots[v[V.active]];
    const mySp = () => String(g[slot().sp]);
    const myLv = () => numVar(g, slot().lv);
    const keeper = kps[v[V.foeKeeper]];
    const name = (sp: string) => say(ctx, spec[sp]?.name ?? sp);
    const statOf = (sp: string, lv: number, k: "atk" | "def" | "spd") => statAt(spec[sp]?.[k] ?? 1, lv, p.growth);
    const maxOf = (sp: string, lv: number) => statAt(spec[sp]?.hp ?? 1, lv, p.growth);
    const alive = (s: Slot) => Boolean(g[s.sp]) && numVar(g, s.hp) > 0;
    const log = (key: string, args: Record<string, string | number> = {}) => (v[V.log] = say(ctx, key, args));
    const wait = (phase: string, ticks: number) => ((v[V.phase] = phase), (v[V.wait] = ticks));
    const sideRows = (tag: string, side: string, field: string) =>
      ctx.rows(tag).filter(({ t, row }) => fieldCol(t, field)?.[row] === side).map(({ t, row }) => t.ids[row]);
    const monOf = (side: string) => sideRows(C.mon, side, F.mon.side)[0] ?? 0;
    /** 동료 메뉴에 나오는 뒤 동료: 앞장선 칸을 뺀 기운이 남은 칸 (칸 차례로, 명령 칸 수 - 1 까지: 마지막 칸은 뒤로) */
    const bench = () => slots.map((s, i) => (i !== v[V.active] && alive(s) ? i : -1)).filter((i) => i >= 0).slice(0, p.grid.length - 1);
    const buttons = () => ctx.rows(C.button).map(({ t, row }) => ({ id: t.ids[row], i: p.grid.indexOf(String(fieldCol(t, "button.emit")?.[row])), focused: fieldCol(t, "button.focused")?.[row] === true }));
    /** 명령 상자 글: 지금 메뉴(battleMenu)의 네 칸 */
    const cmdTexts = (): string[] => {
      const menu = v[V.battleMenu];
      if (menu === "fight") return [0, 1, 2, 3].map((i) => movesOf(spec[mySp()], myLv(), els, p.common, p.most, mvs)[i]).map((m) => (m ? say(ctx, mvs[m]?.name ?? m) : "-"));
      if (menu === "bag") return ["{@btnCharm}", "{@btnSalve}", "-", "{@cmdBack}"];
      if (menu === "party") {
        const b = bench();
        return [0, 1, 2].map((k) => (b[k] === undefined ? "-" : name(String(g[slots[b[k]].sp])))).concat("{@cmdBack}");
      }
      return ["{@cmdFight}", "{@cmdBag}", "{@cmdParty}", "{@cmdRun}"];
    };
    /** 메뉴를 바꾸고 포커스를 첫 칸에 */
    const openMenu = (menu: string) => {
      v[V.battleMenu] = menu;
      for (const b of buttons()) if (b.i >= 0) ctx.setField(b.id, "button.focused", b.i === 0);
    };
    const show = () => {
      const fSp = v[V.foeSp], mSp = mySp();
      for (const [side, sp, lv] of [["foe", fSp, v[V.foeLv]], ["me", mSp, myLv()]] as const) {
        const s = spec[sp];
        for (const id of sideRows(C.mon, side, F.mon.side)) {
          const l = ctx.locate(id);
          if (l && s) (core(l.t).sprite[l.row] = side === "foe" ? s.front : s.back), (core(l.t).animStart[l.row] = ctx.game.sceneTick);
          if (s) ctx.setField(id, F.look.scale, s.scale);
        }
        for (const id of sideRows(C.nameplate, side, F.nameplate.side)) ctx.setField(id, F.label.text, s ? `${name(sp)} Lv${lv}` : "");
        for (const id of sideRows(C.elplate, side, F.elplate.side)) {
          const e = s ? els[s.element] : undefined;
          ctx.setField(id, F.label.text, e ? say(ctx, e.name) : "");
          const l = ctx.locate(id);
          if (l) core(l.t).color[l.row] = e ? e.color : "#0000";
        }
      }
      (v[V.myHp] = numVar(g, slot().hp)), (v[V.myMax] = maxOf(mSp, myLv())), (v[V.myLv] = myLv());
      (v[V.myXp] = numVar(g, slot().xp)), (v[V.myXpMax] = myLv() * p.xpNeed);
    };
    const sendFoe = () => {
      if (keeper) {
        const m = keeper.team[v[V.keeperStep]];
        (v[V.foeSp] = m.sp), (v[V.foeLv] = m.lv);
      }
      v[V.foeMax] = maxOf(v[V.foeSp], v[V.foeLv]);
      v[V.foeHp] = v[V.foeMax];
    };
    // 명령 상자 글 (지난 틱까지의 메뉴)
    const texts = cmdTexts();
    for (const b of buttons()) if (b.i >= 0) ctx.setField(b.id, F.label.text, texts[b.i] ?? "-");
    if (ctx.game.sceneTick === 0) {
      openMenu("top");
      const ground = p.grounds[String(g[p.where])] ?? Object.values(p.grounds)[0] ?? "";
      for (const { t, row } of ctx.rows(C.arena)) core(t).sprite[row] = ground;
    }
    if (meet && free) {
      v[V.active] = slots.indexOf(free);
      (v[V.foeSp] = ""), (v[V.foeKeeper] = ""), (v[V.foeLord] = "");
      show();
      for (const id of sideRows(C.mon, "foe", F.mon.side)) ctx.setField(id, F.look.alpha, 0);
      ctx.emit(p.bind, monOf("me"));
      log("logMeet", { a: name(mySp()) });
      return wait("end", p.endTicks);
    }
    if (ctx.game.sceneTick === 0) {
      v[V.active] = Math.max(0, slots.findIndex(alive));
      sendFoe();
      show();
      log(keeper ? "logKeeper" : v[V.foeLord] ? "logLord" : "logWild", { a: name(v[V.foeSp]), b: v[V.foeLv], c: keeper ? say(ctx, keeper.name) : "" });
      wait("intro", p.actTicks);
      return;
    }
    // 한 번의 행동: who 가 move 를 쓴다
    const act = (who: "me" | "foe") => {
      const mv = mvs[who === "me" ? v[V.myMove] : v[V.foeMove]];
      const [aSp, aLv, dSp, dLv] = who === "me" ? [mySp(), myLv(), v[V.foeSp], v[V.foeLv]] : [v[V.foeSp], v[V.foeLv], mySp(), myLv()];
      if (!mv) return;
      if (mv.heal > 0) {
        const max = maxOf(aSp, aLv), had = who === "me" ? numVar(g, slot().hp) : v[V.foeHp], now = Math.min(max, had + Math.max(1, Math.floor(max * mv.heal))), got = now - had;
        if (who === "me") g[slot().hp] = now;
        else v[V.foeHp] = now;
        ctx.spawn(mv.fx, { pos: who === "me" ? p.fxAt.me : p.fxAt.foe });
        ctx.emit(p.cure, monOf(who));
        log("logHeal", { a: name(aSp), b: say(ctx, mv.name), c: got });
        return;
      }
      const dEl = spec[dSp]?.element ?? "";
      const mult = els[mv.element]?.beats === dEl ? p.strong : els[dEl]?.beats === mv.element ? p.weak : 1;
      const raw = (mv.power / p.powerDiv) * (statOf(aSp, aLv, "atk") / statOf(dSp, dLv, "def")) * ((aLv + p.levelDiv) / p.levelDiv) * mult;
      const dmg = Math.max(1, Math.floor((raw * ctx.rng.int(p.spread[0], p.spread[1])) / 100));
      if (who === "me") v[V.foeHp] = Math.max(0, v[V.foeHp] - dmg);
      else g[slot().hp] = Math.max(0, numVar(g, slot().hp) - dmg);
      ctx.spawn(mv.fx, { pos: who === "me" ? p.fxAt.foe : p.fxAt.me });
      for (const id of sideRows(C.mon, who === "me" ? "foe" : "me", F.mon.side)) ctx.setField(id, F.flash.ticks, p.flashTicks);
      ctx.emit(p.hit, monOf(who === "me" ? "foe" : "me"));
      log(mult > 1 ? "logStrong" : mult < 1 ? "logWeak" : "logHit", { a: name(aSp), b: say(ctx, mv.name), c: dmg });
    };
    const foePick = () => {
      // 기운이 foeHealAt 비율보다 많이 남았으면 되찾는 기술은 고르지 않는다
      const list = movesOf(spec[v[V.foeSp]], v[V.foeLv], els, p.common, p.most, mvs).filter((m) => !(mvs[m]?.heal > 0 && v[V.foeHp] > v[V.foeMax] * p.foeHealAt));
      v[V.foeMove] = list[ctx.rng.int(0, list.length - 1)] ?? "";
    };
    const end = (key: string, args: Record<string, string | number> = {}) => (log(key, args), wait("end", p.endTicks));
    // 경험을 받아 레벨이 오르고 기술을 익히고 깨어난다 (글은 앞장선 동료 것만)
    const grow = (s: Slot, xp: number): string => {
      let msg = "";
      g[s.xp] = numVar(g, s.xp) + xp;
      const sp = () => String(g[s.sp]);
      while (numVar(g, s.xp) >= numVar(g, s.lv) * p.xpNeed) {
        const before = movesOf(spec[sp()], numVar(g, s.lv), els, p.common, p.most, mvs);
        g[s.xp] = numVar(g, s.xp) - numVar(g, s.lv) * p.xpNeed;
        g[s.lv] = numVar(g, s.lv) + 1;
        g[s.hp] = numVar(g, s.hp) + maxOf(sp(), numVar(g, s.lv)) - maxOf(sp(), numVar(g, s.lv) - 1);
        msg += " " + say(ctx, "logLevel", { b: numVar(g, s.lv) });
        for (const m of movesOf(spec[sp()], numVar(g, s.lv), els, p.common, p.most, mvs)) if (!before.includes(m)) msg += " " + say(ctx, "logLearn", { b: say(ctx, mvs[m]?.name ?? m) });
        const into = spec[sp()]?.into, at = spec[sp()]?.at ?? 0;
        if (into && spec[into] && numVar(g, s.lv) >= at) {
          msg += " " + say(ctx, "logAwaken", { a: name(sp()), b: name(into) });
          g[s.sp] = into;
          addLedger(into);
          if (s === slot()) ctx.emit(p.awaken, monOf("me"));
        }
        if (s === slot()) ctx.emit(p.level, monOf("me"));
      }
      return msg;
    };
    const gainXp = () => {
      const xp = v[V.foeLv] * p.xpPer * (keeper ? p.keeperXp : 1);
      v[V.coins] += v[V.foeLv] * p.coinPer;
      const msg = say(ctx, "logXp", { a: name(mySp()), b: xp }) + grow(slot(), xp);
      // 뒤에서 지켜본 동료(기운이 남은)도 benchXp 만큼 배운다
      for (const s of slots) if (s !== slot() && alive(s)) grow(s, Math.floor(xp * p.benchXp));
      v[V.log] = msg;
    };
    // 쓰러짐 확인: 행동 하나가 끝날 때마다
    const settle = (): boolean => {
      if (v[V.foeHp] <= 0) {
        ctx.emit(p.faint, monOf("foe"));
        gainXp();
        show();
        if (keeper && v[V.keeperStep] + 1 < keeper.team.length) {
          v[V.keeperStep] += 1;
          sendFoe();
          wait("next", p.actTicks);
          return true;
        }
        if (keeper) {
          (g[keeper.seal] = true), (v[V.coins] += keeper.prize), (g[p.seals] = numVar(g, p.seals) + 1);
          ctx.emit(p.won, monOf("foe"));
          v[V.log] += " " + say(ctx, "logSeal", { a: say(ctx, keeper.name), b: keeper.prize });
        }
        if (v[V.foeLord]) g[v[V.foeLord]] = true;
        wait("end", p.endTicks);
        return true;
      }
      if (numVar(g, slot().hp) <= 0) {
        ctx.emit(p.faint, monOf("me"));
        const next = slots.findIndex(alive);
        if (next < 0) return end("logLost"), (v[V.phase] = "lost"), true;
        v[V.active] = next;
        v[V.pending] = "";
        log("logSwap", { a: name(mySp()) });
        show();
        wait("intro", p.actTicks);
        return true;
      }
      return false;
    };
    if (v[V.wait] > 0) {
      v[V.wait] -= 1;
      if (v[V.wait] > 0) return;
      const ph = v[V.phase];
      if (ph === "end") return ctx.pop();
      if (ph === "lost") return ctx.goto(p.lost);
      if (ph === "won" && keeper?.after) return ctx.goto(keeper.after);
      if (ph === "next") {
        show();
        log("logKeeperNext", { a: name(v[V.foeSp]), b: v[V.foeLv], c: say(ctx, keeper?.name ?? "") });
        return wait("intro", p.actTicks);
      }
      if (ph === "act") {
        if (settle()) {
          if (v[V.phase] === "end" && keeper?.after && g[keeper.seal] === true) v[V.phase] = "won";
          return;
        }
        if (v[V.pending]) {
          const who = v[V.pending] as "me" | "foe";
          v[V.pending] = "";
          act(who);
          show();
          return wait("act", p.actTicks);
        }
      }
      v[V.phase] = "menu";
      openMenu("top");
      v[V.log] = say(ctx, "logMenu", { a: name(mySp()) });
      return;
    }
    if (v[V.phase] !== "menu") return;
    const foeTurn = () => (foePick(), act("foe"), show(), wait("act", p.actTicks));
    const doMove = (i: number) => {
      const mv = movesOf(spec[mySp()], myLv(), els, p.common, p.most, mvs)[i];
      if (!mv) return;
      openMenu("top");
      v[V.myMove] = mv;
      foePick();
      const meFirst = statOf(mySp(), myLv(), "spd") >= statOf(v[V.foeSp], v[V.foeLv], "spd");
      v[V.pending] = meFirst ? "foe" : "me";
      act(meFirst ? "me" : "foe");
      show();
      wait("act", p.actTicks);
    };
    const doCharm = () => {
      if (keeper || !spec[v[V.foeSp]]?.bind) return log("logNoCharm");
      if (v[V.charms] <= 0) return log("logOutOfCharms");
      if (!free) return log("logFull");
      openMenu("top");
      v[V.charms] -= 1;
      const chance = Math.min(p.bindMax, spec[v[V.foeSp]].bind * (p.bindHurt - v[V.foeHp] / v[V.foeMax]));
      if (ctx.rng.int(0, 99) < chance) {
        (g[free.sp] = v[V.foeSp]), (g[free.lv] = v[V.foeLv]), (g[free.hp] = v[V.foeHp]), (g[free.xp] = 0);
        addLedger(v[V.foeSp]);
        if (v[V.foeLord]) g[v[V.foeLord]] = true;
        ctx.emit(p.bind, monOf("foe"));
        for (const id of sideRows(C.mon, "foe", F.mon.side)) ctx.setField(id, F.look.alpha, 0);
        return end("logBound", { a: name(v[V.foeSp]) });
      }
      log("logSlip");
      v[V.pending] = "";
      return foeTurn();
    };
    const doSalve = () => {
      if (v[V.salves] <= 0) return log("logOutOfSalves");
      openMenu("top");
      v[V.salves] -= 1;
      const max = maxOf(mySp(), myLv()), had = numVar(g, slot().hp), now = Math.min(max, had + Math.max(1, Math.floor(max * p.salve))), got = now - had;
      g[slot().hp] = now;
      ctx.emit(p.cure, monOf("me"));
      ctx.spawn(p.salveFx, { pos: p.fxAt.me });
      v[V.pending] = "";
      foePick();
      act("foe");
      v[V.log] = say(ctx, "logSalve", { a: name(mySp()), c: got }) + " " + String(v[V.log]);
      show();
      wait("act", p.actTicks);
    };
    const doSwap = (to: number) => {
      openMenu("top");
      v[V.active] = to;
      v[V.pending] = "";
      show();
      foePick();
      act("foe");
      v[V.log] = say(ctx, "logSwap", { a: name(mySp()) }) + " " + String(v[V.log]);
      show();
      wait("act", p.actTicks);
    };
    const doFlee = () => {
      if (keeper) return log("logNoFlee");
      const fast = statOf(mySp(), myLv(), "spd") >= statOf(v[V.foeSp], v[V.foeLv], "spd");
      if (fast || ctx.rng.int(0, 99) < p.fleeOdds) return end("logFled");
      v[V.pending] = "";
      foeTurn();
      v[V.log] = say(ctx, "logFleeFail") + " " + String(v[V.log]);
    };
    const menu = v[V.battleMenu];
    if (menu !== "top" && p.back.some((a) => ctx.pressed.has(a))) {
      openMenu("top");
      return log("logMenu", { a: name(mySp()) });
    }
    for (const ev of ctx.events(...p.grid)) {
      const i = p.grid.indexOf(ev.type);
      if (menu === "top") {
        if (i === 0) return openMenu("fight");
        if (i === 1) return openMenu("bag"), log("logBag");
        if (i === 2) return bench().length ? (openMenu("party"), log("logParty")) : log("logNoSwap");
        return doFlee();
      }
      if (menu === "fight") return doMove(i);
      if (menu === "bag") return i === 0 ? doCharm() : i === 1 ? doSalve() : i === p.grid.length - 1 ? (openMenu("top"), log("logMenu", { a: name(mySp()) })) : undefined;
      if (menu === "party") {
        const to = bench()[i];
        if (to !== undefined) return doSwap(to);
        if (i === p.grid.length - 1) return openMenu("top"), log("logMenu", { a: name(mySp()) });
        return;
      }
    }
    // 포커스된 칸 설명: 기술은 기운·세기·상성, 동료는 기운
    const at = buttons().find((b) => b.focused)?.i ?? -1;
    if (menu === "fight") {
      const mv = mvs[movesOf(spec[mySp()], myLv(), els, p.common, p.most, mvs)[at] ?? ""];
      if (!mv) return log("infoBack");
      const el = say(ctx, els[mv.element]?.name ?? mv.element), dEl = spec[v[V.foeSp]]?.element ?? "";
      if (mv.heal > 0) return (v[V.log] = say(ctx, "infoHeal", { a: el, b: Math.round(mv.heal * 100) }) + "\n" + say(ctx, "infoBack"));
      const mult = els[mv.element]?.beats === dEl ? "infoStrong" : els[dEl]?.beats === mv.element ? "infoWeak" : "";
      v[V.log] = say(ctx, "infoMove", { a: el, b: mv.power }) + (mult ? " · " + say(ctx, mult) : "") + "\n" + say(ctx, "infoBack");
    }
    if (menu === "party") {
      const to = bench()[at];
      if (to === undefined) return log("logParty");
      const s = slots[to];
      v[V.log] = say(ctx, "infoMate", { a: String(g[s.tag]), b: numVar(g, s.hp), c: numVar(g, s.max) }) + "\n" + say(ctx, "infoBack");
    }
  },
);

/** 지금 할 일: 이룬 마지막 목표의 다음을 주인공 머리 위에 잠깐 띄운다 */
const goals = system(
  { player: ref("component"), goals: arr(obj({ until: ref("var"), banner: ref("prefab") })), at: ref("numberVar"), lift: num() },
  "goals 중 until 변수가 참(0·빈 글·false 가 아님)인(이룬) 마지막 목표의 다음이 지금 할 일이다 (하나도 안 이뤘으면 첫 목표, 끝까지 이뤘으면 마지막). 플레이어가 있는 씬의 첫 틱이나 지금 할 일이 바뀌면(번호는 at 변수) 그 banner(글 팻말, 앞서 띄운 banner 는 지운다)를 플레이어 머리 위 lift px 에 띄운다(parent 로 따라감)",
  (ctx, p) => {
    const g = ctx.game.vars;
    const h = ctx.rows(p.player)[0];
    if (!h || !p.goals.length) return;
    let done = -1;
    p.goals.forEach((e, k) => void (g[e.until] && (done = k)));
    const i = Math.min(done + 1, p.goals.length - 1);
    if (ctx.game.sceneTick !== 0 && numVar(g, p.at) === i) return;
    g[p.at] = i;
    for (const { t, row } of ctx.rows(C.banner)) ctx.destroy(t.ids[row]);
    const id = h.t.ids[h.row], b = ctx.spawn(p.goals[i].banner, { at: id });
    ctx.setField(b, F.parent.id, id);
    ctx.setField(b, F.parent.oy, -p.lift);
  },
);

/** 말풍선: 사람 가까이 가면 머리 위에 "…" */
const emotes = system(
  { player: ref("component"), near: num(), bubble: ref("prefab"), lift: num(), cheers: arr(obj({ on: ref("event"), prefab: ref("prefab") })) },
  "npc 마다 플레이어가 near px 안에 있으면 머리 위 lift px 에 bubble 을 띄우고(parent 로 따라감, 번호는 npc.bubble), 멀어지면 지운다. cheers 의 on 이벤트마다 플레이어 머리 위에 prefab 을 띄운다",
  (ctx, p) => {
    const h = ctx.rows(p.player)[0];
    if (!h) return;
    const hid = h.t.ids[h.row], px = core(h.t).x[h.row], py = core(h.t).y[h.row];
    const over = (prefab: string, id: number) => {
      const b = ctx.spawn(prefab, { at: id });
      ctx.setField(b, F.parent.id, id);
      ctx.setField(b, F.parent.oy, -p.lift);
      return b;
    };
    for (const t of ctx.tables(C.npc)) {
      const c = core(t), bubble = numCol(t, F.npc.bubble);
      if (!bubble) continue;
      for (let r = 0; r < t.ids.length; r++) {
        const close = len(px - c.x[r], py - c.y[r]) < p.near;
        if (close && !(bubble[r] && ctx.alive(bubble[r]))) bubble[r] = over(p.bubble, t.ids[r]);
        else if (!close && bubble[r] && ctx.alive(bubble[r])) ctx.destroy(bubble[r]), (bubble[r] = 0);
      }
    }
    for (const c of p.cheers) if (ctx.events(c.on).length) over(c.prefab, hid);
  },
);

/** 출구와 문 */
const doors = system(
  { leave: ref("event"), bump: ref("event"), rattle: ref("event"), gates: dict(obj({ need: ref("numberVar"), count: num(), opened: ref("var"), locked: str() })), talk: ref("scene"), gap: num(), unlock: emits() },
  "leave(b=exit): spawnX·spawnY 를 exit.x·y 로 하고 exit.to 씬으로 (home 은 그 씬 이름, 전투 배경을 고른다). gate 는 gate.id 로 gates 에서 찾는다: 씬 첫 틱에 opened 변수가 참인 문은 지운다. " +
    "bump(문에 닿음)·rattle(문 앞에서 attack)(a=플레이어, b=문): need 변수가 count 이상이면 opened 변수를 참으로 하고 같은 id 의 문을 모두 지운다(unlock). 아니면 rattle 은 talk 변수를 그 문의 locked(대사 고르는 이름)로 하고 talk 씬을 올리고, bump 는 플레이어를 문 밖(위·아래 중 가까운 쪽, 두 몸 사이 gap px)으로 밀어낸다",
  (ctx, p) => {
    const v = vars(ctx.game), g = ctx.game.vars;
    const idOf = (t: SystemTable, row: number) => String(fieldCol(t, F.gate.id)?.[row]);
    if (ctx.game.sceneTick === 0) for (const { t, row } of ctx.rows(C.gate)) if (g[p.gates[idOf(t, row)]?.opened ?? ""] === true) ctx.destroy(t.ids[row]);
    for (const { b } of ctx.events(p.leave)) {
      const e = ctx.get(b)?.components.exit;
      if (!e) continue;
      (v[V.spawnX] = Number(e.x)), (v[V.spawnY] = Number(e.y));
      v[V.home] = String(e.to);
      ctx.goto(String(e.to));
      return;
    }
    for (const ev of ctx.events(p.bump, p.rattle)) {
      const gl = ctx.locate(ev.b), l = ctx.locate(ev.a);
      if (!gl || !l || !ctx.alive(ev.b)) continue;
      const id = idOf(gl.t, gl.row), e = p.gates[id];
      if (!e) continue;
      if (numVar(g, e.need) >= e.count) {
        g[e.opened] = true;
        ctx.emit(p.unlock, ev.b);
        for (const { t, row } of ctx.rows(C.gate)) if (idOf(t, row) === id) ctx.destroy(t.ids[row]);
        continue;
      }
      if (ev.type === p.rattle) {
        v[V.talk] = e.locked;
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

/** 동료가 모두 쓰러진 뒤: 마을에서 기운을 채우고 다시 */
/** 동료 모두의 기운을 최대(max)로 */
const healAll = (ctx: Ctx, slots: Slot[]) => {
  for (const s of slots) ctx.game.vars[s.hp] = numVar(ctx.game.vars, s.max);
};

const retry = system({ on: ref("event"), slots: arr(slotParam), home: ref("scene") }, "on 이벤트에 동료(slots) 모두의 기운을 max 로 채우고 spawnX·spawnY 를 비운 뒤 home 씬으로 (인장·동료·엽전은 그대로)", (ctx, p) => {
  const v = vars(ctx.game);
  if (!ctx.events(p.on).length) return;
  healAll(ctx, p.slots as Slot[]);
  (v[V.spawnX] = 0), (v[V.spawnY] = 0);
  ctx.goto(p.home);
});

/** 동료 화면 (멈춤 씬): 칸을 고르면 앞장세우고, 놓아주기는 두 번 눌러야 한다 */
const partyMenu = system(
  { slots: arr(slotParam), lead: arr(ref("event")), release: arr(ref("event")), armed: ref("numberVar"), sure: str(), idle: str() },
  "씬 첫 틱에 armed 를 -1 로. lead[i] 이벤트(i 번째 칸 버튼)에 그 칸을 첫 칸과 맞바꿔 앞장세운다. release[i] 이벤트는 처음이면 armed 를 i 로 하고(그 버튼 글을 sure 로), armed 가 이미 i 면 그 칸의 요괴를 놓아주고 뒤 칸들을 앞으로 당긴다 (동료가 하나뿐이면 놓아주지 않는다). 다른 버튼을 누르면 armed 를 -1 로. button.emit 이 release[i] 인 버튼의 글은 armed 면 sure, 아니면 idle",
  (ctx, p) => {
    const g = ctx.game.vars, slots = p.slots as Slot[];
    const keys = ["sp", "lv", "hp", "xp", "max", "tag"] as const;
    const swap = (a: Slot, b: Slot) => {
      for (const k of keys) [g[a[k]], g[b[k]]] = [g[b[k]], g[a[k]]];
    };
    if (ctx.game.sceneTick === 0) g[p.armed] = -1;
    const filled = slots.filter((s) => g[s.sp]).length;
    for (const ev of ctx.events(...p.lead, ...p.release)) {
      const li = p.lead.indexOf(ev.type), ri = p.release.indexOf(ev.type);
      if (li >= 0) {
        g[p.armed] = -1;
        if (li > 0 && g[slots[li].sp]) swap(slots[0], slots[li]);
      } else if (numVar(g, p.armed) !== ri) g[p.armed] = g[slots[ri].sp] ? ri : -1;
      else {
        g[p.armed] = -1;
        if (filled <= 1) continue;
        for (let k = ri; k < slots.length - 1; k++) swap(slots[k], slots[k + 1]);
        const last = slots[slots.length - 1];
        for (const k of keys) g[last[k]] = k === "sp" || k === "tag" ? "" : 0;
      }
    }
    for (const { t, row } of ctx.rows(C.button)) {
      const i = p.release.indexOf(String(fieldCol(t, "button.emit")?.[row]));
      if (i >= 0) ctx.setField(t.ids[row], F.label.text, !g[slots[i].sp] ? "" : numVar(g, p.armed) === i ? p.sure : p.idle);
    }
  },
);

/** 설정 화면: 소리 크기 */
const settings = system({ volume: ref("event"), volumeStep: num() }, "volume 이벤트마다 volume 을 volumeStep 만큼 올리고 volumeMax 를 넘으면 0 으로. focus 뒤에 둔다", (ctx, p) => {
  const v = vars(ctx.game);
  for (let n = ctx.events(p.volume).length; n > 0; n--) v[V.volume] = v[V.volume] + p.volumeStep > v[V.volumeMax] ? 0 : v[V.volume] + p.volumeStep;
});

/** 대화: 누구와 말하는지(talk)에 따라 대사를 걸고, 첫 동료 고르기·회복·가게·사당지기 도전을 가른다 */
const talk = system(
  {
    lines: dict(entry("dialogues")),
    sign: entry("dialogues"),
    elderAsk: entry("dialogues"),
    elderAccept: entry("dialogues"),
    elderHeal: entry("dialogues"),
    starters: arr(str()),
    gift: ref("var"),
    healers: dict(entry("dialogues")),
    slots: arr(slotParam),
    shop: entry("dialogues"),
    shopThanks: entry("dialogues"),
    shopPoor: entry("dialogues"),
    shopBye: entry("dialogues"),
    wares: arr(obj({ price: num(), gives: ref("numberVar"), amount: num() })),
    keepers: dict(obj({ ask: entry("dialogues"), done: entry("dialogues"), seal: ref("var") })),
    pending: ref("var"),
    choice: ref("event"),
    end: ref("event"),
    buy: emits(),
    cure: emits(),
  },
  "씬 첫 틱: talk(npc.who·sign·locked)에 맞는 대사를 대화창에 걸고 face 그림을 face_<누구>로 (locked 로 시작하는 문 대사는 주인공). 촌장은 quest 가 none 이면 elderAsk(첫 동료 고르기), 아니면 elderHeal(동료 slots 모두의 기운을 max 로, cure). healers 의 사람도 그 대사와 함께 기운을 채운다. keepers 의 사당지기는 인장이 없으면 ask(도전?), 있으면 done. 나머지는 lines[누구] (없으면 sign). " +
    "choice: elderAsk 의 i 번째면 gift 변수를 starters[i](종)로(대화가 끝나면 필드의 encounter 가 첫 만남 battle 을 연다) quest=accepted, elderAccept. shop 의 i 번째는 wares[i] (price 엽전으로 gives + amount, 모자라면 shopPoor), 마지막 다음은 shopBye. 사당지기 ask 의 첫 선택지면 pending 에 그 이름을 적고 대화를 닫는다 (필드의 encounter 가 전투를 연다). end: 대화 씬을 내린다. dialogue 뒤에 둔다",
  (ctx, p) => {
    const v = vars(ctx.game), g = ctx.game.vars;
    const sayBox = (box: number, id: string) => (ctx.setField(box, F.dialogue.id, id), ctx.setField(box, F.dialogue.line, 0));
    const who = v[V.talk];
    if (ctx.game.sceneTick === 0) {
      const k = p.keepers[who];
      let line = p.lines[who] ?? p.sign;
      if (who === "elder") line = v[V.quest] === "none" ? p.elderAsk : p.elderHeal;
      else if (p.healers[who]) line = p.healers[who];
      else if (k) line = g[k.seal] === true ? k.done : k.ask;
      if (line === p.elderHeal || p.healers[who]) healAll(ctx, p.slots as Slot[]), ctx.emit(p.cure, 0);
      for (const { t, row } of ctx.rows(C.dialogue)) sayBox(t.ids[row], line);
      for (const { t, row } of ctx.rows(C.face)) if (core(t).sprite[row] !== "facebox") core(t).sprite[row] = `face_${who.startsWith("locked") ? "hero" : who}`;
    }
    for (const { a } of ctx.events(p.choice)) {
      const box = ctx.get(a);
      if (!box) continue;
      const pick = Number(box.components.dialogue.choice), id = String(box.components.dialogue.id);
      if (id === p.elderAsk) {
        const s = p.starters[pick];
        if (!s) continue;
        g[p.gift] = s;
        v[V.quest] = "accepted";
        sayBox(a, p.elderAccept);
      } else if (id === p.shop) {
        const w = p.wares[pick];
        if (!w) sayBox(a, p.shopBye);
        else if (v[V.coins] < w.price) sayBox(a, p.shopPoor);
        else (v[V.coins] -= w.price), (g[w.gives] = numVar(g, w.gives) + w.amount), ctx.emit(p.buy, a), sayBox(a, p.shopThanks);
      } else if (p.keepers[who] && id === p.keepers[who].ask && pick === 0) {
        g[p.pending] = who;
        ctx.pop();
        return;
      }
    }
    if (ctx.events(p.end).length) ctx.pop();
  },
);

export const systems: SystemRegistry = { arrive, hero: heroSystem, chests, foes, critters, encounter, battle, goals, emotes, doors, newGame, retry, partyMenu, settings, talk };
