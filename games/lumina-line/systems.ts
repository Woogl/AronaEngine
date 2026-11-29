// 루미나 라인 전용 시스템 (게임 규칙): 코스트·카드 내기, 적 AI, 스킬·컷인, 레인 전투, 발사체, 체력 막대, 승패, 메뉴.
// 빌트인·기능 모듈은 game.json systems 의 use 로만 켠다 (조립이 systems.gen.ts 에서 합친다).
import { core, fieldCol, numCol } from "../../engine/sim/ecs.ts";
import { arr, dict, emits, num, obj, opt, ref, str, system } from "../../engine/sim/params.ts";
import { resolvePrefab } from "../../engine/sim/prefabs.ts";
import type { SystemTable } from "../../engine/sim/ecs.ts";
import type { Ctx, GameDef, SystemRegistry } from "../../engine/sim/types.ts";
import { C, F, V, vars } from "./components.gen.ts";

/** 이 테이블에 꼭 있는 숫자 열 (쿼리한 컴포넌트의 필드) */
function nums(t: SystemTable, path: string): NonNullable<ReturnType<typeof numCol>> {
  const c = numCol(t, path);
  if (!c) throw new Error(`숫자 열 없음: ${path}`);
  return c;
}

/** 쓰러지는 중·이긴 뒤처럼 더는 싸우지 않는 상태 */
const OUT = new Set(["die", "win"]);

/** 프리팹에 적힌 숫자 필드 값 (없으면 0) */
function prefabNum(def: GameDef, prefab: string, component: string, field: string): number {
  const v = resolvePrefab(def, prefab)?.components?.[component]?.[field];
  return typeof v === "number" ? v : 0;
}

/** 프리팹 collider 높이의 반: 발 자리(y)에 세우려면 pos.y = 발 - 이 값 */
const halfHeight = (def: GameDef, prefab: string) => (resolvePrefab(def, prefab)?.collider?.h ?? 0) / 2;

/** 싸우는 쪽 하나: 유닛 또는 기지 */
interface Fighter {
  id: number;
  x: number;
  y: number;
  side: number;
  base: boolean;
  hp: number;
  max: number;
}

/** 지금 살아서 싸우는 유닛과 기지 목록 (번호 순) */
function fighters(ctx: Ctx): Fighter[] {
  const out: Fighter[] = [];
  const v = vars(ctx.game);
  for (const { t, row } of ctx.rows(C.base)) {
    const side = nums(t, F.base.side)[row];
    const c = core(t);
    out.push({ id: t.ids[row], x: c.x[row], y: c.y[row], side, base: true, hp: side > 0 ? v[V.baseHp] : v[V.foeHp], max: side > 0 ? v[V.baseMax] : v[V.foeMax] });
  }
  for (const { t, row } of ctx.rows(C.unit)) {
    const id = t.ids[row];
    if (!ctx.alive(id) || OUT.has(String(fieldCol(t, F.fsm.state)?.[row]))) continue;
    const c = core(t);
    out.push({ id, x: c.x[row], y: c.y[row], side: nums(t, F.unit.side)[row], base: false, hp: nums(t, F.unit.hp)[row], max: nums(t, F.unit.max)[row] });
  }
  return out;
}

/** 맞은 쪽 반응을 고르는 값들 (fight·shots 가 함께 쓴다) */
interface HitRules {
  pop: string;
  hurtColor: string;
  dmgColor: string;
  healColor: string;
  baseHit: string;
  down: string;
  dieTicks: number;
  heavy: number;
  knock: number;
}

/** 숫자 글자를 띄운다 (피해·회복) */
function popText(ctx: Ctx, prefab: string, x: number, y: number, text: string, color: string, size: number): void {
  const id = ctx.spawn(prefab, { pos: { x: x + ctx.rng.range(-10, 10), y } });
  ctx.setField(id, F.label.text, text);
  ctx.setField(id, F.label.color, color);
  ctx.setField(id, F.label.size, size);
}

