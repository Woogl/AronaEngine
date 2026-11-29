// 바스티온 라인 전용 시스템 (게임 규칙). 빌트인·기능 모듈은 game.json systems 의 use 로만 켠다 (조립이 systems.gen.ts 에서 합친다).
import { core, numCol } from "../../engine/sim/ecs.ts";
import { angleOf, cosSin } from "../../engine/sim/math.ts";
import { arr, emits, num, obj, opt, ref, system, tags } from "../../engine/sim/params.ts";
import { resolvePrefab } from "../../engine/sim/prefabs.ts";
import { tileAt } from "../../engine/sim/tilemap.ts";
import type { Ctx, GameDef, SystemRegistry } from "../../engine/sim/types.ts";
import { numVar } from "../../engine/sim/vars.ts";
import { C, F, V, vars } from "./components.gen.ts";

/** 타일 표시 (game.json tilemap legend 의 tags): 지을 수 있는 풀밭·적이 걷는 길·적이 나오는 문·기지·위아래 UI 띠 */
const TILE = { build: "build", path: "path", spawn: "spawn", base: "base", bar: "bar" } as const;

const tileSize = (def: GameDef) => def.tilemap?.tileSize ?? 1;
const tagged = (def: GameDef, tx: number, ty: number, tag: string) => tileAt(def, tx, ty).tags?.includes(tag) ?? false;
const center = (def: GameDef, t: number) => t * tileSize(def) + tileSize(def) / 2;

/** tag 가 붙은 첫 타일의 칸 좌표 */
function findTile(def: GameDef, tag: string): [number, number] | undefined {
  const rows = def.tilemap?.rows ?? [];
  for (let ty = 0; ty < rows.length; ty++) for (let tx = 0; tx < rows[ty].length; tx++) if (tagged(def, tx, ty, tag)) return [tx, ty];
  return undefined;
}

/** 프리팹에 적힌 숫자 필드 값 (없으면 0) */
function prefabNum(def: GameDef, prefab: string, component: string, field: string): number {
  const v = resolvePrefab(def, prefab)?.components?.[component]?.[field];
  return typeof v === "number" ? v : 0;
}

const pick = system(
  { keys: arr(ref("action")), swap: ref("action"), tap: ref("action"), card: ref("component"), mark: ref("component"), event: emits() },
  "지을 타워 고르기: keys[i] 를 누르거나 tap 으로 card 엔티티(card.index)를 누르면 vars.pick = 그 번호, swap 은 다음 번호. 바뀌면 event. mark 엔티티를 고른 card 자리에 둔다",
  (ctx, p) => {
    const v = vars(ctx.game);
    let now = v[V.pick];
    p.keys.forEach((k, i) => {
      if (ctx.pressed.has(k)) now = i;
    });
    if (ctx.pressed.has(p.swap)) now = (now + 1) % p.keys.length;
    const pt = ctx.pressed.has(p.tap) ? ctx.pointer : undefined;
    let mx = 0, my = 0, found = false;
    for (let pass = 0; pass < 2; pass++) {
      for (const t of ctx.tables(p.card)) {
        const c = core(t), index = numCol(t, F.card.index);
        if (!index) continue;
        for (let r = 0; r < t.ids.length; r++) {
          if (pass === 0 && pt && Math.abs(pt.x - c.x[r]) <= c.w[r] / 2 && Math.abs(pt.y - c.y[r]) <= c.h[r] / 2) now = index[r];
          if (pass === 1 && index[r] === now) (mx = c.x[r]), (my = c.y[r]), (found = true);
        }
      }
    }
    if (now !== v[V.pick]) {
      v[V.pick] = now;
      ctx.emit(p.event);
    }
    if (!found) return;
    for (const t of ctx.tables(p.mark)) {
      const c = core(t);
      for (let r = 0; r < t.ids.length; r++) (c.x[r] = mx), (c.y[r] = my);
    }
  },
  { pointer: true },
);

