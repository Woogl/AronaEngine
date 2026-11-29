// 플레이테스트 봇 (하한 → 상한 순). idle 은 시작만 누르고 가만히 있는다, ninja 는 숙련 플레이어 흉내:
// 촌장의 부탁을 받고, 길을 찾아 걸으며 가까운 적을 베고, 상자에서 열쇠를 꺼내 문을 열고, 텐구와 싸운다.
import { entities } from "../../engine/sim/ecs.ts";
import type { Policy } from "../../engine/sim/headless.ts";
import { findPath, solidAt } from "../../engine/sim/tilemap.ts";
import type { Entity, GameDef, State } from "../../engine/sim/types.ts";
import { C, V, vars } from "./components.gen.ts";

/** 시작만 누르고 아무것도 안 함 */
export const idle: Policy = (s) => (s.scene === "title" ? (s.tick % 2 ? ["attack"] : []) : []);

/** 봇의 판단 기준 (게임 규칙이 아니라 숙련 플레이어 흉내): 이 거리 안의 적과 싸우고, 이 거리 안이면 벤다 */
const ENGAGE = 70;
const STRIKE = 22;
/** 모아 베기는 이 거리 안에서 뗀다 */
const SPIN = 22;
/** 모아 베기에 드는 틱 (game.json hero 시스템의 chargeTicks) */
const chargeTicks = (def: GameDef) => Number(def.systems?.find((x) => typeof x === "object" && "use" in x && x.use === "hero")?.with?.chargeTicks ?? 0);

type Spot = { x: number; y: number };
const dist = (a: Spot, b: Spot) => Math.sqrt((a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y));

/** 지금 씬이 적용된 정의 (길 찾기는 씬의 타일맵으로) */
const sceneDef = (s: State, def: GameDef): GameDef => ({ ...def, ...(def.scenes?.[s.scene] ?? {}) }) as GameDef;

/** 목표 쪽으로 가는 방향 액션 (8방향, 2px 안이면 그 축은 멈춤) */
function steer(from: Spot, to: Spot): string[] {
  const out: string[] = [];
  const dx = to.x - from.x, dy = to.y - from.y;
  if (dx < -2) out.push("left");
  if (dx > 2) out.push("right");
  if (dy < -2) out.push("up");
  if (dy > 2) out.push("down");
  return out;
}

/** 벽을 돌아 목표로 걷는 방향 (길이 없으면 곧장) */
function walk(s: State, def: GameDef, me: Spot, to: Spot): string[] {
  const path = findPath(sceneDef(s, def), me, to, 6);
  return steer(me, path?.[0] ?? to);
}

/** 이 쪽을 본다 (이미 보고 있으면 홀수 틱마다 attack 을 새로 누른다) */
function face(s: State, me: Entity, at: Spot): string[] {
  const dx = at.x - me.pos.x, dy = at.y - me.pos.y;
  const want = Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? 2 : 3) : dy < 0 ? 1 : 0;
  if (Number(me.components.hero?.dir) !== want) return [["down", "up", "left", "right"][want]];
  return s.tick % 2 === 1 ? ["attack"] : [];
}

/** 대상 옆(아래·위·왼쪽·오른쪽 중 걸을 수 있는 곳)에 서서 대상을 보고 누른다 (돌아서는 한 걸음에 자리를 벗어나지 않게 8px 안이면 도착) */
function use(s: State, def: GameDef, me: Entity, at: Spot, side: Spot): string[] {
  const spot = { x: at.x + side.x * 16, y: at.y + side.y * 16 };
  // 자리에 닿았거나, 이미 대상 바로 앞에 줄지어 섰으면 돌아서서 누른다
  const lined = dist(me.pos, at) <= 18 && Math.min(Math.abs(me.pos.x - at.x), Math.abs(me.pos.y - at.y)) < 6;
  if (dist(me.pos, spot) > 8 && !lined) return walk(s, def, me.pos, spot);
  return face(s, me, at);
}

/** 보스 반대쪽으로 물러서되 벽에 몰리지 않게 방 안쪽으로 당긴다 */
function retreat(s: State, def: GameDef, me: Spot, from: Spot): string[] {
  const w = sceneDef(s, def).world, d = dist(from, me) || 1, m = 40;
  const away = { x: Math.max(m, Math.min(w.width - m, me.x + ((me.x - from.x) / d) * 48)), y: Math.max(m, Math.min(w.height - m, me.y + ((me.y - from.y) / d) * 48)) };
  if (dist(away, me) < 12) away.x = me.x < w.width / 2 ? w.width - m : m;
  return walk(s, def, me, away);
}