/** 피해 주기: 기지는 vars, 유닛은 hp. 0 이 되면 쓰러짐. heavy 면 (또는 최대 체력의 heavy% 이상) 움찔하고 밀려난다 */
function damage(ctx: Ctx, r: HitRules, id: number, amount: number, heavy: boolean): void {
  const l = ctx.locate(id);
  if (!l || amount <= 0) return;
  const v = vars(ctx.game);
  const c = core(l.t);
  const base = numCol(l.t, F.base.side);
  if (base) {
    const side = base[l.row];
    const dmg = Math.round(amount);
    if (side > 0) v[V.baseHp] = Math.max(0, v[V.baseHp] - dmg);
    else v[V.foeHp] = Math.max(0, v[V.foeHp] - dmg);
    ctx.setField(id, F.flash.ticks, 4);
    popText(ctx, r.pop, c.x[l.row], c.y[l.row] - 90, String(dmg), side > 0 ? r.hurtColor : r.dmgColor, 22);
    ctx.emit(r.baseHit, id);
    return;
  }
  const state = String(fieldCol(l.t, F.fsm.state)?.[l.row]);
  if (OUT.has(state)) return;
  const hp = nums(l.t, F.unit.hp), max = nums(l.t, F.unit.max), side = nums(l.t, F.unit.side)[l.row];
  const guard = nums(l.t, F.status.guard)[l.row] > 0 ? nums(l.t, F.status.guardPct)[l.row] / 100 : 1;
  const dmg = Math.max(1, Math.round(amount * guard));
  hp[l.row] = Math.max(0, hp[l.row] - dmg);
  ctx.setField(id, F.flash.ticks, 5);
  popText(ctx, r.pop, c.x[l.row], c.y[l.row] - 70, String(dmg), side > 0 ? r.hurtColor : r.dmgColor, heavy ? 26 : 19);
  if (hp[l.row] <= 0) {
    ctx.setFsm(id, "die");
    c.vx[l.row] = 0;
    ctx.setField(id, F.lifespan.ticks, r.dieTicks);
    ctx.emit(r.down, id);
    return;
  }
  if (heavy || dmg * 100 >= max[l.row] * r.heavy) {
    if (state !== "skill") ctx.setFsm(id, "hit");
    c.x[l.row] -= side * r.knock * (heavy ? 2 : 1);
  }
}

/** 회복: 최대 체력을 넘지 않게 */
function cure(ctx: Ctx, r: HitRules, id: number, amount: number): void {
  const l = ctx.locate(id);
  if (!l || OUT.has(String(fieldCol(l.t, F.fsm.state)?.[l.row]))) return;
  const hp = nums(l.t, F.unit.hp), max = nums(l.t, F.unit.max);
  if (!hp) return;
  const add = Math.min(Math.round(amount), max[l.row] - hp[l.row]);
  hp[l.row] += add;
  if (add > 0) popText(ctx, r.pop, core(l.t).x[l.row], core(l.t).y[l.row] - 70, `+${add}`, r.healColor, 19);
}

/** 앞쪽(side 방향)에서 가장 가까운 적 (기지는 몸 반 baseHalf 만큼 앞에 있다고 본다). 거리와 함께 */
function nearestFoe(list: Fighter[], x: number, side: number, baseHalf: number): { f: Fighter; dist: number } | undefined {
  let best: { f: Fighter; dist: number } | undefined;
  for (const f of list) {
    if (f.side === side) continue;
    const dist = (f.x - x) * side - (f.base ? baseHalf : 0);
    if (dist < -24) continue;
    if (!best || dist < best.dist) best = { f, dist: Math.max(0, dist) };
  }
  return best;
}