const command = system(
  {
    tag: tags(),
    action: ref("action"),
    tap: ref("action"),
    towers: arr(obj({ prefab: ref("prefab"), cost: ref("numberVar") })),
    tower: ref("component"),
    ring: ref("component"),
    ringRadius: num(),
    ok: ref("picture"),
    no: ref("picture"),
    idle: ref("picture"),
    builtEvent: emits(),
    denyEvent: emits(),
  },
  "커서(tag)와 짓기: 포인터가 움직이거나 tap 을 누르면 그 칸으로, 방향 액션을 새로 누르면 한 칸 옮긴다 (UI 띠로는 안 감). action 을 누르거나 tap 으로 들판을 누르면 " +
    "towers[vars.pick] 을 커서 칸에 짓고 cost 변수만큼 money 를 줄인다 (builtEvent). 풀밭이 아니거나 tower 가 이미 있거나 돈이 모자라면 denyEvent. " +
    "커서 그림은 지을 수 있으면 ok, 타워가 이미 있는 칸이면 idle(타워를 가리지 않는 테두리), 그 밖에는 no, ring 엔티티는 커서 자리에 고른 타워의 tower.range 크기로 (ring 그림 반지름 ringRadius)",
  (ctx, p) => {
    const def = ctx.def, ts = tileSize(def), v = vars(ctx.game);
    const choice = p.towers[v[V.pick]] ?? p.towers[0];
    const cost = numVar(ctx.game.vars, choice.cost);
    const onField = (tx: number, ty: number) => tx >= 0 && ty >= 0 && tx * ts < def.world.width && ty * ts < def.world.height && !tagged(def, tx, ty, TILE.bar);
    const occupied = (x: number, y: number) => ctx.tables(p.tower).some((t) => t.ids.some((_, r) => Math.abs(core(t).x[r] - x) < ts / 2 && Math.abs(core(t).y[r] - y) < ts / 2));
    let cx = 0, cy = 0, seen = false;
    for (const t of ctx.tables(p.tag, C.cursor)) {
      const c = core(t), ptrX = numCol(t, F.cursor.ptrX), ptrY = numCol(t, F.cursor.ptrY);
      if (!ptrX || !ptrY) continue;
      for (let r = 0; r < t.ids.length; r++) {
        let tx = Math.floor(c.x[r] / ts), ty = Math.floor(c.y[r] / ts);
        let tapped = false;
        const pt = ctx.pointer;
        if (pt) {
          const px = Math.floor(pt.x / ts), py = Math.floor(pt.y / ts);
          const press = ctx.pressed.has(p.tap);
          if (onField(px, py) && (press || pt.x !== ptrX[r] || pt.y !== ptrY[r])) (tx = px), (ty = py), (tapped = press);
          (ptrX[r] = pt.x), (ptrY[r] = pt.y);
        }
        const dx = (ctx.pressed.has("right") ? 1 : 0) - (ctx.pressed.has("left") ? 1 : 0);
        const dy = (ctx.pressed.has("down") ? 1 : 0) - (ctx.pressed.has("up") ? 1 : 0);
        if (onField(tx + dx, ty)) tx += dx;
        if (onField(tx, ty + dy)) ty += dy;
        const x = center(def, tx), y = center(def, ty);
        (c.x[r] = x), (c.y[r] = y), (cx = x), (cy = y), (seen = true);
        const taken = occupied(x, y);
        const can = tagged(def, tx, ty, TILE.build) && !taken && v[V.money] >= cost;
        c.sprite[r] = can ? p.ok : taken ? p.idle : p.no;
        if (!tapped && !ctx.pressed.has(p.action)) continue;
        if (can) {
          v[V.money] -= cost;
          ctx.spawn(choice.prefab, { pos: { x, y } });
          ctx.emit(p.builtEvent, t.ids[r]);
          c.sprite[r] = p.idle;
        } else ctx.emit(p.denyEvent, t.ids[r]);
      }
    }
    if (!seen) return;
    const range = prefabNum(def, choice.prefab, C.tower, "range");
    for (const t of ctx.tables(p.ring)) {
      const c = core(t), scale = numCol(t, F.look.scale);
      for (let r = 0; r < t.ids.length; r++) {
        (c.x[r] = cx), (c.y[r] = cy);
        if (scale) scale[r] = range / p.ringRadius;
      }
    }
  },
  { pointer: true },
);

