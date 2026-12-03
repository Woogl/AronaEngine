// 플레이테스트 봇 (약한 봇 → 숙련 봇 순). idle 은 시작만 누르고 가만히 있는다, ninja 는 숙련 플레이어 흉내:
// 촌장 집에 들어가 촌장에게 첫 동료를 받고, 사당지기 셋을 차례로 찾아가며(레벨이 모자라면 그 지역 요괴와 겨뤄 키우고) 전투에서는 상성이 좋은 기술을 고르고,
// 약해진 야생 요괴에게 부적을 던져 동료를 늘리고, 인장 셋으로 대숲 북문을, 사당의 큰 열쇠로 안쪽 문을 열어 텐구와 겨룬다.
import { entities } from "../../../engine/sim/ecs.ts";
import { botPath, type Policy } from "../../../engine/sim/headless.ts";
import { solidAt } from "../../../engine/sim/tilemap.ts";
import type { Entity, GameDef, State } from "../../../engine/sim/types.ts";
import { C, V, vars } from "./components.gen.ts";
import { len } from "../../../engine/sim/math.ts";

/** 시작만 누르고 아무것도 안 함 */
export const idle: Policy = (s) => (s.scene === "title" ? (s.tick % 2 ? ["attack"] : []) : []);

/** 봇의 판단 기준 (게임 규칙이 아니라 숙련 플레이어 흉내): 사당지기마다 이 레벨까지 키운 뒤 도전하고, 이 거리 안의 요괴는 쫓아가 겨룬다 */
const READY: Record<string, number> = { hunter: 10, sultan: 14, shaman: 16, tengu: 21 };
const HUNT = 160;
/** 앞장선 동료 기운이 이 비율 아래면 약을 먹이고, 상대 기운이 이 비율 아래면 부적을 던진다 */
const LOW = 0.3;
/** 고를 첫 동료 (촌장 선택지 번호) */
const STARTER = 0;
/** 바꿔 낼 동료는 상대보다 이 레벨까지 낮아도 된다 */
const SWAP_GAP = 3;
const WEAK = 0.45;

type Spot = { x: number; y: number };
const dist = (a: Spot, b: Spot) => len(a.x - b.x, a.y - b.y);

/** 지금 씬이 적용된 정의 (길 찾기는 씬의 타일맵으로) */
const sceneDef = (s: State, def: GameDef): GameDef => ({ ...def, ...(def.scenes?.[s.scene] ?? {}) }) as GameDef;

/** 목표 쪽으로 가는 방향 액션 (8방향, slack px 안이면 그 축은 멈춤) */
function steer(from: Spot, to: Spot, slack = 2): string[] {
  const out: string[] = [];
  const dx = to.x - from.x, dy = to.y - from.y;
  if (dx < -slack) out.push("left");
  if (dx > slack) out.push("right");
  if (dy < -slack) out.push("up");
  if (dy > slack) out.push("down");
  return out;
}