const deal = system(
  {
    cards: arr(obj({ kind: str(), prefab: ref("prefab"), portrait: ref("picture"), icon: ref("picture"), name: str(), cost: num() })),
    keys: arr(ref("action")),
    tap: ref("action"),
    cursor: ref("component"),
    left: ref("action"),
    right: ref("action"),
    confirm: ref("action"),
    x: num("아군이 나오는 x"),
    rows: arr(num("발 자리 y (깊이 줄)")),
    gray: str("못 내는 카드를 물들일 색"),
    grayMix: num(),
    play: emits(),
    deny: emits(),
  },
  "코스트가 costTicks 틱마다 1 씩 (costMax 까지) 차고, keys[i]·tap·cursor 칸(left/right 로 옮기고 confirm)으로 card(slot i) 를 고르면 코스트를 내고 그 카드의 아군을 x 의 깊이 줄 하나에 낸다 (play, a=아군). 모자라면 deny. 낸 칸은 next 카드로 채우고 next 는 손에 없는 카드 중 무작위. 카드 그림·코스트·이름·회색을 매 틱 맞춘다",
  (ctx, p) => {
    const v = vars(ctx.game);
    const cards = ctx.rows(C.card);
    const picks = cards.map(({ t, row }) => nums(t, F.card.pick)[row]);
    const randomOther = (taken: number[]) => {
      const free = p.cards.map((_, i) => i).filter((i) => !taken.includes(i));
      return free[ctx.rng.int(0, free.length - 1)];
    };
    if (picks.some((pk) => pk < 0)) {
      const taken: number[] = [];
      for (const { t, row } of cards) {
        const pk = randomOther(taken);
        nums(t, F.card.pick)[row] = pk;
        nums(t, F.card.slot)[row] = taken.length;
        taken.push(pk);
      }
      v[V.nextCard] = randomOther(taken);
    }
    if (v[V.endT] > 0) return;
    v[V.costT] += 1;
    if (v[V.costT] >= v[V.costTicks]) {
      v[V.costT] = 0;
      v[V.cost] = Math.min(v[V.costMax], v[V.cost] + 1);
    }
    const full = v[V.cost] >= v[V.costMax];
    v[V.gauge] = v[V.cost] * 100 + (full ? 0 : Math.floor((v[V.costT] * 100) / v[V.costTicks]));
    v[V.gaugeMax] = v[V.costMax] * 100;

    let chosen = -1;
    p.keys.forEach((k, i) => {
      if (ctx.pressed.has(k)) chosen = i;
    });
    const pt = ctx.pressed.has(p.tap) ? ctx.pointer : undefined;
    for (const { t, row } of cards) {
      const c = core(t);
      if (pt && Math.abs(pt.x - c.x[row]) <= c.w[row] / 2 + 4 && Math.abs(pt.y - c.y[row]) <= c.h[row] / 2 + 8) chosen = nums(t, F.card.slot)[row];
    }
    // 커서 (키보드·패드): 좌우로 칸을 옮기고 confirm 으로 낸다
    for (const t of ctx.tables(p.cursor)) {
      const slot = nums(t, F.cursor.slot);
      for (let r = 0; r < t.ids.length; r++) {
        if (ctx.pressed.has(p.left)) slot[r] = Math.max(0, slot[r] - 1);
        if (ctx.pressed.has(p.right)) slot[r] = Math.min(cards.length - 1, slot[r] + 1);
        if (ctx.pressed.has(p.confirm)) chosen = slot[r];
        const at = cards.find(({ t: ct, row }) => nums(ct, F.card.slot)[row] === slot[r]);
        if (at) core(t).x[r] = core(at.t).x[at.row];
      }
    }
    for (const { t, row } of cards) {
      if (nums(t, F.card.slot)[row] !== chosen) continue;
      const card = p.cards[nums(t, F.card.pick)[row]];
      if (v[V.cost] < card.cost) {
        ctx.emit(p.deny);
        break;
      }
      v[V.cost] -= card.cost;
      const feet = p.rows[ctx.rng.int(0, p.rows.length - 1)];
      const id = ctx.spawn(card.prefab, { pos: { x: p.x, y: feet - halfHeight(ctx.def, card.prefab) } });
      ctx.emit(p.play, id);
      const inHand = cards.map((q) => nums(q.t, F.card.pick)[q.row]);
      nums(t, F.card.pick)[row] = v[V.nextCard];
      inHand[cards.findIndex((q) => q.t === t && q.row === row)] = v[V.nextCard];
      v[V.nextCard] = randomOther(inHand);
      break;
    }
    // 그림·글
    const slotOf = new Map<number, number>();
    for (const { t, row } of cards) {
      const c = core(t);
      const card = p.cards[nums(t, F.card.pick)[row]];
      const slot = nums(t, F.card.slot)[row];
      slotOf.set(slot, nums(t, F.card.pick)[row]);
      c.sprite[row] = card.portrait;
      const ok = v[V.cost] >= card.cost;
      fieldCol(t, F.look.tint)![row] = p.gray;
      nums(t, F.look.mix)[row] = ok ? 0 : p.grayMix;
    }
    const gems = ctx.rows(C.card_gem), names = ctx.rows(C.card_name);
    gems.forEach(({ t, row }, i) => {
      const pick = slotOf.get(i);
      if (pick !== undefined) fieldCol(t, F.label.text)![row] = String(p.cards[pick].cost);
    });
    names.forEach(({ t, row }, i) => {
      const pick = slotOf.get(i);
      if (pick !== undefined) fieldCol(t, F.label.text)![row] = p.cards[pick].name;
    });
    for (const t of ctx.tables(C.next_card)) for (let r = 0; r < t.ids.length; r++) core(t).sprite[r] = p.cards[v[V.nextCard]].icon;
  },
  { pointer: true },
);