const skip = system(
  { button: ref("component"), action: ref("action"), tap: ref("action"), goldPerSecond: num(), gold: ref("var"), event: emits() },
  "웨이브 바로 시작: 쉬는 중(vars.rest > 0)에는 button 엔티티가 보이고 gold 변수 = 남은 초(올림) × goldPerSecond. action 을 누르거나 tap 으로 button 을 누르면 " +
    "money + gold 를 받고 다음 틱이 아니라 이번 틱에 웨이브가 시작되게 rest 를 1 로 둔다 (event). 쉬지 않을 때는 button 이 안 보이고 눌리지 않는다",
  (ctx, p) => {
    const v = vars(ctx.game);
    const resting = v[V.rest] > 0;
    const gold = resting ? Math.ceil(v[V.rest] / ctx.def.tickRate) * p.goldPerSecond : 0;
    ctx.game.vars[p.gold] = gold;
    const pt = ctx.pressed.has(p.tap) ? ctx.pointer : undefined;
    let hit = ctx.pressed.has(p.action);
    for (const t of ctx.tables(p.button)) {
      const c = core(t), alpha = numCol(t, F.look.alpha);
      if (!alpha) continue;
      for (let r = 0; r < t.ids.length; r++) {
        alpha[r] = resting ? 1 : 0;
        if (pt && Math.abs(pt.x - c.x[r]) <= c.w[r] / 2 && Math.abs(pt.y - c.y[r]) <= c.h[r] / 2) hit = true;
      }
    }
    if (!resting || !hit) return;
    v[V.money] += gold;
    v[V.rest] = 1;
    ctx.emit(p.event);
  },
  { pointer: true },
);