/** 벽을 돌아 목표로 걷는 방향 (이어진 길이 없으면 가장 가까이 가는 쪽, 이미 닿았으면 곧장) */
function walk(s: State, def: GameDef, me: Spot, to: Spot): string[] {
  const path = botPath(def, me, to); // Policy 가 받은 def 는 씬이 적용된 정의: 그 씬 nav (몸 반지름 6)
  // 꺾임점은 벽에서 반지름만큼만 떨어져 있으니 1px 까지 맞춰 간다 (어긋난 채 벽 모서리에 걸리지 않게). 마지막 구간은 목표(문·사람 옆처럼 걸을 수 있는 곳 밖일 수 있다)로 곧장
  const next = path.find((p) => steer(me, p, 1).length > 0);
  return next && next !== path.at(-1) ? steer(me, next, 1) : steer(me, to);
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

/** 대상 옆 중 걸을 수 있는 쪽 (아래·위·왼쪽·오른쪽 순) */
function sideOf(s: State, def: GameDef, at: Spot): Spot {
  const sd = sceneDef(s, def);
  return [{ x: 0, y: 1 }, { x: 0, y: -1 }, { x: -1, y: 0 }, { x: 1, y: 0 }].find((d) => !solidAt(sd, at.x + d.x * 16, at.y + d.y * 16)) ?? { x: 0, y: 1 };
}

const first = (es: Entity[], tag: string) => es.find((e) => tag in e.components);

/** game.json battle 시스템의 with (기술·종 표) */
type MoveRow = { element: string; power: number; heal: number };
type SpRow = { element: string; bind: number };
type BattleWith = {
  species: Record<string, SpRow>;
  elements: Record<string, { beats: string; learn: { lv: number; move: string }[] }>;
  moves: Record<string, MoveRow>;
  common: { lv: number; move: string }[];
  most: number;
  strong: number;
  weak: number;
  slots: { sp: string; lv: string; hp: string; max: string }[];
  grid: string[];
  keepers: Record<string, { team: { sp: string }[] }>;
};
const battleWith = (def: GameDef) => def.systems?.find((x) => typeof x === "object" && "use" in x && x.use === "battle")?.with as unknown as BattleWith;

/** 전투 화면 버튼 자리 (scenes/battle.json widgets 의 버튼, emit 이름으로) */
function buttonAt(s: State, emit: string): string | undefined {
  const b = entities(s).find((e) => e.components.button?.emit === emit);
  return b ? `@${Math.round(b.pos.x)},${Math.round(b.pos.y)}` : undefined;
}

/** 전투 명령: 맨 위 메뉴의 칸 차례 (싸우기·가방·동료·도망) */
const TOP = { fight: 0, bag: 1, party: 2 } as const;
const BAG = { charm: 0, salve: 1 } as const;

/** 전투: 상성 좋은 센 기술, 위태로우면 약, 약해진 야생 요괴에는 부적. 명령 상자 메뉴를 따라 누른다 */
function fight(s: State, def: GameDef): string[] {
  const v = vars(s), w = battleWith(def);
  if (v[V.phase] !== "menu" || s.sceneTick < 24 || s.tick % 2) return [];
  const slot = w.slots[v[V.active]], g = s.vars;
  const sp = String(g[slot.sp]), lv = Number(g[slot.lv]);
  /** menu 메뉴의 i 칸을 누른다: 다른 하위 메뉴에 있으면 뒤로, 맨 위면 그 메뉴로 들어간다 */
  const tap = (menu: keyof typeof TOP, i: number) => {
    const now = v[V.battleMenu];
    if (now !== "top" && now !== menu) return ["roll"];
    const at = buttonAt(s, w.grid[now === "top" ? TOP[menu] : i]);
    return at ? ["tap", at] : [];
  };
  if (Number(g[slot.hp]) < Number(g[slot.max]) * LOW && v[V.salves] > 0) return tap("bag", BAG.salve);
  const free = w.slots.some((x) => !g[x.sp]);
  const foe = w.species[v[V.foeSp]];
  const elOf = (x: string) => w.species[x]?.element ?? "";
  // 다음 사당지기 팀의 기운을 이기는데 아직 동료에 없는 기운이면 부적을 던진다
  const team = w.keepers[nextKeeper(s)]?.team.map((m) => elOf(m.sp)) ?? [];
  const have = w.slots.map((x) => elOf(String(g[x.sp])));
  const useful = team.some((e) => w.elements[foe?.element ?? ""]?.beats === e) && !have.includes(foe?.element ?? "");
  const want = !v[V.foeKeeper] && free && useful && v[V.charms] > 0 && (foe?.bind ?? 0) > 0;
  if (want && v[V.foeHp] < v[V.foeMax] * WEAK) return tap("bag", BAG.charm);
  // 상성이 나쁘면(상대 기운이 내 기운을 이기면) 그렇지 않고 레벨이 비슷한 동료가 나올 때까지 바꾼다
  const bad = (x: string) => w.elements[elOf(v[V.foeSp])]?.beats === elOf(x);
  // 동료 메뉴에 나오는 뒤 동료 (systems.ts battle 의 bench 와 같은 차례: 앞장선 칸을 뺀 기운이 남은 칸, 마지막 칸은 뒤로)
  const bench = w.slots.filter((x, i) => i !== v[V.active] && g[x.sp] && Number(g[x.hp]) > 0).slice(0, w.grid.length - 1);
  const ok = bench.findIndex((x) => !bad(String(g[x.sp])) && Number(g[x.lv]) >= v[V.foeLv] - SWAP_GAP);
  if (bad(sp) && ok >= 0) return tap("party", ok);
  const mine = [...w.common, ...(w.elements[w.species[sp]?.element ?? ""]?.learn ?? [])].filter((m) => m.lv <= lv).sort((a, b) => a.lv - b.lv).slice(-w.most).map((m) => m.move).sort((a, b) => (w.moves[a]?.heal > 0 ? 1 : 0) - (w.moves[b]?.heal > 0 ? 1 : 0)); // systems.ts movesOf 와 같은 차례 (되찾는 기술은 뒤로)
  const dEl = foe?.element ?? "";
  const score = (m: string) => {
    const mv = w.moves[m];
    if (!mv) return -1;
    if (mv.heal > 0) return Number(g[slot.hp]) < Number(g[slot.max]) * LOW ? 200 : -1;
    const mult = w.elements[mv.element]?.beats === dEl ? w.strong : w.elements[dEl]?.beats === mv.element ? w.weak : 1;
    return want ? 1000 - mv.power * mult : mv.power * mult; // 맺고 싶은 요괴는 약한 기술로 깎는다
  };
  let best = 0;
  mine.forEach((m, i) => void (score(m) > score(mine[best]) && (best = i)));
  return tap("fight", best);
}

/** 지금 할 일 (사당지기 이름 또는 다음 장소): 인장을 차례로 */
function nextKeeper(s: State): string {
  const g = s.vars;
  if (g.sealLake !== true) return "hunter";
  if (g.sealDesert !== true) return "sultan";
  if (g.sealRuins !== true) return "shaman";
  return "tengu";
}
/** 이 씬에서 다음 사당지기에게 가려면 나갈 출구 (그 씬에 있으면 undefined) */
const ROUTE: Record<string, Record<string, string>> = {
  hunter: { village: "field", field: "lake", desert: "field", forest: "village", ruins: "forest", shrine: "forest" },
  sultan: { village: "field", field: "desert", lake: "field", forest: "village", ruins: "forest", shrine: "forest" },
  shaman: { village: "forest", field: "village", lake: "field", desert: "field", forest: "ruins", shrine: "forest" },
  tengu: { village: "forest", field: "village", lake: "field", desert: "field", forest: "shrine", ruins: "forest", shrine: "arena" },
};
const HOME: Record<string, string> = { hunter: "lake", sultan: "desert", shaman: "ruins", tengu: "arena" };
const HEALERS = ["elder", "monk", "princess", "hermit"];
/** 촌장은 마을의 촌장 집(실내 씬) 안에 있다 */
const ELDER_HOUSE = "house_elder";

/** 숙련 봇 */
export const ninja: Policy = (s, def) => {
  if (s.scene === "title" || s.scene === "fallen" || s.scene === "victory") return s.tick % 2 ? ["attack"] : [];
  if (s.scene === "talk") {
    // 첫 동료는 나무 기운(첫째): 첫 사당지기의 물 요괴를 이긴다
    const pick = entities(s).find((e) => e.components.choice?.index === STARTER);
    if (pick && pick.components.button?.focused !== true) return s.tick % 4 === 1 ? ["down"] : [];
    return s.tick % 4 === 1 ? ["attack"] : [];
  }
  if (s.scene === "battle") return fight(s, def);
  if (s.scene === "pause" || s.scene === "settings") return s.tick % 2 ? ["menu"] : [];
  const es = entities(s);
  const hero = first(es, C.player);
  if (!hero) return [];
  const me = hero.pos, v = vars(s), g = s.vars;
  const npc = (who: string) => es.find((e) => e.components.npc?.who === who);
  const visit = (who: string) => {
    const n = npc(who);
    return n ? use(s, def, hero, n.pos, sideOf(s, def, n.pos)) : undefined;
  };
  const exitTo = (to: string) => es.find((e) => C.exit in e.components && e.components.exit.to === to);
  const go = (to: string) => {
    const x = exitTo(to);
    return x ? walk(s, def, me, x.pos) : [];
  };
  if (v[V.quest] === "none") return visit("elder") ?? go(ELDER_HOUSE);
  // 앞장선 동료가 반 넘게 다쳤으면 가까운 치료사에게 (마을이면 촌장 집으로 들어간다)
  if (Number(g.s1hp) < Number(g.s1max) * 0.5) {
    for (const h of HEALERS) if (npc(h)) return visit(h) ?? [];
    if (s.scene === "village") return go(ELDER_HOUSE);
  }
  // 집 안에서 볼일이 끝나면 마을로 나간다
  if (s.scene.startsWith("house_")) return go("village");
  const k = nextKeeper(s);
  // 레벨이 모자라면 이 지역 요괴와 겨룬다 (사당지기 지역이나 그 길목에서)
  const sd = sceneDef(s, def);
  if (Number(g.s1lv) < READY[k] && s.scene !== "village") {
    const foe = es.filter((e) => C.foe in e.components && !(C.lord in e.components) && !solidAt(sd, e.pos.x, e.pos.y)).sort((a, b) => dist(a.pos, me) - dist(b.pos, me))[0];
    if (foe && dist(foe.pos, me) < HUNT) return walk(s, def, me, foe.pos);
    if (s.scene === HOME[k] || (k === "tengu" && s.scene === "shrine")) {
      const other = es.find((e) => C.foe in e.components && !(C.lord in e.components));
      if (other) return walk(s, def, me, other.pos);
    }
  }
  if (s.scene === HOME[k]) return visit(k) ?? [];
  // 사당: 큰 열쇠 상자 → 안쪽 문
  if (s.scene === "shrine" && v[V.bigKey] === 0) {
    const chest = es.find((e) => C.chest in e.components && e.components.chest.id === "shrineKey" && e.components.chest.opened !== true);
    if (chest) return use(s, def, hero, chest.pos, sideOf(s, def, chest.pos));
  }
  const exit = exitTo(ROUTE[k][s.scene]);
  // 닫힌 문은 문에 닿아 연다 (인장·열쇠가 있으면)
  const gate = es.find((e) => C.gate in e.components);
  if (gate && exit && exit.pos.y < gate.pos.y && me.y > gate.pos.y) return walk(s, def, me, gate.pos);
  return exit ? walk(s, def, me, exit.pos) : [];
};

export const bots = { idle, ninja };