const foeAi = system(
  {
    foes: arr(obj({ kind: str(), prefab: ref("prefab"), cost: num() })),
    boss: ref("prefab"),
    bossAt: num("그림자 기지 체력이 이 % 이하가 되면 보스가 나온다 (vars.boss 인 스테이지만)"),
    x: num(),
    rows: arr(num()),
    maxCost: num(),
    bossEvent: emits(),
  },
  "그림자 쪽 AI: foeDelay 틱 기다린 뒤 foeRate 틱마다 코스트 1 (maxCost 까지). foeKinds(쉼표 목록) 중 무작위로 고른 카드를 코스트가 차면 낸다. 체력·공격은 foeLevel% 로 키운다. boss 인 스테이지는 기지 체력이 bossAt% 이하일 때 보스를 한 번 낸다",
  (ctx, p) => {
    const v = vars(ctx.game);
    if (v[V.endT] > 0) return;
    if (v[V.foeDelay] > 0) {
      v[V.foeDelay] -= 1;
      return;
    }
    const level = v[V.foeLevel];
    const spawn = (prefab: string, feet: number) => {
      const id = ctx.spawn(prefab, { pos: { x: p.x, y: feet - halfHeight(ctx.def, prefab) } });
      const hp = Math.round((prefabNum(ctx.def, prefab, C.unit, "hp") * level) / 100);
      ctx.setField(id, F.unit.hp, hp);
      ctx.setField(id, F.unit.max, hp);
      ctx.setField(id, F.unit.mult, level);
      return id;
    };
    if (v[V.boss] && !v[V.bossOut] && v[V.foeHp] * 100 <= v[V.foeMax] * p.bossAt) {
      v[V.bossOut] = true;
      ctx.emit(p.bossEvent, spawn(p.boss, p.rows[Math.floor(p.rows.length / 2)]));
    }
    if (ctx.game.sceneTick % Math.max(1, v[V.foeRate]) === 0) v[V.foeCost] = Math.min(p.maxCost, v[V.foeCost] + 1);
    const kinds = v[V.foeKinds].split(",");
    const roster = p.foes.filter((f) => kinds.includes(f.kind));
    if (roster.length === 0) return;
    if (v[V.foeWant] < 0 || v[V.foeWant] >= roster.length) v[V.foeWant] = ctx.rng.int(0, roster.length - 1);
    const want = roster[v[V.foeWant]];
    if (v[V.foeCost] < want.cost) return;
    v[V.foeCost] -= want.cost;
    spawn(want.prefab, p.rows[ctx.rng.int(0, p.rows.length - 1)]);
    v[V.foeWant] = ctx.rng.int(0, roster.length - 1);
  },
);

const skills = system(
  {
    keys: arr(ref("action")),
    tap: ref("action"),
    cut: ref("scene"),
    empty: ref("picture"),
    foeNeed: num("그림자 쪽은 need 의 이 % 만큼 모아야 스킬을 쓴다"),
    icons: dict(ref("picture")),
    skill: emits(),
    ready: emits(),
  },
  "유닛의 스킬 게이지(unit.charge)가 매 틱 1 씩 찬다. 아군이 need 에 닿으면 ready, 다 찬 아군을 번호 순으로 dock 칸(slot)에 보여 주고 keys[i]·tap 으로 고르면 그 아군이 스킬 자세(fsm skill)로 들어가며 컷인 씬(cut)을 올린다. 그림자 쪽은 다 차고 앞에 적이 있으면 바로 쓴다",
  (ctx, p) => {
    const v = vars(ctx.game);
    if (v[V.endT] > 0) return;
    const ready: number[] = [];
    const list = fighters(ctx);
    for (const { t, row } of ctx.rows(C.unit)) {
      const id = t.ids[row];
      const state = String(fieldCol(t, F.fsm.state)?.[row]);
      if (!ctx.alive(id) || OUT.has(state) || state === "skill") continue;
      const charge = nums(t, F.unit.charge), need = nums(t, F.unit.need)[row], side = nums(t, F.unit.side)[row];
      const goal = side > 0 ? need : (need * p.foeNeed) / 100;
      if (charge[row] < goal) {
        charge[row] += 1;
        if (charge[row] >= goal && side > 0) ctx.emit(p.ready, id);
        continue;
      }
      if (side > 0) {
        ready.push(id);
        continue;
      }
      const near = nearestFoe(list, core(t).x[row], side, 0);
      if (near && near.dist <= Math.max(nums(t, F.unit.range)[row], nums(t, F.unit.reach)[row])) {
        charge[row] = 0;
        ctx.setFsm(id, "skill");
        core(t).vx[row] = 0;
      }
    }
    let fire = -1;
    p.keys.forEach((k, i) => {
      if (ctx.pressed.has(k)) fire = i;
    });
    const pt = ctx.pressed.has(p.tap) ? ctx.pointer : undefined;
    for (const [slot, { t, row }] of ctx.rows(C.dock).entries()) {
      const c = core(t);
      nums(t, F.dock.slot)[row] = slot;
      const id = ready[slot] ?? 0;
      nums(t, F.dock.unit)[row] = id;
      const kind = id ? String(ctx.get(id)?.components.unit?.kind ?? "") : "";
      c.sprite[row] = id ? (p.icons[kind] ?? p.empty) : p.empty;
      if (pt && Math.abs(pt.x - c.x[row]) <= c.w[row] / 2 + 6 && Math.abs(pt.y - c.y[row]) <= c.h[row] / 2 + 6) fire = slot;
      if (fire !== slot || !id) continue;
      const l = ctx.locate(id);
      if (!l) continue;
      nums(l.t, F.unit.charge)[l.row] = 0;
      core(l.t).vx[l.row] = 0;
      ctx.setFsm(id, "skill");
      v[V.cutKind] = kind;
      ctx.emit(p.skill, id);
      ctx.push(p.cut);
      fire = -1;
    }
  },
  { pointer: true },
);