const waves = system(
  {
    waves: arr(arr(obj({ prefab: ref("prefab"), count: num(), everyTicks: num(), delayTicks: opt(num(), 0) }))),
    enemy: ref("component"),
    restTicks: num(),
    bonus: num(),
    stars: arr(num()),
    banner: ref("prefab"),
    slot: ref("component"),
    counts: arr(ref("var")),
    title: ref("var"),
    iconSize: num(),
    waveEvent: emits(),
    clearEvent: emits(),
  },
  "웨이브: vars.rest 틱을 쉬고 다음 웨이브를 시작한다 (waveEvent, 화면 가운데에 label 이 \"웨이브 N\" 인 banner). 웨이브는 무리 목록이고 무리마다 delayTicks 뒤부터 everyTicks 틱 간격으로 prefab 을 count 마리, spawn 타일에 만든다. " +
    "다 나오고 enemy 가 하나도 없으면 막아 낸 것: 마지막 웨이브면 승리 (vars.stars = 1 + 남은 lives 가 넘은 stars 기준 수), 아니면 money + bonus 하고 restTicks 를 쉰다 (clearEvent). " +
    "미리보기: 다음 웨이브의 적 종류를 나오는 순서대로 slot 엔티티(slot.index)에 그 적의 그림으로 (긴 변이 iconSize), 마릿수를 counts[index] 변수에 \"×N\" 로 둔다 (종류가 모자라면 그림을 지우고 빈 글). title 변수는 \"다음 웨이브 N\" (마지막 웨이브 중이면 \"마지막 웨이브\", 쉬는 중이면 뒤에 \" · 남은 초\")",
  (ctx, p) => {
    const v = vars(ctx.game);
    v[V.waves] = p.waves.length;
    if (v[V.rest] > 0) {
      v[V.rest] -= 1;
      if (v[V.rest] === 0) {
        v[V.wave] += 1;
        v[V.waveT] = 0;
        ctx.emit(p.waveEvent);
        ctx.setField(ctx.spawn(p.banner, { pos: { x: ctx.def.world.width / 2, y: ctx.def.world.height / 2 } }), F.label.text, `웨이브 ${v[V.wave]}`);
      }
    }
    preview(ctx, p, p.waves[v[V.wave]] ?? []);
    const next = v[V.wave] < p.waves.length ? `다음 웨이브 ${v[V.wave] + 1}` : "마지막 웨이브";
    ctx.game.vars[p.title] = v[V.rest] > 0 ? `${next} · ${Math.ceil(v[V.rest] / ctx.def.tickRate)}초` : next;
    if (v[V.rest] > 0) return;
    const groups = p.waves[v[V.wave] - 1];
    if (!groups) return;
    const gate = findTile(ctx.def, TILE.spawn);
    let busy = false;
    for (const g of groups) {
      const k = v[V.waveT] - (g.delayTicks ?? 0);
      if (k < (g.count - 1) * g.everyTicks) busy = true;
      if (gate && k >= 0 && k % g.everyTicks === 0 && k / g.everyTicks < g.count) {
        ctx.spawn(g.prefab, { pos: { x: center(ctx.def, gate[0]), y: center(ctx.def, gate[1]) } });
        busy = true;
      }
    }
    v[V.waveT] += 1;
    if (busy || ctx.tables(p.enemy).some((t) => t.ids.length > 0)) return;
    if (v[V.wave] >= p.waves.length) {
      v[V.stars] = 1 + p.stars.filter((s) => v[V.lives] >= s).length;
      ctx.game.status = "won";
      return;
    }
    v[V.money] += p.bonus;
    v[V.rest] = p.restTicks;
    ctx.emit(p.clearEvent);
  },
);

/** 웨이브 미리보기: 무리 목록을 종류별 마릿수로 합쳐 slot 엔티티의 그림과 counts 변수 글로 보여 준다 */
function preview(ctx: Ctx, p: { slot: string; counts: string[]; iconSize: number }, groups: readonly { prefab: string; count: number }[]) {
  const kinds: { prefab: string; count: number }[] = [];
  for (const g of groups) {
    const k = kinds.find((x) => x.prefab === g.prefab);
    if (k) k.count += g.count;
    else kinds.push({ prefab: g.prefab, count: g.count });
  }
  p.counts.forEach((name, i) => (ctx.game.vars[name] = kinds[i] ? `×${kinds[i].count}` : ""));
  for (const t of ctx.tables(p.slot)) {
    const c = core(t), index = numCol(t, F.slot.index), scale = numCol(t, F.look.scale);
    if (!index || !scale) continue;
    for (let r = 0; r < t.ids.length; r++) {
      const pf = kinds[index[r]] && resolvePrefab(ctx.def, kinds[index[r]].prefab);
      c.sprite[r] = pf?.sprite ?? null;
      const w = pf?.collider?.w ?? p.iconSize, h = pf?.collider?.h ?? p.iconSize;
      (c.w[r] = w), (c.h[r] = h), (scale[r] = p.iconSize / Math.max(w, h));
    }
  }
}

