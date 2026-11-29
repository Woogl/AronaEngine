// 잉크바운드 전용 시스템: 원정(지도·덱·유물)과 카드 전투·보상·휴식·상점·덱 보기를 씬마다 돌린다.
import { core, fieldCol, numCol } from "../../engine/sim/ecs.ts";
import { arr, bool, dict, emits, num, obj, oneOf, opt, pair, ref, str, system } from "../../engine/sim/params.ts";
import type { Ctx, SystemRegistry } from "../../engine/sim/types.ts";
import { C, F, V, vars } from "./components.gen.ts";

// ---------------------------------------------------------------- 데이터 모양

const EFFECT = {
  dmg: opt(num("피해 (한 번)")),
  hits: opt(num("때리는 횟수 (기본 1)")),
  block: opt(num("방어도")),
  draw: opt(num("카드 뽑기")),
  gain: opt(num("기력 얻기")),
  weak: opt(num("약화: 주는 피해 25% 감소 (턴)")),
  vuln: opt(num("취약: 받는 피해 50% 증가 (턴)")),
  poison: opt(num("독: 턴 시작마다 그만큼 피해, 1 줄어듦")),
  str: opt(num("힘: 공격 피해 +")),
  heal: opt(num("체력 회복")),
  loseHp: opt(num("체력 잃기")),
  burst: opt(num("대상의 독 × 이 값만큼 피해")),
  armor: opt(num("지속: 턴 시작마다 방어도")),
  plague: opt(num("지속: 턴 시작마다 모든 적에게 독")),
  exhaust: opt(bool("쓰면 이번 전투에서 사라짐")),
  gold: opt(num("금화 얻기")),
};

const CARD = obj({
  name: str("카드 이름"),
  cost: num("기력 비용"),
  type: oneOf(["attack", "skill", "power"], "종류 (카드 틀 색)"),
  rarity: num("0 시작 카드(보상에 안 나옴) · 1 흔함 · 2 특별 · 3 희귀"),
  art: ref("picture", "카드 그림"),
  text: str("설명 ($dmg·$block 등은 지금 수치로 바뀐다)"),
  target: oneOf(["enemy", "all", "none"], "대상: 적 하나·모든 적·없음"),
  ...EFFECT,
  up: opt(obj({ cost: opt(num()), text: opt(str()), ...EFFECT }, "강화하면 덮어쓸 값")),
});

const MOVE = obj({
  name: str("행동 이름 (의도 아래에 보인다)"),
  dmg: opt(num()),
  hits: opt(num()),
  block: opt(num("자기 방어도")),
  str: opt(num("자기 힘")),
  weak: opt(num("주인공에게 약화")),
  vuln: opt(num("주인공에게 취약")),
  poison: opt(num("주인공에게 독")),
});

const ENEMY = obj({
  name: str(),
  art: ref("picture"),
  hp: pair(num(), "체력 [최소, 최대]"),
  tall: num("그림 높이 px: 이름표·의도 아이콘·마우스로 잡는 칸이 이만큼 위로"),
  pattern: oneOf(["cycle", "random"], "cycle: 차례대로 · random: 같은 행동을 연달아 하지 않는 무작위"),
  moves: arr(MOVE),
});

const RELIC = obj({
  name: str(),
  text: str(),
  art: ref("picture"),
  startStr: opt(num("전투 시작 힘")),
  startBlock: opt(num("전투 시작 방어도")),
  startDraw: opt(num("첫 턴 카드 더 뽑기")),
  startPoison: opt(num("전투 시작 모든 적 독")),
  endHeal: opt(num("전투가 끝나면 체력 회복")),
  maxHp: opt(num("얻을 때 최대 체력 +")),
  energy: opt(num("매 턴 기력 +")),
});

const OPTION = obj({
  label: str("버튼 글"),
  gold: opt(num("금화 + / - (모자라면 못 고른다)")),
  hp: opt(num("체력 잃기 (음수)")),
  heal: opt(num("체력 회복")),
  maxHp: opt(num("최대 체력 +")),
  card: opt(num("이 희귀도의 무작위 카드 한 장 얻기 (1·2·3)")),
  relic: opt(bool("무작위 유물 얻기")),
  upgrade: opt(num("무작위 카드 몇 장 강화")),
  remove: opt(num("시작 카드 몇 장 없애기")),
});

const shape = {
  cards: dict(CARD, "카드 id → 카드 (강화한 카드는 id 뒤에 +)"),
  starter: arr(str(), "시작 덱 카드 id"),
  enemies: dict(ENEMY, "적 id → 적"),
  encounters: obj(
    { easy: arr(str()), hard: arr(str()), elite: arr(str()), boss: arr(str()), easyFloors: num("이 층 수까지는 easy") },
    "전투 구성: 공백으로 나눈 적 id 묶음 목록",
  ),
  relics: dict(RELIC, "유물 id → 유물"),
  meetings: dict(obj({ text: str(), options: arr(OPTION) }), "만남 방(?)에서 벌어지는 일 → 이야기와 선택지"),
  npcs: dict(obj({ name: str(), art: ref("picture"), meet: str("meetings 의 id") }), "만남 방에서 만나는 인물"),
  hero: obj({ hp: num(), gold: num(), energy: num(), hand: num("턴마다 뽑는 수"), maxHand: num() }),
  map: obj({
    rows: num("보스 앞 층 수"),
    lanes: num("갈래 줄 수"),
    paths: num("만들 길 수"),
    eliteFrom: num("정예가 나오는 첫 층 (0부터)"),
    treasureRow: num("보물 층"),
    weights: obj({ fight: num(), elite: num(), rest: num(), shop: num(), meet: num() }, "나머지 층의 방 종류 비율"),
    x0: num(),
    dx: num(),
    y0: num(),
    dy: num(),
    bossX: num(),
    startX: num("출발점 x"),
    walk: num("말이 걷는 속도 px/틱"),
  }),
  rewards: obj({ gold: pair(num()), eliteGold: pair(num()), choices: num(), rarity: arr(num(), "흔함·특별·희귀 비율"), eliteRarity: arr(num()), hint: str("카드를 고를 때 보이는 안내") }),
  shop: obj({ price: arr(num(), "희귀도별 카드 값 (1·2·3)"), jitter: num("카드 값 ± 흔들림"), rarity: arr(num(), "흔함·특별·희귀 비율"), cards: num(), relic: num(), remove: num() }),
  rest: obj({ healPct: num("쉬면 최대 체력의 몇 % 회복") }),
  timing: obj({ hitFlash: num("맞으면 붉게 번쩍이는 틱"), bigHit: num("이 이상 피해면 큰 타격 (화면이 크게 흔들린다)"), popupSize: num("피해 숫자 기본 크기"), popupGrow: num("피해 1 마다 커지는 글자 크기 (큰 타격까지)"), drawStagger: num("카드를 한 장씩 뽑아 오는 틱 간격"), breathe: num("숨쉬기 시계를 엇갈리게 하는 최대 틱"), poisonMix: num("독에 걸리면 독 색으로 물드는 정도 (0~1)"), poisonTint: str("독 색"), lunge: num("공격할 때 몸을 내미는 틱 (반은 나가고 반은 돌아온다)"), lungeStep: num("내미는 틱마다 px"), enemyGap: num("적 행동 사이 틱"), endDelay: num("전투가 끝나고 넘어가기까지 틱"), lerp: num("카드가 목표 자리로 가는 비율 (0~1)") }),
  layout: obj({
    handX: num(),
    handY: num(),
    handW: num("손패가 차지하는 최대 폭"),
    cardW: num(),
    cardH: num(),
    raise: num("고른 카드가 올라오는 px"),
    dropY: num("이 y 위에서 놓으면 대상 없는 카드를 쓴다"),
    heroX: num(),
    heroY: num(),
    enemyX: arr(num()),
    enemyY: num(),
    drawX: num(),
    drawY: num(),
    discardX: num(),
    discardY: num(),
    endX: num(),
    endY: num(),
    deckCols: num(),
    deckX0: num(),
    deckY0: num(),
    deckDx: num(),
    deckDy: num(),
    scrollStep: num(),
    choiceDx: num("보상·상점 카드 사이 간격 (handX 를 가운데로 늘어놓는다)"),
    choiceY: num("상점 카드 y"),
    rewardY: num("보상 카드 y"),
    lootY: num("보상 유물 그림 y"),
    screenH: num("화면 높이 (view.y)"),
    hideX: num("안 보이게 치워 둘 x (화면 밖)"),
    barW: num("체력 막대 폭"),
    barY: num("발에서 체력 막대까지"),
    statusY: num("발에서 상태 글까지"),
    shieldDx: num("체력 막대 왼끝에서 방어도 방패까지"),
    ringDy: num("대상 고리: 발에서 아래로"),
    foeHitW: num("적을 잡는 칸 폭"),
    foeHitPad: num("적을 잡는 칸: 그림 높이에 더할 여유 (반은 발 아래)"),
    dragSlop: num("이만큼 움직여야 끌기 (px)"),
    priceDy: num("카드 아래 값표까지"),
    mapDeckX: num(),
    mapDeckY: num(),
    closeX: num("덱 보기 닫기 버튼"),
    closeY: num(),
    deckTop: num("덱 보기 목록 위 끝"),
    deckPad: num("덱 보기 목록 아래 여유"),
    npcX: num("만남 방 인물 x"),
    npcY: num("만남 방 인물 발 y"),
    meetX: num("만남 방 선택지 x"),
    meetY: num("첫 선택지 y"),
    meetDy: num("선택지 사이 간격"),
  }),
  prefabs: obj({
    card: ref("prefab"),
    offer: ref("prefab", "고를 수 있는 카드 (card + button)"),
    cardArt: ref("prefab"),
    cardCost: ref("prefab"),
    cardName: ref("prefab"),
    cardText: ref("prefab"),
    hero: ref("prefab"),
    enemy: ref("prefab"),
    barBack: ref("prefab"),
    barFill: ref("prefab"),
    hpText: ref("prefab"),
    status: ref("prefab"),
    intent: ref("prefab"),
    shield: ref("prefab"),
    ring: ref("prefab"),
    popup: ref("prefab"),
    cursor: ref("prefab"),
    endTurn: ref("prefab"),
    node: dict(ref("prefab"), "방 종류 글자(F·E·R·S·T·B) → 지도 칸 프리팹"),
    dot: ref("prefab"),
    glow: ref("prefab"),
    token: ref("prefab"),
    mapDeck: ref("prefab"),
    price: ref("prefab"),
    relicIcon: ref("prefab"),
    close: ref("prefab"),
    ghost: ref("prefab", "쓰러진 적이 흐려지며 가라앉는 그림"),
    picture: ref("prefab", "그림 한 장 (art.pic 으로 그림을 바꾼다)"),
    meetOption: ref("prefab", "만남 방 선택지 버튼"),
  }),
  pictures: obj({ hero: ref("picture"), treasure: ref("picture", "보물 방 그림"), cardAttack: ref("picture"), cardSkill: ref("picture"), cardPower: ref("picture"), intent: dict(ref("picture"), "attack·block·buff·debuff → 의도 그림") }),
  actions: obj({
    click: ref("action"),
    play: ref("action"),
    end: ref("action"),
    back: ref("action"),
    deck: ref("action"),
    scrollUp: ref("action"),
    scrollDown: ref("action"),
  }),
  events: obj({
    play: emits(),
    hit: emits(),
    guard: emits(),
    draw: emits(),
    deny: emits(),
    turn: emits(),
    poison: emits(),
    die: emits(),
    walk: emits(),
    buy: emits(),
    heal: emits(),
    victory: emits(),
    enter: emits("지도 칸에 들어감·덱에서 카드를 고름"),
    bigHit: emits("큰 타격 (a = 맞은 쪽): 화면 흔들림·큰 잉크 튐"),
    hurt: emits("주인공이 피해를 입음"),
  }),
  ui: obj({ pick: ref("event", "보상·상점·휴식 버튼이 내는 이벤트 (focus event)") }),
};