const fight = system(
  {
    attackTicks: num("공격 그림 길이 (틱)"),
    skillTicks: num(),
    skillImpact: num("스킬 그림에서 효과가 나는 틱"),
    hitTicks: num(),
    dieTicks: num(),
    hasteRate: num("응원 중 공격 간격 %"),
    heavy: num("최대 체력의 이 % 이상 한 번에 맞으면 움찔"),
    knock: num("움찔할 때 밀려나는 px"),
    hurtColor: str(),
    dmgColor: str(),
    healColor: str(),
    injured: num("치유 유닛이 고칠 대상: 체력이 이 % 아래인 아군"),
    baseHalf: num(),
    baseShot: obj({ ally: ref("prefab"), foe: ref("prefab"), every: num(), range: num(), dmg: num(), feet: num() }),
    pop: ref("prefab"),
    shotOffset: num(),
    shotLift: num("발사체가 나가는 높이 (발에서)"),
    fire: emits(),
    cast: emits(),
    strike: emits(),
    hit: emits(),
    boom: emits(),
    heal: emits(),
    down: emits(),
    baseHit: emits(),
    guard: emits(),
    song: emits(),
    stun: emits(),
  },
  "레인 전투: 유닛은 앞의 가장 가까운 적(유닛·기지)이 사거리 안이면 멈춰 every 틱마다 공격(근접은 바로 피해, 원거리는 shot 프리팹), 아니면 앞으로 걷는다. 치유 유닛은 다친 아군을 먼저 고친다. 스킬 자세는 skillImpact 틱에 unit.skill 효과를 낸다. 기지도 가까운 적에게 쏜다",
  (ctx, p) => {
    const v = vars(ctx.game);
    if (v[V.endT] > 0) {
      for (const t of ctx.tables(C.unit)) for (let r = 0; r < t.ids.length; r++) core(t).vx[r] = 0;
      return;
    }
    const rules: HitRules = p;
    const list = fighters(ctx);
    const fx = (side: number) => (f: Fighter) => f.side !== side;
    // 기지 방어 사격
    for (const { t, row } of ctx.rows(C.base)) {
      const cool = nums(t, F.base.cool), side = nums(t, F.base.side)[row];
      if (cool[row] > 0) {
        cool[row] -= 1;
        continue;
      }
      const near = nearestFoe(list, core(t).x[row], side, 0);
      if (!near || near.f.base || near.dist > p.baseShot.range) continue;
      cool[row] = p.baseShot.every;
      const prefab = side > 0 ? p.baseShot.ally : p.baseShot.foe;
      const id = ctx.spawn(prefab, { pos: { x: core(t).x[row] + side * 20, y: p.baseShot.feet - 110 } });
      ctx.setField(id, F.shot.target, near.f.id);
      ctx.setField(id, F.shot.dmg, side > 0 ? p.baseShot.dmg : (p.baseShot.dmg * v[V.foeLevel]) / 100);
      ctx.setField(id, F.shot.side, side);
      ctx.emit(p.fire, t.ids[row]);
    }
    for (const { t, row } of ctx.rows(C.unit)) {
      const id = t.ids[row];
      if (!ctx.alive(id)) continue;
      const c = core(t);
      const state = String(fieldCol(t, F.fsm.state)?.[row]);
      if (OUT.has(state)) {
        c.vx[row] = 0;
        continue;
      }
      const ticks = nums(t, F.fsm.ticks)[row];
      const u = {
        side: nums(t, F.unit.side)[row],
        atk: (nums(t, F.unit.atk)[row] * nums(t, F.unit.mult)[row]) / 100,
        range: nums(t, F.unit.range)[row],
        heal: nums(t, F.unit.heal)[row],
        shot: String(fieldCol(t, F.unit.shot)?.[row]),
        splash: nums(t, F.unit.splash)[row],
      };
      const cool = nums(t, F.unit.cool);
      if (cool[row] > 0) cool[row] -= 1;
      if (state === "skill") {
        // 스킬 자세는 기절로 끊기지 않는다 (게이지를 이미 썼다)
        c.vx[row] = 0;
        if (ticks === p.skillImpact) castSkill(ctx, p, rules, list, id, t, row, u.atk);
        if (ticks >= p.skillTicks) ctx.setFsm(id, "idle");
        continue;
      }
      if (nums(t, F.status.stun)[row] > 0) {
        c.vx[row] = 0;
        ctx.setFsm(id, "hit");
        continue;
      }
      if (state === "hit") {
        c.vx[row] = 0;
        if (ticks >= p.hitTicks) ctx.setFsm(id, "idle");
        continue;
      }
      if (state === "attack") {
        c.vx[row] = 0;
        if (ticks === nums(t, F.unit.impact)[row]) {
          const target = nums(t, F.unit.target)[row];
          const healing = u.heal > 0 && list.some((f) => f.id === target && f.side === u.side);
          if (!ctx.alive(target)) {
            /* 대상이 먼저 쓰러졌다: 헛손질 */
          } else if (u.shot) {
            const sid = ctx.spawn(u.shot, { pos: { x: c.x[row] + u.side * p.shotOffset, y: c.y[row] + c.h[row] / 2 - p.shotLift } });
            ctx.setField(sid, F.shot.target, target);
            ctx.setField(sid, healing ? F.shot.heal : F.shot.dmg, healing ? u.heal : u.atk);
            ctx.setField(sid, F.shot.splash, healing ? 0 : u.splash);
            ctx.setField(sid, F.shot.side, u.side);
            ctx.emit(healing || u.splash > 0 || u.shot === "heart" ? p.cast : p.fire, id);
          } else {
            damage(ctx, rules, target, u.atk, false);
            ctx.emit(p.strike, target, id);
          }
        }
        if (ticks >= p.attackTicks) ctx.setFsm(id, "idle");
        continue;
      }
      // 걷기·서기: 대상 고르기
      let target = 0;
      if (u.heal > 0) {
        let worst = p.injured / 100;
        for (const f of list) {
          if (f.side !== u.side || f.base || Math.abs(f.x - c.x[row]) > u.range) continue;
          const ratio = f.hp / f.max;
          if (ratio < worst) (worst = ratio), (target = f.id);
        }
      }
      if (!target) {
        const near = nearestFoe(list.filter(fx(u.side)), c.x[row], u.side, p.baseHalf);
        if (near && near.dist <= u.range) target = near.f.id;
      }
      if (!target) {
        c.vx[row] = u.side * nums(t, F.unit.speed)[row];
        ctx.setFsm(id, "walk");
        continue;
      }
      c.vx[row] = 0;
      if (cool[row] > 0) {
        ctx.setFsm(id, "idle");
        continue;
      }
      const haste = nums(t, F.status.haste)[row] > 0 ? p.hasteRate / 100 : 1;
      cool[row] = Math.round(nums(t, F.unit.every)[row] * haste);
      nums(t, F.unit.target)[row] = target;
      ctx.setFsm(id, "attack");
    }
  },
);