const march = system(
  { tag: tags(), leakEvent: emits() },
  "tag 엔티티(walk)가 길(path 타일)을 따라 걷는다: 칸 가운데에 닿을 때마다 앞·왼쪽·오른쪽 중 길이 이어지는 쪽으로 walk.speed. " +
    "base 타일 가운데에 닿으면 leakEvent(a=엔티티)를 내고 사라진다. walk.dist 는 걸은 거리",
  (ctx, p) => {
    const def = ctx.def;
    const walkable = (tx: number, ty: number) => tagged(def, tx, ty, TILE.path) || tagged(def, tx, ty, TILE.base);
    for (const t of ctx.tables(p.tag, C.walk)) {
      const c = core(t);
      const speed = numCol(t, F.walk.speed), wdx = numCol(t, F.walk.dx), wdy = numCol(t, F.walk.dy);
      const wtx = numCol(t, F.walk.tx), wty = numCol(t, F.walk.ty), dist = numCol(t, F.walk.dist);
      if (!speed || !wdx || !wdy || !wtx || !wty || !dist) continue;
      for (let r = 0; r < t.ids.length; r++) {
        const s = speed[r];
        const first = wdx[r] === 0 && wdy[r] === 0;
        if (first || Math.abs(wtx[r] - c.x[r]) + Math.abs(wty[r] - c.y[r]) <= s * ctx.dt) {
          if (!first) (c.x[r] = wtx[r]), (c.y[r] = wty[r]);
          const tx = Math.floor(c.x[r] / tileSize(def)), ty = Math.floor(c.y[r] / tileSize(def));
          if (tagged(def, tx, ty, TILE.base)) {
            ctx.emit(p.leakEvent, t.ids[r]);
            ctx.destroy(t.ids[r]);
            continue;
          }
          const dx = wdx[r], dy = wdy[r];
          const turns = first ? [[1, 0], [0, 1], [0, -1], [-1, 0]] : [[dx, dy], [-dy, dx], [dy, -dx]];
          const go = turns.find(([nx, ny]) => walkable(tx + nx, ty + ny)) ?? [0, 0];
          (wdx[r] = go[0] + 0), (wdy[r] = go[1] + 0);
          (wtx[r] = center(def, tx + go[0])), (wty[r] = center(def, ty + go[1]));
        }
        (c.vx[r] = wdx[r] * s), (c.vy[r] = wdy[r] * s);
        dist[r] += s * ctx.dt;
      }
    }
  },
);

const fly = system(
  { tag: tags(), leakEvent: emits() },
  "tag 엔티티(walk, 비행기)가 길을 무시하고 base 타일 가운데로 곧장 walk.speed 로 날아간다. 닿으면 leakEvent(a=엔티티)를 내고 사라진다. walk.dist 는 날아온 거리",
  (ctx, p) => {
    const def = ctx.def, base = findTile(def, TILE.base);
    if (!base) return;
    const bx = center(def, base[0]), by = center(def, base[1]);
    for (const t of ctx.tables(p.tag, C.walk)) {
      const c = core(t), speed = numCol(t, F.walk.speed), dist = numCol(t, F.walk.dist);
      if (!speed || !dist) continue;
      for (let r = 0; r < t.ids.length; r++) {
        const dx = bx - c.x[r], dy = by - c.y[r], d = Math.sqrt(dx * dx + dy * dy), s = speed[r];
        if (d <= s * ctx.dt) {
          ctx.emit(p.leakEvent, t.ids[r]);
          ctx.destroy(t.ids[r]);
          continue;
        }
        (c.vx[r] = (dx / d) * s), (c.vy[r] = (dy / d) * s);
        dist[r] += s * ctx.dt;
      }
    }
  },
);