type Num = number | undefined;
interface Effect {
  dmg?: Num;
  hits?: Num;
  block?: Num;
  draw?: Num;
  gain?: Num;
  weak?: Num;
  vuln?: Num;
  poison?: Num;
  str?: Num;
  heal?: Num;
  loseHp?: Num;
  burst?: Num;
  armor?: Num;
  gold?: Num;
  plague?: Num;
  exhaust?: boolean;
}
interface CardDef extends Effect {
  name: string;
  cost: number;
  type: "attack" | "skill" | "power";
  rarity: number;
  art: string;
  text: string;
  target: "enemy" | "all" | "none";
  up?: Effect & { cost?: number; text?: string };
}
interface Move {
  name: string;
  dmg?: Num;
  hits?: Num;
  block?: Num;
  str?: Num;
  weak?: Num;
  vuln?: Num;
  poison?: Num;
}
interface Relic {
  name: string;
  text: string;
  art: string;
  startStr?: Num;
  startBlock?: Num;
  startDraw?: Num;
  startPoison?: Num;
  endHeal?: Num;
  maxHp?: Num;
  energy?: Num;
}
type P = Parameters<typeof inkRun.run>[1];

// ---------------------------------------------------------------- 작은 도구

const n0 = (v: Num): number => v ?? 0;
const list = (s: string): string[] => (s === "" ? [] : s.split(" "));
const join = (a: string[]): string => a.join(" ");

/** 강화한 카드(id 끝 +)는 up 을 덮어쓴 카드 */
export function cardOf(p: Pick<P, "cards">, id: string): CardDef {
  const upgraded = id.endsWith("+");
  const base = p.cards[upgraded ? id.slice(0, -1) : id];
  if (!base) throw new Error(`없는 카드 "${id}"`);
  if (!upgraded) return base;
  return { ...base, ...base.up, name: `${base.name}+` };
}
const canUpgrade = (p: Pick<P, "cards">, id: string): boolean => !id.endsWith("+") && !!cardOf(p, id).up;

/** 엔티티의 숫자 필드 (바로 읽고 쓴다. 이번 틱에 만든 엔티티는 아직 테이블에 없으니 setField) */
function getN(ctx: Ctx, id: number, path: string): number {
  const l = ctx.locate(id);
  const c = l && numCol(l.t, path);
  return c ? c[l.row] : 0;
}
function setN(ctx: Ctx, id: number, path: string, v: number) {
  const l = ctx.locate(id);
  const c = l && numCol(l.t, path);
  if (c) c[l.row] = v;
  else ctx.setField(id, path, v);
}
function getS(ctx: Ctx, id: number, path: string): string {
  const l = ctx.locate(id);
  const c = l && fieldCol(l.t, path);
  return c ? String(c[l.row]) : "";
}
function setText(ctx: Ctx, id: number, text: string) {
  const l = ctx.locate(id);
  const c = l && fieldCol(l.t, F.label.text);
  if (c) c[l.row] = text;
  else ctx.setField(id, F.label.text, text);
}
function place(ctx: Ctx, id: number, x: number, y: number) {
  const l = ctx.locate(id);
  if (!l) return;
  core(l.t).x[l.row] = x;
  core(l.t).y[l.row] = y;
}
function posOf(ctx: Ctx, id: number): { x: number; y: number } {
  const l = ctx.locate(id);
  return l ? { x: core(l.t).x[l.row], y: core(l.t).y[l.row] } : { x: 0, y: 0 };
}
/** 그림을 정한다: art.pic 에 적어 두면 다음 실행 앞머리에 sprite 로 옮긴다 (이번 틱에 만든 엔티티는 아직 테이블에 없다) */
function paint(ctx: Ctx, id: number, pic: string) {
  const l = ctx.locate(id);
  const c = l && fieldCol(l.t, F.art.pic);
  if (l && c) {
    c[l.row] = pic;
    core(l.t).sprite[l.row] = pic;
  } else ctx.setField(id, F.art.pic, pic);
}
function applyArt(ctx: Ctx) {
  for (const t of ctx.tables(C.art)) {
    const pic = fieldCol(t, F.art.pic);
    const sp = core(t).sprite;
    if (pic) for (let r = 0; r < t.ids.length; r++) if (pic[r] !== "" && sp[r] !== pic[r]) sp[r] = String(pic[r]);
  }
}
function setAlpha(ctx: Ctx, id: number, a: number) {
  setN(ctx, id, F.look.alpha, a);
}
/** 자식 엔티티를 만들어 부모 자리 + (ox, oy) 를 따라가게 한다 */
function child(ctx: Ctx, prefab: string, parent: number, ox: number, oy: number, x: number, y: number): number {
  const id = ctx.spawn(prefab, { pos: { x: x + ox, y: y + oy } });
  ctx.setField(id, F.parent.id, parent);
  ctx.setField(id, F.parent.ox, ox);
  ctx.setField(id, F.parent.oy, oy);
  return id;
}
const inside = (pt: { x: number; y: number } | undefined, c: { x: number; y: number }, w: number, h: number): boolean =>
  !!pt && Math.abs(pt.x - c.x) * 2 <= w && Math.abs(pt.y - c.y) * 2 <= h;