/** 대상 옆 중 걸을 수 있는 쪽 (아래·위·왼쪽·오른쪽 순) */
function sideOf(s: State, def: GameDef, at: Spot): Spot {
  const sd = sceneDef(s, def);
  return [{ x: 0, y: 1 }, { x: 0, y: -1 }, { x: -1, y: 0 }, { x: 1, y: 0 }].find((d) => !solidAt(sd, at.x + d.x * 16, at.y + d.y * 16)) ?? { x: 0, y: 1 };
}

const first = (es: Entity[], tag: string) => es.find((e) => tag in e.components);

/** 숙련 봇 */
export const ninja: Policy = (s, def) => {
  if (s.scene === "title" || s.scene === "fallen" || s.scene === "victory") return s.tick % 2 ? ["attack"] : [];
  if (s.scene === "talk") return s.tick % 4 === 1 ? ["attack"] : [];
  const es = entities(s);
  const hero = first(es, C.player);
  if (!hero) return [];
  const me = hero.pos;
  const v = vars(s);
  // 날아오는 탄은 옆으로 피한다
  const shot = es.filter((e) => C.shot in e.components && dist(e.pos, me) < 56).find((e) => (me.x - e.pos.x) * e.vel.x + (me.y - e.pos.y) * e.vel.y > 0);
  if (shot) {
    const side = (me.x - shot.pos.x) * shot.vel.y - (me.y - shot.pos.y) * shot.vel.x > 0 ? 1 : -1;
    return walk(s, def, me, { x: me.x + shot.vel.y * side, y: me.y - shot.vel.x * side });
  }
  // 가까운 적과 싸운다 (보스는 늘)
  // 중간 보스(brute)는 길에서 비켜난 곳에 있어 건드리지 않고, 벽 위에 떠 있는 적(날짐승)은 닿을 수 없으니 쫓지 않는다
  const sd = sceneDef(s, def);
  const foes = es.filter((e) => C.foe in e.components && !(C.brute in e.components) && !solidAt(sd, e.pos.x, e.pos.y)).sort((a, b) => dist(a.pos, me) - dist(b.pos, me));
  const foe = foes[0];
  if (foe && (dist(foe.pos, me) < ENGAGE || C.boss in foe.components)) {
    const boss = C.boss in foe.components;
    // 보스는 치고 빠진다: 돌진·깃털 때와 방금 맞았을 때는 물러선다
    const state = String(foe.components.fsm?.state ?? "");
    const hurtLeft = Number(hero.components.hurtable?.ticks ?? 0);
    // 보스에게는 모아 베기: 벤 뒤 attack 을 누른 채 물러섰다가, 기운이 모이면 다가가 바로 옆에서 뗀다
    const charge = Number(hero.components.hero?.charge ?? 0);
    if (boss && charge > 0) {
      const ready = charge >= chargeTicks(def);
      if (ready && dist(foe.pos, me) < SPIN) return [];
      const go = ready && state === "walk" ? walk(s, def, me, foe.pos) : retreat(s, def, me, foe.pos);
      return [...go, "attack"];
    }
    if (boss && (state !== "walk" || hurtLeft > 0 || s.tick % 90 > 60)) {
      if (v[V.stars] > 0 && s.tick % 6 === 3 && (Math.abs(foe.pos.x - me.x) < 8 || Math.abs(foe.pos.y - me.y) < 8)) return face(s, hero, foe.pos).length && s.tick % 2 ? ["throw"] : face(s, hero, foe.pos);
      return dist(foe.pos, me) < 70 ? retreat(s, def, me, foe.pos) : face(s, hero, foe.pos).filter((a) => a !== "attack");
    }
    if (dist(foe.pos, me) < STRIKE) return face(s, hero, foe.pos);
    // 일직선이면 수리검
    if (v[V.stars] > 0 && s.tick % 6 === 3 && (Math.abs(foe.pos.x - me.x) < 6 || Math.abs(foe.pos.y - me.y) < 6)) return ["throw"];
    return walk(s, def, me, foe.pos);
  }
  if (s.scene === "village") {
    const elder = es.find((e) => e.components.npc?.who === "elder");
    if (v[V.quest] === "none" && elder) return use(s, def, hero, elder.pos, sideOf(s, def, elder.pos));
  }
  // 닫힌 상자 → 문 → 위쪽 출구 (마을에는 상자가 없다)
  const chest = es.find((e) => C.chest in e.components && e.components.chest.opened !== true);
  if (chest) {
    return use(s, def, hero, chest.pos, sideOf(s, def, chest.pos));
  }
  const exits = es.filter((e) => C.exit in e.components).sort((a, b) => a.pos.y - b.pos.y);
  const exit = exits[0];
  return exit ? walk(s, def, me, exit.pos) : [];
};

export const bots = { idle, ninja };