/** 스킬 효과 (unit.skill 마다). 수치는 unit 의 power·reach·secs */
function castSkill(
  ctx: Ctx,
  p: { fire: string; cast: string; strike: string; heal: string; guard: string; song: string; stun: string; boom: string; pop: string; healColor: string },
  rules: HitRules,
  list: Fighter[],
  id: number,
  t: SystemTable,
  row: number,
  atk: number,
): void {
  const c = core(t);
  const side = nums(t, F.unit.side)[row];
  const power = nums(t, F.unit.power)[row], reach = nums(t, F.unit.reach)[row], secs = nums(t, F.unit.secs)[row];
  const x = c.x[row];
  const foes = list.filter((f) => f.side !== side);
  const friends = list.filter((f) => f.side === side && !f.base);
  const ahead = (f: Fighter, from: number, dist: number) => (f.x - from) * side >= -30 && (f.x - from) * side <= dist;
  const kind = String(fieldCol(t, F.unit.skill)?.[row]);
  const hitAll = (targets: Fighter[], mult: number, ev: string) => {
    for (const f of targets) {
      damage(ctx, rules, f.id, (atk * mult) / 100, !f.base);
      ctx.emit(ev, f.id);
    }
  };
  switch (kind) {
    case "blade":
    case "pierce":
      hitAll(
        foes.filter((f) => ahead(f, x, reach)),
        power,
        p.strike,
      );
      break;
    case "rush": {
      const near = nearestFoe(foes, x, side, 44);
      if (near && near.dist <= reach + 60) {
        c.x[row] += side * Math.min(near.dist, 60);
        hitAll([near.f], power, p.strike);
      }
      break;
    }
    case "heal":
      for (const f of friends) {
        cure(ctx, rules, f.id, (f.max * power) / 100);
        ctx.emit(p.heal, f.id);
      }
      break;
    case "song":
      for (const f of friends) {
        ctx.setField(f.id, F.status.haste, secs);
        cure(ctx, rules, f.id, (f.max * power) / 100);
        ctx.emit(p.song, f.id);
      }
      break;
    case "guard":
      for (const f of friends) {
        ctx.setField(f.id, F.status.guard, secs);
        ctx.setField(f.id, F.status.guardPct, power);
        ctx.emit(p.guard, f.id);
      }
      break;
    case "barrage": {
      const near = nearestFoe(foes, x, side, 44);
      if (!near) break;
      for (const dx of [-reach, 0, reach]) {
        const at = near.f.x + dx * side;
        hitAll(
          foes.filter((f) => Math.abs(f.x - at) <= reach / 2 + (f.base ? 44 : 0)),
          power,
          p.boom,
        );
      }
      break;
    }
    case "void":
    case "queen": {
      const near = nearestFoe(foes, x, side, 44);
      if (!near) break;
      const center = near.f.x;
      const caught = foes.filter((f) => Math.abs(f.x - center) <= reach || (kind === "queen" && ahead(f, x, reach)));
      hitAll(caught, power, p.boom);
      for (const f of caught) if (!f.base) ctx.setField(f.id, F.status.stun, secs);
      for (const f of caught) ctx.emit(p.stun, f.id);
      break;
    }
  }
  ctx.emit(p.cast, id);
}