/** 포인터가 엔티티의 충돌 상자(collider) 안에 있나 */
function onBox(ctx: Ctx, id: number, pt: { x: number; y: number } | undefined): boolean {
  const l = ctx.locate(id);
  if (!l) return false;
  const c = core(l.t);
  return inside(pt, { x: c.x[l.row], y: c.y[l.row] }, c.w[l.row], c.h[l.row]);
}
const ids = (ctx: Ctx, tag: string): number[] => ctx.rows(tag).map(({ t, row }) => t.ids[row]);
function shuffle<T>(ctx: Ctx, a: T[]): T[] {
  for (let i = a.length - 1; i > 0; i--) {
    const j = ctx.rng.int(0, i);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
function weighted(ctx: Ctx, weights: number[]): number {
  const total = weights.reduce((s, w) => s + w, 0);
  let r = ctx.rng.next() * total;
  for (let i = 0; i < weights.length; i++) if ((r -= weights[i]) < 0) return i;
  return weights.length - 1;
}

/** 유물 효과의 합 */
function relicSum(ctx: Ctx, p: P, key: keyof Relic): number {
  let s = 0;
  for (const id of list(vars(ctx.game)[V.relics])) {
    const v = p.relics[id]?.[key];
    if (typeof v === "number") s += v;
  }
  return s;
}
function addRelic(ctx: Ctx, p: P, id: string) {
  const v = vars(ctx.game);
  v[V.relics] = join([...list(v[V.relics]), id]);
  const r = p.relics[id];
  if (r?.maxHp) {
    v[V.maxHp] += r.maxHp;
    v[V.hp] += r.maxHp;
  }
  v[V.relicText] = list(v[V.relics])
    .map((r2) => p.relics[r2]?.name ?? r2)
    .join(" · ");
}
/** 아직 없는 유물 하나 (없으면 "") */
function newRelic(ctx: Ctx, p: P): string {
  const have = new Set(list(vars(ctx.game)[V.relics]));
  const left = Object.keys(p.relics).filter((r) => !have.has(r));
  return left.length ? left[ctx.rng.int(0, left.length - 1)] : "";
}
/** 희귀도 비율로 보상 카드 count 장 (같은 카드 없이) */
function rollCards(ctx: Ctx, p: P, count: number, rarity: number[]): string[] {
  const out: string[] = [];
  for (let tries = 0; out.length < count && tries < 200; tries++) {
    const r = weighted(ctx, rarity) + 1;
    const pool = Object.keys(p.cards).filter((id) => p.cards[id].rarity === r && !out.includes(id));
    if (pool.length) out.push(pool[ctx.rng.int(0, pool.length - 1)]);
  }
  return out;
}

// ---------------------------------------------------------------- 카드 엔티티

/** 카드 설명의 $이름 을 지금 수치로 바꾼다 (피해는 힘·약화를 반영) */
function cardText(card: CardDef, str: number, weak: boolean): string {
  const dmg = (base: number) => {
    const d = Math.max(0, base + str);
    return weak ? Math.floor((d * 3) / 4) : d;
  };
  return card.text.replace(/\$([a-zA-Z]+)/g, (_, k: string) => {
    if (k === "dmg") return String(dmg(n0(card.dmg)));
    const v = card[k as keyof Effect];
    return typeof v === "number" ? String(v) : `$${k}`;
  });
}

/** 카드 하나 (틀 + 그림·비용·이름·설명 자식). 번호는 card 컴포넌트에 */
function spawnCard(ctx: Ctx, p: P, id: string, x: number, y: number, prefab = p.prefabs.card): number {
  const card = cardOf(p, id);
  const lay = p.layout;
  const e = ctx.spawn(prefab, { pos: { x, y } });
  ctx.setField(e, F.card.id, id);
  ctx.setField(e, F.card.tx, x);
  ctx.setField(e, F.card.ty, y);
  const frame = card.type === "attack" ? p.pictures.cardAttack : card.type === "skill" ? p.pictures.cardSkill : p.pictures.cardPower;
  paint(ctx, e, frame);
  const h = lay.cardH;
  const art = child(ctx, p.prefabs.cardArt, e, 0, -h * 0.12, x, y);
  paint(ctx, art, card.art);
  const cost = child(ctx, p.prefabs.cardCost, e, -lay.cardW / 2 + 14, -h / 2 + 14, x, y);
  ctx.setField(cost, F.label.text, String(card.cost));
  const name = child(ctx, p.prefabs.cardName, e, 8, -h / 2 + 14, x, y);
  ctx.setField(name, F.label.text, card.name);
  const text = child(ctx, p.prefabs.cardText, e, 0, h * 0.29, x, y);
  ctx.setField(text, F.label.text, cardText(card, 0, false));
  ctx.setField(e, F.card.text, text);
  return e;
}
/** 카드를 (x, y) 쪽으로 다가가게 할 목표 */
function aim(ctx: Ctx, e: number, x: number, y: number) {
  setN(ctx, e, F.card.tx, x);
  setN(ctx, e, F.card.ty, y);
}
/** 카드가 목표 자리로 미끄러진다 (자식은 followParent 가 따라온다) */
function glide(ctx: Ctx, p: P) {
  const k = p.timing.lerp;
  for (const { t, row } of ctx.rows(C.card)) {
    const c = core(t);
    const tx = numCol(t, F.card.tx), ty = numCol(t, F.card.ty), wait = numCol(t, F.card.wait);
    if (!tx || !ty) continue;
    if (wait && wait[row] > 0) {
      wait[row] -= 1;
      continue;
    }
    const dx = tx[row] - c.x[row], dy = ty[row] - c.y[row];
    c.x[row] = Math.abs(dx) < 0.5 ? tx[row] : c.x[row] + dx * k;
    c.y[row] = Math.abs(dy) < 0.5 ? ty[row] : c.y[row] + dy * k;
  }
}

// ---------------------------------------------------------------- 싸우는 자 (주인공·적)

interface Fighter {
  id: number;
  hp: number;
  maxHp: number;
  block: number;
  str: number;
  weak: number;
  vuln: number;
  poison: number;
}
const FIELDS = ["hp", "maxHp", "block", "str", "weak", "vuln", "poison"] as const;
function fighter(ctx: Ctx, id: number): Fighter {
  const f: Fighter = { id, hp: 0, maxHp: 0, block: 0, str: 0, weak: 0, vuln: 0, poison: 0 };
  for (const k of FIELDS) f[k] = getN(ctx, id, `fighter.${k}`);
  return f;
}
function save(ctx: Ctx, f: Fighter) {
  for (const k of FIELDS) setN(ctx, f.id, `fighter.${k}`, f[k]);
}
const heroId = (ctx: Ctx): number => ids(ctx, C.hero)[0] ?? 0;
/** 살아 있는 적 (자리 순) */
function foes(ctx: Ctx): number[] {
  return ids(ctx, C.foe)
    .filter((id) => getN(ctx, id, F.fighter.hp) > 0)
    .sort((a, b) => getN(ctx, a, F.foe.slot) - getN(ctx, b, F.foe.slot));
}

function popup(ctx: Ctx, p: P, at: number, text: string, color: string): number {
  const { x, y } = posOf(ctx, at);
  const e = ctx.spawn(p.prefabs.popup, { pos: { x: x + ctx.rng.int(-16, 16), y: y - 110 } });
  ctx.setField(e, F.label.text, text);
  ctx.setField(e, F.label.color, color);
  return e;
}

/** 공격 피해 계산 (힘·약화·취약) */
function damageOf(base: number, atk: Pick<Fighter, "str" | "weak">, tgt: Pick<Fighter, "vuln"> | undefined): number {
  let d = Math.max(0, base + atk.str);
  if (atk.weak > 0) d = Math.floor((d * 3) / 4);
  if (tgt && tgt.vuln > 0) d = Math.floor((d * 3) / 2);
  return d;
}
/** 피해를 준다 (방어도가 먼저 막는다). 막은 만큼·뚫은 만큼 글자와 이벤트 */
function hurt(ctx: Ctx, p: P, tgt: Fighter, amount: number, from: number) {
  const blocked = Math.min(tgt.block, amount);
  tgt.block -= blocked;
  const lost = amount - blocked;
  tgt.hp = Math.max(0, tgt.hp - lost);
  if (blocked > 0) ctx.emit(p.events.guard, tgt.id, from);
  if (lost > 0) {
    const tm = p.timing;
    ctx.emit(lost >= tm.bigHit ? p.events.bigHit : p.events.hit, tgt.id, from);
    if (tgt.id === heroId(ctx)) ctx.emit(p.events.hurt, tgt.id, from);
    const pop = popup(ctx, p, tgt.id, `-${lost}`, "#7a1010");
    ctx.setField(pop, F.label.size, tm.popupSize + Math.min(lost, tm.bigHit) * tm.popupGrow);
    setN(ctx, tgt.id, F.flash.ticks, tm.hitFlash);
  } else popup(ctx, p, tgt.id, "막음", "#1d3a6b");
}
/** 몸을 앞으로 한 번 내민다 (공격 연출) */
const lunge = (ctx: Ctx, p: P, id: number) => setN(ctx, id, F.fighter.kick, p.timing.lunge);

/** 싸우는 자 아래 정보 (체력 막대·글자·방어도·상태) */
function refreshFighter(ctx: Ctx, p: P, id: number) {
  const f = fighter(ctx, id);
  const bar = getN(ctx, id, F.fighter.bar), txt = getN(ctx, id, F.fighter.hpText), sh = getN(ctx, id, F.fighter.shield), st = getN(ctx, id, F.fighter.status);
  const l = ctx.locate(bar);
  if (l) {
    const full = getN(ctx, id, F.fighter.barW);
    const w = f.maxHp > 0 ? Math.max(0, Math.round((full * f.hp) / f.maxHp)) : 0;
    core(l.t).w[l.row] = w;
    setN(ctx, bar, F.parent.ox, -(full - w) / 2);
  }
  setText(ctx, txt, `${f.hp}/${f.maxHp}`);
  setText(ctx, sh, f.block > 0 ? String(f.block) : "");
  setAlpha(ctx, sh, f.block > 0 ? 1 : 0);
  const parts: string[] = [];
  if (f.str) parts.push(`힘 ${f.str}`);
  if (f.weak) parts.push(`약화 ${f.weak}`);
  if (f.vuln) parts.push(`취약 ${f.vuln}`);
  if (f.poison) parts.push(`독 ${f.poison}`);
  if (ctx.alive(st)) setText(ctx, st, parts.join(" · "));
  ctx.setField(id, F.look.tint, p.timing.poisonTint);
  setN(ctx, id, F.look.mix, f.poison > 0 ? p.timing.poisonMix : 0);
}

/** 싸우는 자 하나와 그 아래 정보 자식들을 만든다 */
function spawnFighter(ctx: Ctx, p: P, prefab: string, x: number, y: number, hp: number, maxHp: number, art: string): number {
  const e = ctx.spawn(prefab, { pos: { x, y } });
  paint(ctx, e, art);
  ctx.setField(e, F.tween.ticks, -ctx.rng.int(0, p.timing.breathe));
  ctx.setField(e, F.fighter.hp, hp);
  ctx.setField(e, F.fighter.maxHp, maxHp);
  ctx.setField(e, F.fighter.homeX, x);
  const lay = p.layout;
  const barW = lay.barW;
  const back = child(ctx, p.prefabs.barBack, e, 0, lay.barY, x, y);
  const bar = child(ctx, p.prefabs.barFill, e, 0, lay.barY, x, y);
  const hpText = child(ctx, p.prefabs.hpText, e, 0, lay.barY, x, y);
  const shield = child(ctx, p.prefabs.shield, e, -barW / 2 - lay.shieldDx, lay.barY, x, y);
  const status = child(ctx, p.prefabs.status, e, 0, lay.statusY, x, y);
  void back;
  ctx.setField(e, F.fighter.bar, bar);
  ctx.setField(e, F.fighter.barW, barW);
  ctx.setField(e, F.fighter.hpText, hpText);
  ctx.setField(e, F.fighter.shield, shield);
  ctx.setField(e, F.fighter.status, status);
  return e;
}

// ---------------------------------------------------------------- 전투

const pileOf = (ctx: Ctx, pile: string): number[] =>
  ids(ctx, C.card)
    .filter((id) => getS(ctx, id, F.card.pile) === pile)
    .sort((a, b) => getN(ctx, a, F.card.order) - getN(ctx, b, F.card.order));

function setPile(ctx: Ctx, id: number, pile: string, order: number) {
  const l = ctx.locate(id);
  const c = l && fieldCol(l.t, F.card.pile);
  if (l && c) c[l.row] = pile;
  else ctx.setField(id, F.card.pile, pile);
  setN(ctx, id, F.card.order, order);
}
function countPiles(ctx: Ctx) {
  const v = vars(ctx.game);
  v[V.drawN] = pileOf(ctx, "draw").length;
  v[V.discardN] = pileOf(ctx, "discard").length;
}

/** n 장 뽑는다 (뽑을 더미가 비면 버린 더미를 섞어 채운다). 손패는 maxHand 까지 */
function draw(ctx: Ctx, p: P, count: number) {
  for (let i = 0; i < count; i++) {
    const hand = pileOf(ctx, "hand");
    if (hand.length >= p.hero.maxHand) break;
    let pile = pileOf(ctx, "draw");
    if (!pile.length) {
      const dis = shuffle(ctx, pileOf(ctx, "discard"));
      if (!dis.length) break;
      dis.forEach((id, k) => {
        setPile(ctx, id, "draw", k);
        place(ctx, id, p.layout.drawX, p.layout.drawY);
        aim(ctx, id, p.layout.drawX, p.layout.drawY);
      });
      pile = dis;
    }
    const id = pile[0];
    setPile(ctx, id, "hand", ctx.game.tick * 100 + i);
    setN(ctx, id, F.card.wait, i * p.timing.drawStagger);
    ctx.emit(p.events.draw, id);
  }
  countPiles(ctx);
}

/** 카드를 버린 더미(또는 소멸)로 보낸다 */
function discard(ctx: Ctx, p: P, id: number, exhaust: boolean) {
  if (exhaust) {
    ctx.destroy(id);
    return;
  }
  setPile(ctx, id, "discard", ctx.game.tick * 100 + pileOf(ctx, "discard").length);
  aim(ctx, id, p.layout.discardX, p.layout.discardY);
}

/** 적의 다음 행동을 정해 머리 위에 보인다 */
function planMove(ctx: Ctx, p: P, id: number) {
  const kind = getS(ctx, id, F.foe.kind);
  const e = p.enemies[kind];
  const step = getN(ctx, id, F.foe.step);
  let next: number;
  if (e.pattern === "cycle") next = step < 0 ? 0 : (step + 1) % e.moves.length;
  else {
    next = ctx.rng.int(0, e.moves.length - 1);
    if (e.moves.length > 1 && next === step) next = (next + 1) % e.moves.length;
  }
  setN(ctx, id, F.foe.step, next);
  showIntent(ctx, p, id);
}
function showIntent(ctx: Ctx, p: P, id: number) {
  const kind = getS(ctx, id, F.foe.kind);
  const m = p.enemies[kind].moves[getN(ctx, id, F.foe.step)];
  const icon = getN(ctx, id, F.foe.intent);
  const hero = fighter(ctx, heroId(ctx));
  const me = fighter(ctx, id);
  const what = m.dmg ? "attack" : m.block ? "block" : m.str ? "buff" : "debuff";
  paint(ctx, icon, p.pictures.intent[what]);
  const hits = n0(m.hits) || 1;
  const d = damageOf(n0(m.dmg), me, hero);
  setText(ctx, icon, m.dmg ? (hits > 1 ? `${d}×${hits}` : String(d)) : "");
  setText(ctx, getN(ctx, icon, F.intent_info.name), m.name);
}

function startBattle(ctx: Ctx, p: P) {
  const v = vars(ctx.game);
  const lay = p.layout;
  const hero = spawnFighter(ctx, p, p.prefabs.hero, lay.heroX, lay.heroY, v[V.hp], v[V.maxHp], p.pictures.hero);
  ctx.setField(hero, F.fighter.str, relicSum(ctx, p, "startStr"));
  ctx.setField(hero, F.fighter.block, relicSum(ctx, p, "startBlock"));
  // 적: 방 종류에 맞는 묶음 하나
  const enc = p.encounters;
  const room = v[V.room];
  const pool = room === "boss" ? enc.boss : room === "elite" ? enc.elite : v[V.fights] < enc.easyFloors ? enc.easy : enc.hard;
  const group = list(pool[ctx.rng.int(0, pool.length - 1)]);
  const xs = lay.enemyX.slice(group.length === 1 ? 1 : group.length === 2 ? 0 : 0, group.length === 2 ? 2 : 3);
  const poison = relicSum(ctx, p, "startPoison");
  group.forEach((kind, i) => {
    const e = p.enemies[kind];
    if (!e) throw new Error(`없는 적 "${kind}"`);
    const hp = ctx.rng.int(e.hp[0], e.hp[1]);
    const x = group.length === 2 ? (lay.enemyX[0] + lay.enemyX[1]) / 2 + (i - 0.5) * (lay.enemyX[1] - lay.enemyX[0]) * 1.4 : xs[i];
    const id = spawnFighter(ctx, p, p.prefabs.enemy, x, lay.enemyY, hp, hp, e.art);
    ctx.setField(id, F.foe.kind, kind);
    ctx.setField(id, F.foe.slot, i);
    ctx.setField(id, F.foe.step, -1);
    ctx.setField(id, F.fighter.poison, poison);
    const icon = child(ctx, p.prefabs.intent, id, 0, -e.tall - 40, x, lay.enemyY);
    ctx.setField(id, F.foe.intent, icon);
    const nameTag = ctx.spawn(p.prefabs.status, { pos: { x, y: lay.enemyY - e.tall - 8 } });
    ctx.setField(nameTag, F.parent.id, id);
    ctx.setField(nameTag, F.parent.oy, -e.tall - 8);
    ctx.setField(icon, F.intent_info.name, nameTag);
  });
  ctx.spawn(p.prefabs.ring, { pos: { x: lay.hideX, y: lay.enemyY + lay.ringDy } });
  ctx.spawn(p.prefabs.cursor, { pos: { x: 0, y: lay.handY } });
  ctx.spawn(p.prefabs.endTurn, { pos: { x: lay.endX, y: lay.endY } });
  // 덱: 섞어서 뽑을 더미로
  shuffle(ctx, list(v[V.deck])).forEach((id, i) => {
    const e = spawnCard(ctx, p, id, lay.drawX, lay.drawY);
    ctx.setField(e, F.card.pile, "draw");
    ctx.setField(e, F.card.order, i);
  });
  v[V.turn] = 0;
  v[V.sel] = -1;
  v[V.target] = 0;
  v[V.drag] = false;
  v[V.phase] = "begin";
  v[V.timer] = 0;
  v[V.maxEnergy] = p.hero.energy + relicSum(ctx, p, "energy");
}

/** 주인공 턴 시작: 방어도 초기화·지속 효과·독·상태 감소·기력·뽑기 */
function heroTurn(ctx: Ctx, p: P) {
  const v = vars(ctx.game);
  const hero = fighter(ctx, heroId(ctx));
  v[V.turn] += 1;
  if (v[V.turn] > 1) hero.block = 0;
  hero.block += getN(ctx, hero.id, F.fighter.armor);
  if (hero.poison > 0) {
    hurt(ctx, p, hero, hero.poison, 0);
    hero.poison -= 1;
    ctx.emit(p.events.poison, hero.id);
  }
  if (v[V.turn] > 1) {
    if (hero.weak > 0) hero.weak -= 1;
    if (hero.vuln > 0) hero.vuln -= 1;
  }
  save(ctx, hero);
  const plague = getN(ctx, hero.id, F.fighter.plague);
  if (plague) for (const id of foes(ctx)) setN(ctx, id, F.fighter.poison, getN(ctx, id, F.fighter.poison) + plague);
  v[V.energy] = v[V.maxEnergy];
  draw(ctx, p, p.hero.hand + (v[V.turn] === 1 ? relicSum(ctx, p, "startDraw") : 0));
  v[V.sel] = -1;
  v[V.phase] = "hero";
  ctx.emit(p.events.turn, hero.id);
}

/** 카드를 쓸 수 있는가 (기력·대상) */
function canPlay(ctx: Ctx, p: P, cardId: number): boolean {
  return cardOf(p, getS(ctx, cardId, F.card.id)).cost <= vars(ctx.game)[V.energy];
}

/** 카드를 쓴다. target = 적 번호 (대상 없는 카드면 0) */
function playCard(ctx: Ctx, p: P, cardId: number, target: number) {
  const v = vars(ctx.game);
  const card = cardOf(p, getS(ctx, cardId, F.card.id));
  if (card.cost > v[V.energy]) {
    ctx.emit(p.events.deny, cardId);
    popup(ctx, p, heroId(ctx), "기력 부족", "#5b3a00");
    v[V.sel] = -1;
    return;
  }
  v[V.energy] -= card.cost;
  const hero = fighter(ctx, heroId(ctx));
  ctx.emit(p.events.play, cardId);
  const targets = card.target === "all" ? foes(ctx) : card.target === "enemy" && target ? [target] : [];
  if (card.loseHp) {
    hero.hp = Math.max(1, hero.hp - card.loseHp);
    popup(ctx, p, hero.id, `-${card.loseHp}`, "#7a1010");
  }
  if (card.gain) v[V.energy] += card.gain;
  if (card.gold) {
    v[V.gold] += card.gold;
    popup(ctx, p, hero.id, `+${card.gold} 금화`, "#7a5a10");
  }
  if (card.block) {
    hero.block += card.block;
    ctx.emit(p.events.guard, hero.id);
  }
  if (card.dmg || card.burst) lunge(ctx, p, hero.id);
  for (const t of targets) {
    const f = fighter(ctx, t);
    for (let h = 0; h < (n0(card.hits) || 1) && card.dmg; h++) hurt(ctx, p, f, damageOf(card.dmg, hero, f), hero.id);
    if (card.burst && f.poison > 0) hurt(ctx, p, f, f.poison * card.burst, hero.id);
    if (card.weak) f.weak += card.weak;
    if (card.vuln) f.vuln += card.vuln;
    if (card.poison) f.poison += card.poison;
    save(ctx, f);
  }
  if (card.str) hero.str += card.str;
  if (card.heal) {
    hero.hp = Math.min(hero.maxHp, hero.hp + card.heal);
    popup(ctx, p, hero.id, `+${card.heal}`, "#1f5f2a");
    ctx.emit(p.events.heal, hero.id);
  }
  save(ctx, hero);
  if (card.armor) setN(ctx, hero.id, F.fighter.armor, getN(ctx, hero.id, F.fighter.armor) + card.armor);
  if (card.plague) setN(ctx, hero.id, F.fighter.plague, getN(ctx, hero.id, F.fighter.plague) + card.plague);
  discard(ctx, p, cardId, card.type === "power" || !!card.exhaust);
  if (card.draw) draw(ctx, p, card.draw);
  for (const t of targets) if (getN(ctx, t, F.fighter.hp) <= 0) kill(ctx, p, t);
  v[V.sel] = -1;
  countPiles(ctx);
}
function kill(ctx: Ctx, p: P, id: number) {
  ctx.emit(p.events.die, id);
  paint(ctx, ctx.spawn(p.prefabs.ghost, { at: id }), getS(ctx, id, F.art.pic));
  ctx.destroy(id);
}

function endHeroTurn(ctx: Ctx, p: P) {
  const v = vars(ctx.game);
  for (const id of pileOf(ctx, "hand")) discard(ctx, p, id, false);
  v[V.sel] = -1;
  v[V.drag] = false;
  v[V.phase] = "foes";
  v[V.actor] = 0;
  v[V.timer] = p.timing.enemyGap;
  countPiles(ctx);
  // 적의 방어도는 적 턴이 시작될 때 사라진다
  for (const id of foes(ctx)) {
    const f = fighter(ctx, id);
    f.block = 0;
    if (f.poison > 0) {
      hurt(ctx, p, f, f.poison, 0);
      f.poison -= 1;
      ctx.emit(p.events.poison, id);
    }
    if (f.weak > 0) f.weak -= 1;
    if (f.vuln > 0) f.vuln -= 1;
    save(ctx, f);
    if (f.hp <= 0) kill(ctx, p, id);
  }
}

/** 적 하나가 정해 둔 행동을 한다 */
function foeAct(ctx: Ctx, p: P, id: number) {
  const m = p.enemies[getS(ctx, id, F.foe.kind)].moves[getN(ctx, id, F.foe.step)];
  const me = fighter(ctx, id);
  const hero = fighter(ctx, heroId(ctx));
  if (m.dmg) {
    lunge(ctx, p, id);
    for (let h = 0; h < (n0(m.hits) || 1); h++) hurt(ctx, p, hero, damageOf(m.dmg, me, hero), id);
  }
  if (m.block) {
    me.block += m.block;
    ctx.emit(p.events.guard, id);
  }
  if (m.str) me.str += m.str;
  if (m.weak) hero.weak += m.weak;
  if (m.vuln) hero.vuln += m.vuln;
  if (m.poison) hero.poison += m.poison;
  save(ctx, me);
  save(ctx, hero);
}

/** 손패 자리: 가운데 정렬, 많으면 겹친다. 고른 카드는 올라온다 */
function layoutHand(ctx: Ctx, p: P, hand: number[]) {
  const lay = p.layout;
  const v = vars(ctx.game);
  const n = hand.length;
  const step = Math.min(lay.cardW + 8, n > 1 ? (lay.handW - lay.cardW) / (n - 1) : 0);
  const hover = handAt(ctx, p, hand);
  hand.forEach((id, i) => {
    const off = i - (n - 1) / 2;
    const lifted = i === v[V.sel] ? lay.raise : i === hover && !v[V.drag] ? lay.raise / 2 : 0;
    if (v[V.drag] && i === v[V.sel] && ctx.pointer) aim(ctx, id, ctx.pointer.x, ctx.pointer.y);
    else aim(ctx, id, lay.handX + off * step, lay.handY + off * off * 1.5 - lifted);
  });
}
/** 포인터 아래의 손패 번호 (-1 = 없음). 겹치면 오른쪽(위에 그려진) 카드 */
function handAt(ctx: Ctx, p: P, hand: number[]): number {
  const pt = ctx.pointer;
  if (!pt) return -1;
  for (let i = hand.length - 1; i >= 0; i--) {
    const at = posOf(ctx, hand[i]);
    if (inside(pt, at, p.layout.cardW, p.layout.cardH)) return i;
  }
  return -1;
}
/** 포인터 아래의 적 (0 = 없음) */
function foeAt(ctx: Ctx, p: P): number {
  const pt = ctx.pointer;
  if (!pt) return 0;
  for (const id of foes(ctx)) {
    const at = posOf(ctx, id);
    const tall = p.enemies[getS(ctx, id, F.foe.kind)].tall;
    const pad = p.layout.foeHitPad;
    if (inside(pt, { x: at.x, y: at.y + pad / 2 - (tall + pad) / 2 }, p.layout.foeHitW, tall + pad)) return id;
  }
  return 0;
}

/** 지금 대상인 적 (없어졌으면 다음 적) */
function targetFoe(ctx: Ctx): number {
  const list2 = foes(ctx);
  if (!list2.length) return 0;
  const v = vars(ctx.game);
  v[V.target] = Math.min(Math.max(0, v[V.target]), list2.length - 1);
  return list2[v[V.target]];
}

function battle(ctx: Ctx, p: P) {
  const v = vars(ctx.game);
  const act = p.actions;
  if (!ids(ctx, C.hero).length) {
    startBattle(ctx, p);
    return;
  }
  const hero = heroId(ctx);
  glide(ctx, p);
  // 공격 연출: 앞으로 내밀었다 돌아온다
  for (const id of [hero, ...foes(ctx)]) {
    const kick = getN(ctx, id, F.fighter.kick);
    const home = getN(ctx, id, F.fighter.homeX);
    const dir = id === hero ? 1 : -1;
    if (kick > 0) setN(ctx, id, F.fighter.kick, kick - 1);
    const l = ctx.locate(id);
    if (l) core(l.t).x[l.row] = home + dir * p.timing.lungeStep * (kick > p.timing.lunge / 2 ? p.timing.lunge - kick : kick);
  }
  const hand = pileOf(ctx, "hand");
  const living = foes(ctx);

  if (v[V.phase] === "begin") {
    for (const id of living) planMove(ctx, p, id);
    heroTurn(ctx, p);
  } else if (v[V.phase] === "hero") {
    heroInput(ctx, p, hand);
  } else if (v[V.phase] === "foes") {
    if ((v[V.timer] -= 1) <= 0) {
      const actor = living[v[V.actor]];
      if (actor !== undefined) {
        foeAct(ctx, p, actor);
        v[V.actor] += 1;
        v[V.timer] = p.timing.enemyGap;
      } else {
        for (const id of living) planMove(ctx, p, id);
        heroTurn(ctx, p);
      }
    }
  } else if (v[V.phase] === "won" || v[V.phase] === "lost") {
    if ((v[V.timer] -= 1) <= 0) finishBattle(ctx, p);
  }

  // 승패
  const heroHp = getN(ctx, hero, F.fighter.hp);
  if (v[V.phase] !== "won" && v[V.phase] !== "lost") {
    if (heroHp <= 0) {
      v[V.phase] = "lost";
      v[V.timer] = p.timing.endDelay;
    } else if (!foes(ctx).length) {
      v[V.phase] = "won";
      v[V.timer] = p.timing.endDelay;
      ctx.emit(p.events.victory, hero);
    }
  }
  // 화면 갱신
  const handNow = pileOf(ctx, "hand");
  layoutHand(ctx, p, handNow);
  for (const id of pileOf(ctx, "draw")) aim(ctx, id, p.layout.drawX, p.layout.drawY);
  const h = fighter(ctx, hero);
  for (const id of handNow) {
    const card = cardOf(p, getS(ctx, id, F.card.id));
    const tgt = card.target === "enemy" ? targetFoe(ctx) : 0;
    const txt = getN(ctx, id, F.card.text);
    let shown = cardText(card, h.str, h.weak > 0);
    if (tgt && card.dmg && getN(ctx, tgt, F.fighter.vuln) > 0) shown = cardText({ ...card, dmg: Math.floor(((n0(card.dmg) + h.str) * 3) / 2) - h.str }, h.str, h.weak > 0);
    setText(ctx, txt, shown);
    setAlpha(ctx, id, card.cost <= v[V.energy] || v[V.phase] !== "hero" ? 1 : 0.55);
  }
  for (const id of [hero, ...foes(ctx)]) refreshFighter(ctx, p, id);
  for (const id of foes(ctx)) showIntent(ctx, p, id);
  // 선택 표시 (cursor: 고른 카드 아래, 키보드로 움직인다) · 대상 고리
  const cursor = ids(ctx, C.player)[0];
  const sel = v[V.sel];
  if (cursor !== undefined) {
    const at = sel >= 0 && handNow[sel] !== undefined ? posOf(ctx, handNow[sel]) : undefined;
    if (at) place(ctx, cursor, at.x, p.layout.handY + p.layout.cardH / 2 - 4);
    setAlpha(ctx, cursor, at ? 1 : 0);
  }
  const ring = ids(ctx, C.ring)[0];
  if (ring !== undefined) {
    const selCard = sel >= 0 ? handNow[sel] : undefined;
    const needs = selCard !== undefined && cardOf(p, getS(ctx, selCard, F.card.id)).target === "enemy";
    const hovered = v[V.drag] ? foeAt(ctx, p) : 0;
    const t = hovered || (needs ? targetFoe(ctx) : 0);
    const at = t ? posOf(ctx, t) : undefined;
    place(ctx, ring, at ? at.x : p.layout.hideX, p.layout.enemyY + p.layout.ringDy);
  }
}

/** 주인공 턴의 입력: 마우스(끌어 놓기·클릭)와 키보드 */
function heroInput(ctx: Ctx, p: P, hand: number[]) {
  const v = vars(ctx.game);
  const act = p.actions;
  const lay = p.layout;
  const pt = ctx.pointer;
  const endBtn = ids(ctx, C.end_turn)[0];
  const selCard = () => (v[V.sel] >= 0 ? hand[v[V.sel]] : undefined);
  const use = (cardId: number, foe: number) => {
    const card = cardOf(p, getS(ctx, cardId, F.card.id));
    if (card.target === "enemy" && !foe) return false;
    playCard(ctx, p, cardId, card.target === "enemy" ? foe : 0);
    return true;
  };
  // 키보드
  if (ctx.pressed.has("left")) v[V.sel] = hand.length ? (v[V.sel] <= 0 ? 0 : v[V.sel] - 1) : -1;
  if (ctx.pressed.has("right")) v[V.sel] = hand.length ? Math.min(hand.length - 1, v[V.sel] + 1) : -1;
  if (ctx.pressed.has("up")) v[V.target] -= 1;
  if (ctx.pressed.has("down")) v[V.target] += 1;
  if (ctx.pressed.has("up") || ctx.pressed.has("down")) {
    const n = foes(ctx).length;
    v[V.target] = n ? (v[V.target] + n) % n : 0;
  }
  if (ctx.pressed.has(act.play)) {
    const c = selCard();
    if (c !== undefined) use(c, targetFoe(ctx));
  }
  if (ctx.pressed.has(act.end)) {
    endHeroTurn(ctx, p);
    return;
  }
  // 마우스·터치
  if (ctx.pressed.has(act.click) && pt) {
    if (endBtn !== undefined && onBox(ctx, endBtn, pt)) {
      endHeroTurn(ctx, p);
      return;
    }
    const at = handAt(ctx, p, hand);
    if (at >= 0) {
      v[V.sel] = at;
      v[V.drag] = true;
      v[V.pressX] = Math.round(pt.x);
      v[V.pressY] = Math.round(pt.y);
    } else {
      const c = selCard();
      const foe = foeAt(ctx, p);
      if (c !== undefined) {
        const card = cardOf(p, getS(ctx, c, F.card.id));
        if (card.target === "enemy" && foe) use(c, foe);
        else if (card.target !== "enemy" && pt.y < lay.dropY) use(c, 0);
        else v[V.sel] = -1;
      } else if (foe) v[V.target] = foes(ctx).indexOf(foe);
    }
  }
  if (v[V.drag] && !ctx.input.has(act.click)) {
    v[V.drag] = false;
    const c = selCard();
    const moved = pt ? Math.abs(pt.x - v[V.pressX]) + Math.abs(pt.y - v[V.pressY]) > p.layout.dragSlop : false;
    if (c !== undefined && moved && pt) {
      const card = cardOf(p, getS(ctx, c, F.card.id));
      const foe = foeAt(ctx, p);
      const done = card.target === "enemy" ? foe !== 0 && use(c, foe) : pt.y < lay.dropY && use(c, 0);
      if (!done) v[V.sel] = -1;
    }
  }
}

function finishBattle(ctx: Ctx, p: P) {
  const v = vars(ctx.game);
  const hero = fighter(ctx, heroId(ctx));
  if (v[V.phase] === "lost" || hero.hp <= 0) {
    v[V.hp] = 0;
    ctx.goto("lose");
    return;
  }
  v[V.hp] = Math.min(v[V.maxHp], hero.hp + relicSum(ctx, p, "endHeal"));
  if (v[V.room] === "boss") {
    v[V.wins] += 1;
    ctx.goto("win");
    return;
  }
  const g = v[V.room] === "elite" ? p.rewards.eliteGold : p.rewards.gold;
  v[V.loot] = ctx.rng.int(g[0], g[1]);
  v[V.gold] += v[V.loot];
  v[V.lootRelic] = v[V.room] === "elite" ? newRelic(ctx, p) : "";
  if (v[V.lootRelic]) addRelic(ctx, p, v[V.lootRelic]);
  ctx.goto("reward");
}

// ---------------------------------------------------------------- 지도

const nodeX = (p: P, r: number) => p.map.x0 + r * p.map.dx;
const nodeY = (p: P, lane: number) => p.map.y0 + lane * p.map.dy;

/** 갈림길 지도를 만든다: map = 층마다 lanes 글자(방 종류, . 은 빈칸), links = 칸마다 다음 층으로 이어진 방향 비트(1 위·2 옆·4 아래) */
export function makeMap(ctx: Ctx, p: P): { map: string; links: string } {
  const { rows: R, lanes: Ln } = p.map;
  const types: string[] = Array<string>(R * Ln).fill(".");
  const links: number[] = Array<number>(R * Ln).fill(0);
  const starts = shuffle(
    ctx,
    Array.from({ length: Ln }, (_, i) => i),
  );
  for (let k = 0; k < p.map.paths; k++) {
    let lane = starts[k % Ln];
    for (let r = 0; r < R; r++) {
      types[r * Ln + lane] = "F";
      if (r === R - 1) break;
      let next = Math.min(Ln - 1, Math.max(0, lane + ctx.rng.int(-1, 1)));
      // 길이 엇갈리지 않게: 옆 칸이 반대로 건너가고 있으면 곧게 간다
      if (next === lane + 1 && links[r * Ln + lane + 1] & 1) next = lane;
      if (next === lane - 1 && links[r * Ln + lane - 1] & 4) next = lane;
      links[r * Ln + lane] |= next < lane ? 1 : next === lane ? 2 : 4;
      lane = next;
    }
  }
  const w = p.map.weights;
  for (let r = 0; r < R; r++)
    for (let lane = 0; lane < Ln; lane++) {
      const i = r * Ln + lane;
      if (types[i] === ".") continue;
      if (r === 0) types[i] = "F";
      else if (r === R - 1) types[i] = "R";
      else if (r === p.map.treasureRow) types[i] = "T";
      else {
        const ok = [w.fight, r >= p.map.eliteFrom ? w.elite : 0, r >= 2 && r !== R - 2 ? w.rest : 0, r >= 2 ? w.shop : 0, w.meet];
        types[i] = "FERSQ"[weighted(ctx, ok)];
      }
    }
  return { map: types.join(""), links: links.join("") };
}

/** 지금 갈 수 있는 칸 (보스는 rows*lanes) */
function choices(p: P, map: string, links: string, node: number): number[] {
  const { rows: R, lanes: Ln } = p.map;
  if (node < 0) return Array.from({ length: Ln }, (_, i) => i).filter((i) => map[i] !== ".");
  const r = Math.floor(node / Ln), lane = node % Ln;
  if (r === R - 1) return [R * Ln];
  const bits = Number(links[node]);
  const out: number[] = [];
  if (bits & 1) out.push((r + 1) * Ln + lane - 1);
  if (bits & 2) out.push((r + 1) * Ln + lane);
  if (bits & 4) out.push((r + 1) * Ln + lane + 1);
  return out;
}
function nodePos(p: P, node: number): { x: number; y: number } {
  const { rows: R, lanes: Ln } = p.map;
  if (node >= R * Ln) return { x: p.map.bossX, y: nodeY(p, (Ln - 1) / 2) };
  if (node < 0) return { x: p.map.startX, y: nodeY(p, (Ln - 1) / 2) };
  return { x: nodeX(p, Math.floor(node / Ln)), y: nodeY(p, node % Ln) };
}

function mapScreen(ctx: Ctx, p: P) {
  const v = vars(ctx.game);
  const { rows: R, lanes: Ln } = p.map;
  const act = p.actions;
  if (!ids(ctx, C.token).length) {
    // 그리기: 길(점선)·칸·말
    for (let i = 0; i < R * Ln; i++) {
      if ((v[V.map][i] ?? ".") === ".") continue;
      const from = nodePos(p, i);
      const nexts = Math.floor(i / Ln) === R - 1 ? [R * Ln] : choices(p, v[V.map], v[V.links], i);
      for (const j of nexts) {
        const to = nodePos(p, j);
        const steps = Math.max(2, Math.floor(Math.abs(to.x - from.x) / 12));
        for (let s = 1; s < steps; s++) ctx.spawn(p.prefabs.dot, { pos: { x: from.x + ((to.x - from.x) * s) / steps, y: from.y + ((to.y - from.y) * s) / steps } });
      }
    }
    for (let i = 0; i < R * Ln; i++) {
      const kind = v[V.map][i] ?? ".";
      if (kind === ".") continue;
      const at = nodePos(p, i);
      const e = ctx.spawn(p.prefabs.node[kind], { pos: at });
      ctx.setField(e, F.room.node, i);
      if (list(v[V.path]).includes(String(i))) ctx.setField(e, F.look.alpha, 0.45);
    }
    const boss = ctx.spawn(p.prefabs.node.B, { pos: nodePos(p, R * Ln) });
    ctx.setField(boss, F.room.node, R * Ln);
    for (const c of choices(p, v[V.map], v[V.links], v[V.node])) {
      const g = ctx.spawn(p.prefabs.glow, { pos: nodePos(p, c) });
      ctx.setField(g, F.room.node, c);
    }
    const here = nodePos(p, v[V.node]);
    ctx.spawn(p.prefabs.token, { pos: here });
    ctx.spawn(p.prefabs.mapDeck, { pos: { x: p.layout.mapDeckX, y: p.layout.mapDeckY } });
    v[V.pick] = 0;
    v[V.walking] = false;
    return;
  }
  const token = ids(ctx, C.token)[0];
  const open = choices(p, v[V.map], v[V.links], v[V.node]);
  const pt = ctx.pointer;
  // 덱 보기
  const deckBtn = ids(ctx, C.map_deck)[0];
  if (ctx.pressed.has(act.deck) || (ctx.pressed.has(act.click) && deckBtn !== undefined && onBox(ctx, deckBtn, pt))) {
    v[V.deckMode] = "view";
    ctx.push("deck");
    return;
  }
  // 고르기: 위·아래 키, 포인터를 올린 칸
  if (!v[V.walking]) {
    if (ctx.pressed.has("up")) v[V.pick] = Math.max(0, v[V.pick] - 1);
    if (ctx.pressed.has("down")) v[V.pick] = Math.min(open.length - 1, v[V.pick] + 1);
    const hover = open.findIndex((c) => inside(pt, nodePos(p, c), 52, 52));
    if (hover >= 0) v[V.pick] = hover;
    if (ctx.pressed.has(act.play) || (ctx.pressed.has(act.click) && hover >= 0)) v[V.walking] = true;
  }
  v[V.pick] = Math.min(Math.max(0, v[V.pick]), open.length - 1);
  const dest = open[v[V.pick]];
  for (const g of ids(ctx, C.halo)) setAlpha(ctx, g, getN(ctx, g, F.room.node) === dest ? 1 : 0.35);
  // 걷기: 오른쪽을 누르는 동안, 또는 고른 뒤 끝까지
  if (dest === undefined) return;
  if (v[V.walking] || ctx.input.has("right")) {
    const at = posOf(ctx, token), to = nodePos(p, dest);
    const dx = to.x - at.x, dy = to.y - at.y;
    const d = Math.sqrt(dx * dx + dy * dy);
    if (ctx.game.sceneTick % 12 === 0) ctx.emit(p.events.walk, token);
    if (d <= p.map.walk) {
      place(ctx, token, to.x, to.y);
      enterRoom(ctx, p, dest);
    } else place(ctx, token, at.x + (dx / d) * p.map.walk, at.y + (dy / d) * p.map.walk);
  }
}

function enterRoom(ctx: Ctx, p: P, node: number) {
  const v = vars(ctx.game);
  const { rows: R, lanes: Ln } = p.map;
  v[V.node] = node;
  v[V.path] = join([...list(v[V.path]), String(node)]);
  v[V.floor] += 1;
  v[V.bestFloor] = Math.max(v[V.bestFloor], v[V.floor]);
  const kind = node >= R * Ln ? "B" : v[V.map][node];
  ctx.emit(p.events.enter, node);
  if (kind === "F" || kind === "E" || kind === "B") {
    v[V.room] = kind === "B" ? "boss" : kind === "E" ? "elite" : "fight";
    v[V.fights] += 1;
    ctx.goto("battle");
  } else if (kind === "R") ctx.goto("rest");
  else if (kind === "S") ctx.goto("shop");
  else if (kind === "Q") {
    v[V.room] = "meet";
    ctx.goto("meet");
  } else {
    v[V.loot] = 0;
    v[V.lootRelic] = newRelic(ctx, p);
    if (v[V.lootRelic]) addRelic(ctx, p, v[V.lootRelic]);
    v[V.room] = "treasure";
    ctx.goto("reward");
  }
}

// ---------------------------------------------------------------- 보상·휴식·상점

/** 고를 카드를 버튼으로 (card 틀에 button 을 붙인 프리팹) */
function offerCards(ctx: Ctx, p: P, cards: string[], prices: number[], y: number) {
  const lay = p.layout;
  cards.forEach((id, i) => {
    const x = lay.handX + (i - (cards.length - 1) / 2) * lay.choiceDx;
    const e = spawnCard(ctx, p, id, x, y, p.prefabs.offer);
    ctx.setField(e, F.card.pile, "offer");
    ctx.setField(e, F.card.price, prices[i] ?? 0);
    if (prices[i]) {
      const tag = ctx.spawn(p.prefabs.price, { pos: { x, y: y + lay.cardH / 2 + lay.priceDy } });
      ctx.setField(tag, F.label.text, `${prices[i]} 금화`);
      ctx.setField(e, F.card.tag, tag);
    }
  });
}

function rewardScreen(ctx: Ctx, p: P) {
  const v = vars(ctx.game);
  if (ctx.game.sceneTick === 0) {
    if (v[V.room] !== "treasure") offerCards(ctx, p, rollCards(ctx, p, p.rewards.choices, v[V.room] === "elite" ? p.rewards.eliteRarity : p.rewards.rarity), [], p.layout.rewardY);
    v[V.lootHint] = v[V.room] !== "treasure" ? p.rewards.hint : "";
    v[V.lootText] = [v[V.loot] ? `금화 +${v[V.loot]}` : "", v[V.lootRelic] ? `유물: ${p.relics[v[V.lootRelic]].name}` : ""].filter(Boolean).join("   ");
    v[V.lootInfo] = v[V.lootRelic] ? p.relics[v[V.lootRelic]].text : "";
    if (v[V.lootRelic]) paint(ctx, ctx.spawn(p.prefabs.relicIcon, { pos: { x: p.layout.handX, y: p.layout.lootY } }), p.relics[v[V.lootRelic]].art);
    if (v[V.room] === "treasure") paint(ctx, ctx.spawn(p.prefabs.picture, { pos: { x: p.layout.handX, y: p.layout.rewardY + p.layout.cardH / 2 } }), p.pictures.treasure);
    return;
  }
  for (const ev of ctx.events(p.ui.pick)) {
    const id = getS(ctx, ev.a, F.card.id);
    if (id) v[V.deck] = join([...list(v[V.deck]), id]);
    ctx.goto("map");
  }
}

/** 만남 방: 인물 그림·이야기·선택지 버튼. 고르면 효과를 주고 지도로 */
function meetScreen(ctx: Ctx, p: P) {
  const v = vars(ctx.game);
  if (ctx.game.sceneTick === 0) {
    const who = Object.keys(p.npcs);
    v[V.meetNpc] = who[ctx.rng.int(0, who.length - 1)];
  }
  const npc = p.npcs[v[V.meetNpc]];
  const meet = p.meetings[npc.meet];
  const lay = p.layout;
  if (ctx.game.sceneTick === 0) {
    paint(ctx, ctx.spawn(p.prefabs.picture, { pos: { x: lay.npcX, y: lay.npcY } }), npc.art);
    v[V.meetName] = npc.name;
    v[V.meetText] = meet.text;
    meet.options.forEach((o, i) => {
      const b = ctx.spawn(p.prefabs.meetOption, { pos: { x: lay.meetX, y: lay.meetY + i * lay.meetDy } });
      ctx.setField(b, F.label.text, o.label);
      ctx.setField(b, F.option.what, String(i));
      if (i === 0) ctx.setField(b, F.button.focused, true);
    });
    return;
  }
  for (const ev of ctx.events(p.ui.pick)) {
    const o = meet.options[Number(getS(ctx, ev.a, F.option.what))];
    if (!o) continue;
    if (o.gold && v[V.gold] + o.gold < 0) {
      ctx.emit(p.events.deny, ev.a);
      continue;
    }
    v[V.gold] += o.gold ?? 0;
    if (o.hp) v[V.hp] = Math.max(1, v[V.hp] + o.hp);
    if (o.maxHp) {
      v[V.maxHp] += o.maxHp;
      v[V.hp] += o.maxHp;
    }
    if (o.heal) {
      v[V.hp] = Math.min(v[V.maxHp], v[V.hp] + o.heal);
      ctx.emit(p.events.heal, ev.a);
    }
    const deck = list(v[V.deck]);
    if (o.card) deck.push(...rollCards(ctx, p, 1, [1, 2, 3].map((r) => (r === o.card ? 1 : 0))));
    for (let k = 0; k < (o.upgrade ?? 0); k++) {
      const can = deck.map((id, i) => (canUpgrade(p, id) ? i : -1)).filter((i) => i >= 0);
      if (can.length) {
        const i = can[ctx.rng.int(0, can.length - 1)];
        deck[i] = `${deck[i]}+`;
      }
    }
    for (let k = 0; k < (o.remove ?? 0); k++) {
      const i = deck.findIndex((id) => cardOf(p, id).rarity === 0);
      if (i >= 0 && deck.length > 1) deck.splice(i, 1);
    }
    v[V.deck] = join(deck);
    if (o.relic) {
      const r = newRelic(ctx, p);
      if (r) addRelic(ctx, p, r);
    }
    if (o.gold) ctx.emit(p.events.buy, ev.a);
    ctx.goto("map");
    return;
  }
}

function restScreen(ctx: Ctx, p: P) {
  const v = vars(ctx.game);
  if (v[V.deckPicked] !== "") {
    const deck = list(v[V.deck]);
    const i = deck.indexOf(v[V.deckPicked]);
    if (i >= 0) deck[i] = `${deck[i]}+`;
    v[V.deck] = join(deck);
    v[V.deckPicked] = "";
    ctx.goto("map");
    return;
  }
  for (const ev of ctx.events(p.ui.pick)) {
    const what = getS(ctx, ev.a, F.option.what);
    if (what === "heal") {
      v[V.hp] = Math.min(v[V.maxHp], v[V.hp] + Math.floor((v[V.maxHp] * p.rest.healPct) / 100));
      ctx.emit(p.events.heal, ev.a);
      ctx.goto("map");
    } else if (what === "upgrade") {
      v[V.deckMode] = "upgrade";
      ctx.push("deck");
    }
  }
}

function shopScreen(ctx: Ctx, p: P) {
  const v = vars(ctx.game);
  if (ctx.game.sceneTick === 0) {
    const cards = rollCards(ctx, p, p.shop.cards, p.shop.rarity);
    const prices = cards.map((id) => p.shop.price[p.cards[id].rarity - 1] + ctx.rng.int(-p.shop.jitter, p.shop.jitter));
    offerCards(ctx, p, cards, prices, p.layout.choiceY);
    v[V.shopRelic] = newRelic(ctx, p);
    v[V.shopRelicText] = v[V.shopRelic] ? `${p.relics[v[V.shopRelic]].name}: ${p.relics[v[V.shopRelic]].text}` : "";
    return;
  }
  if (v[V.deckPicked] !== "") {
    const deck = list(v[V.deck]);
    const i = deck.indexOf(v[V.deckPicked]);
    if (i >= 0 && v[V.gold] >= p.shop.remove) {
      deck.splice(i, 1);
      v[V.gold] -= p.shop.remove;
      v[V.removed] = true;
      ctx.emit(p.events.buy, 0);
    }
    v[V.deck] = join(deck);
    v[V.deckPicked] = "";
  }
  for (const ev of ctx.events(p.ui.pick)) {
    const what = getS(ctx, ev.a, F.option.what);
    const cardId = getS(ctx, ev.a, F.card.id);
    if (cardId) {
      const price = getN(ctx, ev.a, F.card.price);
      if (v[V.gold] < price) {
        ctx.emit(p.events.deny, ev.a);
        continue;
      }
      v[V.gold] -= price;
      v[V.deck] = join([...list(v[V.deck]), cardId]);
      ctx.emit(p.events.buy, ev.a);
      const tag = getN(ctx, ev.a, F.card.tag);
      if (tag) ctx.destroy(tag);
      ctx.destroy(ev.a);
    } else if (what === "relic") {
      if (!v[V.shopRelic] || v[V.gold] < p.shop.relic) {
        ctx.emit(p.events.deny, ev.a);
        continue;
      }
      v[V.gold] -= p.shop.relic;
      addRelic(ctx, p, v[V.shopRelic]);
      v[V.shopRelic] = "";
      v[V.shopRelicText] = "팔렸습니다";
      ctx.emit(p.events.buy, ev.a);
      ctx.destroy(ev.a);
    } else if (what === "remove") {
      if (v[V.removed] || v[V.gold] < p.shop.remove) {
        ctx.emit(p.events.deny, ev.a);
        continue;
      }
      v[V.deckMode] = "remove";
      ctx.push("deck");
    } else if (what === "leave") ctx.goto("map");
  }
}

// ---------------------------------------------------------------- 덱 보기 (올린 씬: 휠·위아래로 넘기고, 고르는 모드면 카드 하나를 고른다)

function deckScreen(ctx: Ctx, p: P) {
  const v = vars(ctx.game);
  const lay = p.layout;
  const act = p.actions;
  const mode = v[V.deckMode];
  const deck = list(v[V.deck]);
  const pickable = (id: string) => mode === "view" || (mode === "upgrade" ? canUpgrade(p, id) : true);
  if (ctx.game.sceneTick === 0) {
    const order = deck.map((id, i) => ({ id, i })).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : a.i - b.i));
    order.forEach(({ id }, k) => {
      const e = spawnCard(ctx, p, id, 0, 0);
      ctx.setField(e, F.card.pile, "list");
      ctx.setField(e, F.card.order, k);
      if (!pickable(id)) ctx.setField(e, F.look.alpha, 0.35);
    });
    ctx.spawn(p.prefabs.cursor, { pos: { x: lay.hideX, y: 0 } });
    ctx.spawn(p.prefabs.close, { pos: { x: lay.closeX, y: lay.closeY } });
    v[V.scroll] = 0;
    v[V.listSel] = mode === "view" ? -1 : 0;
    v[V.deckTitle] = mode === "upgrade" ? "강화할 카드를 고르세요" : mode === "remove" ? `없앨 카드를 고르세요 (${p.shop.remove} 금화)` : `덱 ${deck.length}장`;
    return;
  }
  const cards = pileOf(ctx, "list");
  const rows = Math.ceil(cards.length / lay.deckCols);
  const maxScroll = Math.max(0, lay.deckY0 + (rows - 1) * lay.deckDy + lay.cardH / 2 + lay.deckPad - lay.screenH);
  const close = ids(ctx, C.close)[0];
  const pt = ctx.pointer;
  if (ctx.pressed.has(act.back) || (ctx.pressed.has(act.click) && close !== undefined && onBox(ctx, close, pt))) {
    v[V.deckPicked] = "";
    ctx.pop();
    return;
  }
  // 넘기기: 휠·위아래 (고르는 모드면 위아래는 고른 카드를 옮긴다)
  if (ctx.pressed.has(act.scrollDown)) v[V.scroll] += lay.scrollStep;
  if (ctx.pressed.has(act.scrollUp)) v[V.scroll] -= lay.scrollStep;
  if (mode === "view") {
    if (ctx.input.has("down")) v[V.scroll] += lay.scrollStep / 8;
    if (ctx.input.has("up")) v[V.scroll] -= lay.scrollStep / 8;
  } else {
    const n = cards.length;
    const dirs: [string, number][] = [
      ["left", -1],
      ["right", 1],
      ["up", -lay.deckCols],
      ["down", lay.deckCols],
    ];
    for (const [a, d] of dirs) if (ctx.pressed.has(a)) v[V.listSel] = Math.min(n - 1, Math.max(0, v[V.listSel] + d));
    const selRow = Math.floor(v[V.listSel] / lay.deckCols);
    const y = lay.deckY0 + selRow * lay.deckDy - v[V.scroll];
    if (y + lay.cardH / 2 > lay.screenH) v[V.scroll] += y + lay.cardH / 2 - (lay.screenH - lay.deckPad);
    if (y - lay.cardH / 2 < lay.deckTop) v[V.scroll] -= lay.deckTop - (y - lay.cardH / 2);
  }
  v[V.scroll] = Math.min(maxScroll, Math.max(0, v[V.scroll]));
  cards.forEach((e, k) => {
    const x = lay.deckX0 + (k % lay.deckCols) * lay.deckDx;
    const y = lay.deckY0 + Math.floor(k / lay.deckCols) * lay.deckDy - v[V.scroll];
    place(ctx, e, x, y);
    aim(ctx, e, x, y);
    if (mode !== "view" && pt && y > lay.deckTop && inside(pt, { x, y }, lay.cardW, lay.cardH)) {
      v[V.listSel] = k;
      if (ctx.pressed.has(act.click) && pickable(getS(ctx, e, F.card.id))) choose(e);
    }
  });
  const cursor = ids(ctx, C.player)[0];
  const cur = cards[v[V.listSel]];
  if (cursor !== undefined) {
    const at = cur !== undefined ? posOf(ctx, cur) : undefined;
    if (at) place(ctx, cursor, at.x, at.y + lay.cardH / 2 - 4);
    setAlpha(ctx, cursor, at ? 1 : 0);
  }
  if (mode !== "view" && ctx.pressed.has(act.play) && cur !== undefined && pickable(getS(ctx, cur, F.card.id))) choose(cur);
  function choose(e: number) {
    v[V.deckPicked] = getS(ctx, e, F.card.id);
    ctx.emit(p.events.enter, e);
    ctx.pop();
  }
}