const fire = system(
  { tag: ref("component"), shot: ref("prefab"), target: ref("component"), fireEvent: emits(), flash: ref("prefab"), flashAt: num() },
  "tag 타워(tower)가 tower.range 안의 target 중 가장 멀리 걸어온(walk.dist) 것을 겨눈다 (look.angle). tower.everyTicks 틱마다 그 적을 쫓는 shot 을 만들고 (fireEvent), " +
    "겨눈 쪽으로 flashAt px 앞에 flash(총구 불꽃, 같은 look.angle)를 만든다",
  (ctx, p) => {
    for (const t of ctx.tables(p.tag, C.tower)) {
      const c = core(t);
      const range = numCol(t, F.tower.range), every = numCol(t, F.tower.everyTicks), cool = numCol(t, F.tower.cool), angle = numCol(t, F.look.angle);
      if (!range || !every || !cool) continue;
      for (let r = 0; r < t.ids.length; r++) {
        if (cool[r] > 0) cool[r] -= 1;
        let best = 0, bestDist = -1, bx = 0, by = 0;
        for (const { t: et, row } of ctx.rows(p.target)) {
          const e = core(et), dx = e.x[row] - c.x[r], dy = e.y[row] - c.y[r];
          const d = numCol(et, F.walk.dist)?.[row] ?? 0;
          if (dx * dx + dy * dy <= range[r] * range[r] && d > bestDist) (best = et.ids[row]), (bestDist = d), (bx = dx), (by = dy);
        }
        if (!best) continue;
        const aim = angleOf(bx, by);
        if (angle) angle[r] = aim;
        if (cool[r] > 0) continue;
        cool[r] = every[r];
        const [cos, sin] = cosSin(aim);
        ctx.setField(ctx.spawn(p.flash, { pos: { x: c.x[r] + cos * p.flashAt, y: c.y[r] + sin * p.flashAt } }), F.look.angle, aim);
        ctx.setField(ctx.spawn(p.shot, { pos: { x: c.x[r], y: c.y[r] } }), F.shot.target, best);
        ctx.emit(p.fireEvent, t.ids[r]);
      }
    }
  },
);

const homing = system(
  {
    tag: ref("component"),
    enemy: ref("component"),
    hitEvent: emits(),
    killEvent: emits(),
    boomEvent: emits(),
    killFx: ref("prefab"),
    boomFx: ref("prefab"),
    wreck: ref("component"),
    wreckFx: ref("prefab"),
    bountyFx: ref("prefab"),
    hitBlinkTicks: num(),
  },
  "tag 탄(shot)이 shot.target 을 shot.speed 로 쫓아가 닿으면 사라지며 피해를 준다: enemy.hp -= max(1, shot.dmg - enemy.armor) (hitEvent). shot.splash > 0 이면 그 거리 안의 enemy 모두 (boomEvent, 맞은 자리에 boomFx). " +
    "맞고 살아남은 적은 hitBlinkTicks 동안 깜빡인다. hp 가 0 이하가 되면 killEvent(a=적)를 내고 그 자리에 killFx(wreck 컴포넌트가 있으면 wreckFx 도)와 label 이 \"+bounty\" 인 bountyFx 를 남기고 지우며 money + enemy.bounty. 대상이 먼저 사라진 탄은 가장 가까운 enemy 로 대상을 바꾸고, 없으면 지운다",
  (ctx, p) => {
    const v = vars(ctx.game);
    const dead = new Set<number>(); // 이번 실행에서 잡은 적 (지운 행은 시스템이 끝날 때까지 테이블에 남는다)
    const damage = (id: number, dmg: number) => {
      const l = ctx.locate(id);
      if (!l || dead.has(id)) return;
      const hp = numCol(l.t, F.enemy.hp), armor = numCol(l.t, F.enemy.armor), bounty = numCol(l.t, F.enemy.bounty);
      if (!hp) return;
      hp[l.row] -= Math.max(1, dmg - (armor?.[l.row] ?? 0));
      if (hp[l.row] > 0) {
        ctx.emit(p.hitEvent, id);
        ctx.setField(id, F.blink.ticks, p.hitBlinkTicks);
        return;
      }
      dead.add(id);
      const gain = bounty?.[l.row] ?? 0;
      v[V.money] += gain;
      ctx.setField(ctx.spawn(p.bountyFx, { at: id }), F.label.text, `+${gain}`);
      ctx.emit(p.killEvent, id);
      if (ctx.get(id)?.components[p.wreck]) ctx.spawn(p.wreckFx, { at: id });
      ctx.spawn(p.killFx, { at: id });
      ctx.destroy(id);
    };
    for (const { t, row: r } of ctx.rows(p.tag, C.shot)) {
      const c = core(t), id = t.ids[r];
      let target = numCol(t, F.shot.target)?.[r] ?? 0;
      const speed = numCol(t, F.shot.speed)?.[r] ?? 0;
      const dmg = numCol(t, F.shot.dmg)?.[r] ?? 0, splash = numCol(t, F.shot.splash)?.[r] ?? 0;
      let l = dead.has(target) ? undefined : ctx.locate(target);
      if (!l) {
        // 대상이 먼저 사라졌으면 탄에서 가장 가까운 적으로 바꾼다 (없으면 지운다)
        let near = 0, nearD = -1;
        for (const { t: et, row } of ctx.rows(p.enemy)) {
          const o = core(et), ox = o.x[row] - c.x[r], oy = o.y[row] - c.y[r], od = ox * ox + oy * oy;
          if (!dead.has(et.ids[row]) && (nearD < 0 || od < nearD)) (near = et.ids[row]), (nearD = od);
        }
        l = near ? ctx.locate(near) : undefined;
        if (!l) {
          ctx.destroy(id);
          continue;
        }
        ctx.setField(id, F.shot.target, near);
        target = near;
      }
      const e = core(l.t), ex = e.x[l.row], ey = e.y[l.row];
      const dx = ex - c.x[r], dy = ey - c.y[r], d = Math.sqrt(dx * dx + dy * dy);
      if (d > speed * ctx.dt + e.w[l.row] / 2) {
        (c.vx[r] = (dx / d) * speed), (c.vy[r] = (dy / d) * speed);
        continue;
      }
      if (splash > 0) {
        ctx.emit(p.boomEvent, target);
        ctx.spawn(p.boomFx, { at: target });
        for (const { t: et, row } of ctx.rows(p.enemy)) {
          const o = core(et), ox = o.x[row] - ex, oy = o.y[row] - ey;
          if (ox * ox + oy * oy <= splash * splash) damage(et.ids[row], dmg);
        }
      } else damage(target, dmg);
      ctx.destroy(id);
    }
  },
);