const shots = system(
  {
    hurtColor: str(),
    dmgColor: str(),
    healColor: str(),
    pop: ref("prefab"),
    baseHalf: num(),
    hit: emits(),
    boom: emits(),
    heal: emits(),
    baseHit: emits(),
    down: emits(),
    dieTicks: num(),
    heavy: num(),
    knock: num(),
    hitTicks: num(),
  },
  "발사체(shot)를 대상 쪽으로 날린다. 대상에 닿으면 피해(splash 가 있으면 그 반경의 적 모두, boom)나 회복(heal)을 주고 사라진다. 대상이 먼저 쓰러지면 마지막 자리까지 날아가 터진다",
  (ctx, p) => {
    const list = fighters(ctx);
    for (const { t, row } of ctx.rows(C.shot)) {
      const id = t.ids[row];
      if (!ctx.alive(id)) continue;
      const c = core(t);
      const target = nums(t, F.shot.target)[row];
      const tx = nums(t, F.shot.tx), ty = nums(t, F.shot.ty);
      const tl = ctx.locate(target);
      if (tl) {
        tx[row] = core(tl.t).x[tl.row];
        ty[row] = core(tl.t).y[tl.row] - (numCol(tl.t, F.base.side) ? 30 : 10);
      }
      const dx = tx[row] - c.x[row], dy = ty[row] - c.y[row];
      const dist = Math.sqrt(dx * dx + dy * dy);
      const speed = nums(t, F.shot.speed)[row];
      if (dist > speed * ctx.dt + 10) {
        c.vx[row] = (dx / dist) * speed;
        c.vy[row] = (dy / dist) * speed;
        continue;
      }
      const side = nums(t, F.shot.side)[row], splash = nums(t, F.shot.splash)[row];
      const heal = nums(t, F.shot.heal)[row], dmg = nums(t, F.shot.dmg)[row];
      if (heal > 0) {
        cure(ctx, p, target, heal);
        ctx.emit(p.heal, target);
      } else if (splash > 0) {
        for (const f of list) if (f.side !== side && Math.abs(f.x - tx[row]) <= splash + (f.base ? p.baseHalf : 0)) damage(ctx, p, f.id, dmg, false);
        ctx.emit(p.boom, id);
      } else if (tl) {
        damage(ctx, p, target, dmg, false);
        ctx.emit(p.hit, target);
      }
      ctx.destroy(id); // 터짐 이벤트(boom)가 발사체 자리를 쓰므로 맨 뒤에 지운다
    }
  },
);

const bars = system(
  { w: num("가득 찬 막대 너비"), ally: str(), foe: str() },
  "유닛 머리 위 체력 막대 (hpbar.fill 인 자식): 너비를 hp/max 비율로, 왼쪽에 붙여 줄이고 색은 편마다",
  (ctx, p) => {
    for (const t of ctx.tables(C.hpbar)) {
      const fill = fieldCol(t, F.hpbar.fill), owner = nums(t, F.parent.id), ox = nums(t, F.parent.ox);
      const c = core(t);
      for (let r = 0; r < t.ids.length; r++) {
        const o = ctx.locate(owner[r]);
        const hp = o && numCol(o.t, F.unit.hp);
        if (!o || !hp) continue;
        const dead = OUT.has(String(fieldCol(o.t, F.fsm.state)?.[o.row]));
        if (!fill?.[r]) {
          c.color[r] = dead ? "#0000" : "#2a1f3acc";
          continue;
        }
        const w = dead ? 0 : Math.max(0, Math.round((p.w * hp[o.row]) / Math.max(1, nums(o.t, F.unit.max)[o.row])));
        c.w[r] = Math.max(1, w);
        ox[r] = -(p.w - w) / 2;
        c.color[r] = dead || w === 0 ? "#0000" : nums(o.t, F.unit.side)[o.row] > 0 ? p.ally : p.foe;
      }
    }
  },
);