// ---------------------------------------------------------------- 원정 시작·끝

function newRun(ctx: Ctx, p: P) {
  const v = vars(ctx.game);
  v[V.hp] = p.hero.hp;
  v[V.maxHp] = p.hero.hp;
  v[V.gold] = p.hero.gold;
  v[V.deck] = join(p.starter);
  v[V.relics] = "";
  v[V.relicText] = "";
  v[V.node] = -1;
  v[V.path] = "";
  v[V.floor] = 0;
  v[V.fights] = 0;
  const m = makeMap(ctx, p);
  v[V.map] = m.map;
  v[V.links] = m.links;
  const first = Object.keys(p.relics)[0];
  if (first) addRelic(ctx, p, first);
}

const inkRun = system(
  shape,
  "잉크바운드 한 판: 타이틀에서 원정을 만들고(start 이벤트), 지도·전투·보상·휴식·상점·덱 보기 씬을 씬 이름(title·map·battle·reward·rest·shop·deck)에 따라 돌린다",
  (ctx, p) => {
    switch (ctx.game.scene) {
      case "title":
        if (ctx.events(p.ui.pick).length) {
          newRun(ctx, p);
          ctx.goto("map");
        }
        return;
      case "map":
        return mapScreen(ctx, p);
      case "battle":
        return battle(ctx, p);
      case "reward":
        return rewardScreen(ctx, p);
      case "meet":
        return meetScreen(ctx, p);
      case "rest":
        return restScreen(ctx, p);
      case "shop":
        return shopScreen(ctx, p);
      case "deck":
        return deckScreen(ctx, p);
      default:
        return;
    }
  },
  { pointer: true },
);

const inkArt = system({}, "art.pic 을 sprite 로 옮긴다. 이번 틱에 생긴 엔티티(쓰러진 적의 ghost 등)도 그려지기 전에 제 그림을 갖도록 맨 뒤에 둔다", (ctx) => {
  applyArt(ctx);
});

export const systems: SystemRegistry = { inkRun, inkArt };