const healthBar = system(
  { tag: ref("component"), of: ref("numberField") },
  "tag 체력 막대(bar, 프리팹 children 으로 붙인 자식)의 너비를 부모의 of 필드 ÷ 부모 프리팹에 적힌 처음 값만큼으로 줄인다 (왼쪽 끝은 그대로, 전체 너비 bar.w)",
  (ctx, p) => {
    const [component, field] = p.of.split(".");
    for (const t of ctx.tables(p.tag, C.parent)) {
      const c = core(t), full = numCol(t, F.bar.w), parent = numCol(t, F.parent.id), ox = numCol(t, F.parent.ox);
      if (!full || !parent || !ox) continue;
      for (let r = 0; r < t.ids.length; r++) {
        const l = ctx.locate(parent[r]);
        const now = l && numCol(l.t, p.of)?.[l.row];
        if (!l || now === undefined) continue;
        const max = prefabNum(ctx.def, core(l.t).prefab[l.row], component, field);
        const w = max > 0 ? full[r] * Math.max(0, Math.min(1, now / max)) : full[r];
        c.w[r] = w;
        ox[r] = (w - full[r]) / 2;
      }
    }
  },
);

const defend = system(
  { on: ref("event"), base: ref("component"), blinkTicks: num() },
  "on 이벤트(적이 기지에 닿음)마다 lives - 1, base 엔티티가 blinkTicks 동안 깜빡인다. lives 가 0 이면 패배",
  (ctx, p) => {
    const v = vars(ctx.game);
    const leaks = ctx.events(p.on).length;
    if (leaks === 0) return;
    v[V.lives] -= leaks;
    for (const t of ctx.tables(p.base)) for (const id of t.ids) ctx.setField(id, F.blink.ticks, p.blinkTicks);
    if (v[V.lives] <= 0) ctx.game.status = "lost";
  },
);

export const systems: SystemRegistry = { pick, command, skip, waves, march, fly, fire, homing, healthBar, defend };