const ending = system(
  { won: ref("scene"), lost: ref("scene"), victory: emits(), defeat: emits(), boom: emits(), after: num("끝난 뒤 결과 화면까지 틱"), every: num(), dieTicks: num() },
  "그림자 기지 체력이 0 이 되면 승리(victory): 적이 모두 쓰러지고 아군은 승리 자세, 기지에서 폭발이 이어진 뒤 won 씬 (cleared 기록). 우리 기지가 0 이면 패배(defeat) 뒤 lost 씬",
  (ctx, p) => {
    const v = vars(ctx.game);
    if (v[V.endT] === 0) {
      const win = v[V.foeHp] <= 0, lose = v[V.baseHp] <= 0;
      if (!win && !lose) return;
      v[V.endT] = 1;
      for (const { t, row } of ctx.rows(C.unit)) {
        const id = t.ids[row];
        if (!ctx.alive(id) || OUT.has(String(fieldCol(t, F.fsm.state)?.[row]))) continue;
        const mine = nums(t, F.unit.side)[row] > 0;
        if (mine === win) ctx.setFsm(id, "win");
        else {
          ctx.setFsm(id, "die");
          ctx.setField(id, F.lifespan.ticks, p.dieTicks);
        }
      }
      if (win) v[V.cleared] = Math.max(v[V.cleared], v[V.stage]);
      ctx.emit(win ? p.victory : p.defeat);
      return;
    }
    v[V.endT] += 1;
    const won = v[V.foeHp] <= 0;
    if (v[V.endT] % p.every === 0 && v[V.endT] < p.after - 30) {
      for (const { t, row } of ctx.rows(C.base)) if ((nums(t, F.base.side)[row] > 0) !== won) ctx.emit(p.boom, t.ids[row]);
    }
    if (v[V.endT] >= p.after) ctx.goto(won ? p.won : p.lost);
  },
);

const cutin = system(
  {
    girl: ref("component"),
    name: ref("component"),
    skill: ref("component"),
    from: num(),
    to: num(),
    textFrom: num(),
    textTo: num(),
    slide: num("미끄러져 들어오는 틱"),
    hold: num("컷인 전체 틱: 지나면 내린다"),
    cuts: dict(obj({ picture: ref("picture"), name: str(), skill: str() })),
  },
  "스킬 컷인 (올린 씬): cutKind 소녀의 큰 그림이 왼쪽에서, 이름·스킬 이름이 오른쪽에서 미끄러져 들어오고 hold 틱 뒤 씬을 내린다 (그동안 전투는 멈춘다)",
  (ctx, p) => {
    const cut = p.cuts[vars(ctx.game)[V.cutKind]];
    const tick = ctx.game.sceneTick;
    const k = Math.min(1, tick / p.slide);
    const ease = 1 - (1 - k) * (1 - k) * (1 - k);
    const drift = tick > p.slide ? (tick - p.slide) * 0.4 : 0;
    for (const t of ctx.tables(p.girl)) for (let r = 0; r < t.ids.length; r++) {
      core(t).x[r] = p.from + (p.to - p.from) * ease + drift;
      if (cut) core(t).sprite[r] = cut.picture;
    }
    for (const [tag, text] of [
      [p.name, cut?.name ?? ""],
      [p.skill, cut?.skill ?? ""],
    ] as const) {
      for (const t of ctx.tables(tag)) for (let r = 0; r < t.ids.length; r++) {
        core(t).x[r] = p.textFrom + (p.textTo - p.textFrom) * ease - drift;
        fieldCol(t, F.label.text)![r] = text;
      }
    }
    if (tick >= p.hold) ctx.pop();
  },
);

const menu = system(
  { pick: opt(ref("event")), next: opt(ref("event")), retry: opt(ref("event")), sortie: opt(ref("event")), btn: ref("component"), stages: arr(ref("scene")), deny: emits() },
  "스테이지 고르기: pick 이벤트의 버튼(stage_btn.n)이 열린 스테이지(cleared + 1 이하)면 그 씬으로, 아니면 deny. next 는 다음 스테이지(마지막이면 그대로), retry 는 지금 스테이지, sortie 는 아직 못 깬 첫 스테이지 (모두 깼으면 마지막). 잠긴 버튼은 흐리게",
  (ctx, p) => {
    const v = vars(ctx.game);
    for (const t of ctx.tables(p.btn)) {
      const n = nums(t, F.stage_btn.n);
      const alpha = numCol(t, F.look.alpha);
      for (let r = 0; r < t.ids.length; r++) if (alpha) alpha[r] = n[r] <= v[V.cleared] + 1 ? 1 : 0.45;
    }
    for (const e of p.pick ? ctx.events(p.pick) : []) {
      const n = Number(ctx.get(e.a)?.components.stage_btn?.n ?? 0);
      if (n >= 1 && n <= v[V.cleared] + 1 && n <= p.stages.length) ctx.goto(p.stages[n - 1]);
      else ctx.emit(p.deny);
    }
    if (p.next && ctx.events(p.next).length) ctx.goto(p.stages[Math.min(p.stages.length, v[V.stage] + 1) - 1]);
    if (p.sortie && ctx.events(p.sortie).length) ctx.goto(p.stages[Math.min(p.stages.length, v[V.cleared] + 1) - 1]);
    if (p.retry && ctx.events(p.retry).length) ctx.goto(p.stages[Math.max(1, v[V.stage]) - 1]);
  },
);

export const systems: SystemRegistry = { deal, foeAi, skills, fight, shots, bars, ending, cutin, menu };
