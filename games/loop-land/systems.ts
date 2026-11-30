// 루프 랜드 전용 시스템 (게임 규칙): 공원 차리기, 카메라·커서·도구 막대, 롤러코스터 트랙 짓기와 열차 달리기, 손님(필요·길 찾기·줄·타기·먹기·쓰레기), 가게·청소부, 돈·평점·목표.
// 공원 지도는 game.json tilemap (길 = 걷는 칸, 나머지 = 막힌 칸이라 손님 길 찾기 ctx.path 가 길로만 다닌다), 수치·가게·놀이기구 종류는 각 시스템의 with.
import { core, fieldCol, numCol, type SystemTable } from "../../engine/sim/ecs.ts";
import { angleOf, clamp, cosSin, len } from "../../engine/sim/math.ts";
import { arr, bool, emits, num, obj, opt, ref, str, system, type Infer, type Resolved } from "../../engine/sim/params.ts";
import { screenRay } from "../../engine/sim/spatial.ts";
import { tileAt } from "../../engine/sim/tilemap.ts";
import type { Ctx, GameDef, SystemRegistry } from "../../engine/sim/types.ts";
import { C, F, V, vars } from "./components.gen.ts";

// ───────────────────────── 공용 도우미 ─────────────────────────

type Pt = { x: number; y: number };
const smooth = (t: number) => t * t * (3 - 2 * t);

/** 엔티티 하나의 행 (살아 있을 때) */
function row(ctx: Ctx, id: number) {
  const l = ctx.locate(id);
  return l ? { t: l.t, r: l.row, c: core(l.t) } : undefined;
}
/** 숫자 필드 읽기 (없으면 d) */
function getNum(ctx: Ctx, id: number, path: string, d = 0): number {
  const l = ctx.locate(id);
  return l ? (numCol(l.t, path)?.[l.row] ?? d) : d;
}
function getStr(ctx: Ctx, id: number, path: string): string {
  const l = ctx.locate(id);
  const v = l ? fieldCol(l.t, path)?.[l.row] : undefined;
  return typeof v === "string" ? v : "";
}
/** 그림 바꾸기 (같으면 그대로: 클립을 처음부터 다시 틀지 않는다) */
function setSprite(ctx: Ctx, id: number, sprite: string) {
  const w = row(ctx, id);
  if (w && w.c.sprite[w.r] !== sprite) w.c.sprite[w.r] = sprite;
}
function setPos(ctx: Ctx, id: number, x: number, y: number) {
  const w = row(ctx, id);
  if (w) (w.c.x[w.r] = x), (w.c.y[w.r] = y), (w.c.vx[w.r] = 0), (w.c.vy[w.r] = 0);
}
function posOf(ctx: Ctx, id: number): Pt | undefined {
  const w = row(ctx, id);
  return w ? { x: w.c.x[w.r], y: w.c.y[w.r] } : undefined;
}
/** 프리팹을 바닥 자리 (x, y), 높이 z, 방향 angle 로 만든다 (look·height 는 모든 모델 프리팹에 있다) */
function put(ctx: Ctx, prefab: string, x: number, y: number, angle = 0, z = 0, scale = 1): number {
  const id = ctx.spawn(prefab, { pos: { x, y } });
  if (angle) ctx.setField(id, "look.angle", angle);
  if (z) ctx.setField(id, "height.z", z);
  if (scale !== 1) ctx.setField(id, "look.scale", scale);
  return id;
}
/** 쿼터니언 (x, y, z, w) 곱 a·b */
type Quat = [number, number, number, number];
function qmul(a: Quat, b: Quat): Quat {
  return [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
}
/** 바닥에서 yaw 도(시계 방향) 돌고 앞쪽이 pitch 도 들린 자세 */
function yawPitch(yaw: number, pitch: number): Quat {
  const [cy, sy] = cosSin(yaw / 2), [cp, sp] = cosSin(pitch / 2);
  return qmul([0, 0, sy, cy], [0, -sp, 0, cp]);
}
/** 쿼터니언으로 벡터 돌리기 */
function qrot(q: Quat, v: [number, number, number]): [number, number, number] {
  const [x, y, z, w] = q;
  const tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0]);
  return [v[0] + w * tx + (y * tz - z * ty), v[1] + w * ty + (z * tx - x * tz), v[2] + w * tz + (x * ty - y * tx)];
}

// ───────────────────────── 설정 (game.json with) ─────────────────────────

const lotShape = obj({ name: str(), x: num("왼쪽 위 칸 (타일)"), y: num(), cols: num("트랙 칸 수 (가로)"), rows: num(), sx: num("역 칸 (트랙 칸)"), sy: num(), side: num("줄 서는 길가 쪽: 1 = 아래, -1 = 위") });
const coasterShape = obj({
  key: str(),
  name: str(),
  icon: ref("prefab", "목록 아이콘 프리팹"),
  cost: num("역 짓는 값"),
  piece: num("트랙 한 칸 값"),
  lift: num("트랙 높이 (모델 단위, 행잉·모노레일은 공중)"),
  excite: num("흥분도 배수"),
  intense: num("강도 배수"),
  loops: bool("루프를 놓을 수 있는가"),
  cars: arr(ref("prefab"), "열차 칸 (앞부터)"),
  seats: num("칸마다 자리"),
  ride: num("손님이 앉는 높이 (모델 단위, 레일 기준)"),
  support: str("기둥 모델 앞이름 (support_small·support_large)"),
  unlock: num("열리는 목표 번호 (0 = 처음부터)"),
  hang: opt(bool("열차가 레일 아래에 매달린다")),
  hideRiders: opt(bool("탄 손님을 숨긴다 (지붕 덮인 칸)")),
  note: str(),
});
const shopShape = obj({
  key: str(),
  name: str(),
  icon: ref("prefab", "목록 아이콘 프리팹"),
  stall: ref("prefab"),
  sign: opt(ref("prefab")),
  menu: arr(ref("prefab"), "파는 것 (손님이 들고 다닌다)"),
  props: arr(ref("prefab"), "가게 둘레 소품"),
  cost: num(),
  price: num("하나 값 (0 = 무료)"),
  hunger: num("배고픔을 줄이는 양"),
  thirst: num("목마름을 줄이는 양"),
  toilet: bool("화장실"),
  fun: num("주변 손님 기분 (안내소)"),
  unlock: num(),
  kind: str("food·drink·toilet·info·bench·bin·deco"),
});
const parkShape = {
  tile: num("타일 한 변 (월드 px, 모델 1 단위)"),
  lots: arr(lotShape),
  coasters: arr(coasterShape),
  shops: arr(shopShape),
  litter: arr(ref("prefab"), "손님이 버리는 쓰레기"),
  guests: arr(ref("prefab"), "손님 모델 프리팹 (클립 애니메이션 이름은 <프리팹>_<클립>)"),
  chairs: arr(ref("prefab"), "휠체어"),
  staffPrefab: ref("prefab"),
  staffSkin: str("청소부 클립 애니메이션 앞이름 (<앞이름>_walk 등)"),
  staffCart: ref("prefab", "청소부가 미는 쓰레기통"),
  staffCost: num("청소부 고용 값"),
  staffWage: num("청소부 하루 품삯"),
  entryFee: num("입장료"),
  dayTicks: num("하루 길이 (틱, 1배속)"),
  days: num("축제 날 (마감)"),
  goalGuests: num(),
  goalRating: num(),
  goals: arr(obj({ text: str(), kind: str("ride·shops·guests·loop·rating·rides"), need: num(), reward: num() })),
  startMoney: num(),
  bankruptDays: num("빚진 채로 버티는 날 수"),
  walk: num("손님 걷는 빠르기 (px/초)"),
  maxGuests: num("공원 수용 한도 기본"),
  perRide: num("놀이기구 하나당 수용 한도 (기본)"),
  perExcite: num("놀이기구 흥분도 1 마다 더 오는 손님"),
  perShop: num("가게 하나당 수용 한도"),
  arrive: num("손님이 오는 빠르기 (초당, 평점 70 기준)"),
  gravity: num("열차 중력 (모델 단위/초²)"),
  minSpeed: num("열차 최소 속력"),
  liftSpeed: num("체인 리프트 속력"),
  loadTicks: num("역에서 태우는 틱"),
  events: obj({
    lay: emits("트랙 조각을 놓음"),
    opened: emits("놀이기구 개장"),
    dispatch: emits("열차 출발"),
    cheer: emits("손님이 기뻐함"),
    boo: emits("손님이 실망함"),
    cash: emits("돈을 받음"),
    build: emits("가게·코스터·청소부"),
    litter: emits("쓰레기를 버림"),
    sweep: emits("청소부가 쓰레기를 주움"),
    goal: emits("목표 달성"),
    day: emits("하루가 지남"),
    win: emits(),
    lose: emits(),
  }),
  ui: obj({ pick: ref("event", "패널 버튼이 내는 이벤트 (focus event)") }),
  demoTrack: opt(str("타이틀 화면에 미리 지어 둘 트랙")),
  entranceX: num("입구 문 칸 (가로, 맨 아래 줄)"),
  startShops: arr(obj({ shop: str(), x: num("칸"), y: num() }), "처음부터 놓여 있는 시설"),
  demoShops: arr(obj({ shop: str(), x: num("칸"), y: num() }), "타이틀 화면에 놓을 가게"),
  demoEye: obj({ x: num("타이틀 화면 카메라 칸"), y: num() }),
  loopGravity: num("루프 안 중력 배수 (낮을수록 넘기 쉽다)"),
  queueMax: num("놀이기구 줄 최대 길이"),
  price: obj({ min: num("놀이기구 요금 최소"), base: num(), perExcite: num("흥분도 1 마다 더하는 요금") }),
  rating: obj({ mood: num("손님 기분 평균 배수"), perRide: num("열린 놀이기구 하나당 점수"), maxRides: num("점수를 주는 놀이기구 수 상한"), litter: num("쓰레기 하나당 깎는 점수"), noRides: num("놀이기구가 없을 때 깎는 점수") }),
  upkeep: obj({ ride: num("놀이기구 하루 유지비 (짓는 값 비율)"), shop: num("가게 하나 하루 유지비") }),
  guestMoney: obj({ min: num("손님이 가져오는 돈"), max: num() }),
  chairChance: num("손님이 휠체어를 탈 확률"),
  zoom: obj({ min: num("카메라 거리"), max: num(), step: num() }),
};

// ───────────────────────── 트랙 기하 ─────────────────────────
// 트랙 칸 = 타일 4 개. 조각은 칸 변 가운데(노드)에서 들어와 다른 변 가운데로 나간다. 단위는 모델 단위(= 타일), 높이 단위도 같다.
// 모델의 앞(+x)·오른쪽(+y)·위(+z). 원본 조각은 모두 오른쪽으로 돌거나 올라가고, 왼쪽·내리막은 원본을 거꾸로 달린다.

type Local = [number, number, number];
interface Native {
  model: string;
  exit: [number, number, number, number]; // 앞, 오른쪽, 위, 도는 각도
  at: (t: number) => Local;
}
const NATIVE: Record<string, Native> = {
  straight: { model: "straight", exit: [4, 0, 0, 0], at: (t) => [4 * t, 0, 0] },
  turn: {
    model: "turn",
    exit: [2, 2, 0, 90],
    at: (t) => {
      const [c, s] = cosSin(90 * t);
      return [2 * s, 2 - 2 * c, 0];
    },
  },
  turn_up: {
    model: "turn_up",
    exit: [2, 2, 1, 90],
    at: (t) => {
      const [c, s] = cosSin(90 * t);
      return [2 * s, 2 - 2 * c, smooth(t)];
    },
  },
  up: { model: "up", exit: [4, 0, 1, 0], at: (t) => [4 * t, 0, smooth(t)] },
  climb: { model: "climb", exit: [4, 0, 1, 0], at: (t) => [4 * t, 0, t * t] },
  crest: { model: "crest", exit: [4, 0, 1, 0], at: (t) => [4 * t, 0, 1 - (1 - t) * (1 - t)] },
  bump: { model: "bump", exit: [4, 0, 0, 0], at: (t) => [4 * t, 0, 2.2 * t * (1 - t)] },
  dip: { model: "dip", exit: [4, 0, 0, 0], at: (t) => [4 * t, 0, -1.08 * t * (1 - t)] },
  loop: {
    model: "loop",
    exit: [0, 1, 0, 0],
    at: (t) => {
      const [c, s] = cosSin(360 * t);
      return [2 * s, t, 2 - 2 * c];
    },
  },
  // 루프 앞뒤의 비스듬한 직선 (루프가 옆으로 1 비켜 나가므로 반 단위씩 비스듬히 잇는다)
  skew_in: { model: "straight", exit: [4, -0.5, 0, 0], at: (t) => [4 * t, -0.5 * t, 0] },
  skew_out: { model: "straight", exit: [4, -0.5, 0, 0], at: (t) => [4 * t, -0.5 * t, 0] },
};
/** 비스듬한 직선의 모델 각도 (atan(0.5/4) 도, 왼쪽으로) */
const SKEW = -7.125;

/** 트랙 글자 하나 = 칸 하나 이상을 차지하는 요소 */
export const ELEMENTS: Record<string, { name: string; parts: [string, boolean][]; cost: number; key: string }> = {
  S: { name: "직선", parts: [["straight", false]], cost: 1, key: "1" },
  L: { name: "좌회전", parts: [["turn", true]], cost: 1, key: "2" },
  R: { name: "우회전", parts: [["turn", false]], cost: 1, key: "3" },
  U: { name: "오르막", parts: [["up", false]], cost: 1.2, key: "4" },
  D: { name: "내리막", parts: [["up", true]], cost: 1.2, key: "5" },
  H: { name: "큰 언덕 ▲2", parts: [["climb", false], ["crest", false]], cost: 2.5, key: "6" },
  V: { name: "큰 낙하 ▼2", parts: [["crest", true], ["climb", true]], cost: 2.5, key: "7" },
  B: { name: "둔덕", parts: [["bump", false]], cost: 1.3, key: "8" },
  O: { name: "루프", parts: [["skew_in", false], ["loop", false], ["skew_out", false]], cost: 5, key: "9" },
  Q: { name: "오르며 우회전", parts: [["turn_up", false]], cost: 1.5, key: "0" },
  W: { name: "내리며 좌회전", parts: [["turn_up", true]], cost: 1.5, key: "z" },
  P: { name: "골짜기", parts: [["dip", false]], cost: 1.3, key: "x" },
};

/** 트랙 위의 자리 (타일 단위) */
interface Frame {
  x: number;
  y: number;
  h: number; // 도는 방향 (도, 0 = +x, 시계 방향)
  z: number; // 레일 높이 (단위)
}
/** 놓인 조각 하나: 모델·자리·방향·높이 + 달리는 길의 표본 점 */
export interface Placed {
  model: string;
  x: number;
  y: number;
  angle: number;
  z: number;
  pts: [number, number, number][]; // 월드 타일 단위 (x, y, z)
  loop: boolean;
  lift: boolean; // 오르는 조각 (체인 리프트)
  cell: [number, number]; // 차지한 트랙 칸 (땅 왼쪽 위에서 센 칸)
  lo: number;
  hi: number;
}
const wrap = (a: number) => ((a % 360) + 360) % 360;
function local2world(fx: number, fy: number, h: number, f: number, r: number): Pt {
  const [c, s] = cosSin(h);
  return { x: fx + f * c - r * s, y: fy + f * s + r * c };
}
/** 원본 조각 하나를 frame 에서 놓는다 (rev 면 거꾸로 달린다). 놓인 조각과 다음 frame */
function placePart(fr: Frame, name: string, rev: boolean): { placed: Placed; next: Frame } {
  const nat = NATIVE[name];
  const [ef, er, eu, turn] = nat.exit;
  let ox: number, oy: number, a: number, oz: number, next: Frame;
  if (!rev) {
    (ox = fr.x), (oy = fr.y), (a = fr.h), (oz = fr.z);
    const e = local2world(fr.x, fr.y, fr.h, ef, er);
    next = { x: e.x, y: e.y, h: wrap(fr.h + turn), z: fr.z + eu };
  } else {
    a = wrap(fr.h - turn - 180);
    const e = local2world(0, 0, a, ef, er);
    (ox = fr.x - e.x), (oy = fr.y - e.y), (oz = fr.z - eu);
    next = { x: ox, y: oy, h: wrap(fr.h - turn), z: fr.z - eu };
  }
  const n = name === "loop" ? 48 : name.startsWith("turn") ? 10 : 8;
  const pts: [number, number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const t = rev ? 1 - i / n : i / n;
    const [f, r, u] = nat.at(t);
    const w = local2world(ox, oy, a, f, r);
    pts.push([w.x, w.y, oz + u]);
  }
  let lo = Infinity, hi = -Infinity;
  for (const p of pts) (lo = Math.min(lo, p[2])), (hi = Math.max(hi, p[2]));
  if (name === "loop") hi = lo + 4;
  const mid = pts[n >> 1];
  const angle = name === "skew_in" || name === "skew_out" ? wrap(a + SKEW) : a;
  return {
    placed: { model: nat.model, x: ox, y: oy, angle, z: oz, pts, loop: name === "loop", lift: pts[n][2] > pts[0][2] + 0.01, cell: [Math.floor(mid[0] / 4), Math.floor(mid[1] / 4)], lo, hi },
    next,
  };
}
/** 역의 들어오는 자리 (트랙 칸 변 가운데, 타일 단위). 역은 늘 +x 로 달린다 */
function stationFrame(lot: LotDef): Frame {
  return { x: lot.x + 4 * lot.sx, y: lot.y + 4 * lot.sy + 2, h: 0, z: 0 };
}
type LotDef = { name: string; x: number; y: number; cols: number; rows: number; sx: number; sy: number; side: number };
type CoasterDef = Infer<typeof coasterShape>;
type ShopDef = Infer<typeof shopShape>;

/** 트랙 글자열 → 놓인 조각들 (역 포함, 첫 조각이 역) 과 끝 frame. 못 놓는 글자에서 멈추고 err 를 알린다 */
export function layTrack(lot: LotDef, track: string, coaster: CoasterDef): { parts: Placed[]; end: Frame; err: string; elems: number[] } {
  const start = stationFrame(lot);
  const st = placePart(start, "straight", false);
  const inLot = (p: Placed): Placed => {
    const mid = p.pts[p.pts.length >> 1];
    return { ...p, cell: [Math.floor((mid[0] - lot.x) / 4), Math.floor((mid[1] - lot.y) / 4)] };
  };
  const parts: Placed[] = [{ ...inLot(st.placed), model: "" }];
  const elems: number[] = [0]; // 조각마다 몇 번째 글자에서 왔는가 (역은 -1 이 아니라 0 번 앞: 표시용)
  let fr = st.next, err = "";
  for (let i = 0; i < track.length && !err; i++) {
    const el = ELEMENTS[track[i]];
    if (!el) {
      err = "모르는 조각";
      break;
    }
    if (track[i] === "O" && !coaster.loops) {
      err = "이 코스터는 루프를 놓을 수 없어요";
      break;
    }
    const mine: Placed[] = [];
    let f = fr;
    for (const [name, rev] of el.parts) {
      const p = placePart(f, name, rev);
      mine.push(inLot(p.placed));
      f = p.next;
    }
    err = fits(lot, parts, mine);
    if (err) break;
    for (const m of mine) parts.push(m), elems.push(i + 1);
    fr = f;
  }
  return { parts, end: fr, err, elems };
}
const MAX_Z = 6;
/** 새 조각들이 땅 안에 들어가고, 이미 놓인 조각과 같은 칸에서 높이가 충분히 떨어져 있는가 (빈 글이면 된다) */
function fits(lot: LotDef, parts: Placed[], mine: Placed[]): string {
  for (const m of mine) {
    if (m.loop) continue;
    const [cx, cy] = m.cell, lx = cx, ly = cy;
    if (lx < 0 || ly < 0 || lx >= lot.cols || ly >= lot.rows) return "땅 밖으로 나가요";
    if (m.lo < -0.01) return "땅 아래로는 못 가요";
    if (m.hi > MAX_Z + 0.01) return "너무 높아요";
    for (const p of parts) {
      if (p.cell[0] !== cx || p.cell[1] !== cy) continue;
      const pl = p.model === "" ? 0 : p.lo, ph = p.model === "" ? 2 : p.hi;
      if (!(m.lo >= ph + 1.5 || pl >= m.hi + 1.5)) return "다른 트랙과 부딪혀요";
    }
  }
  return "";
}
const closes = (end: Frame, lot: LotDef) => {
  const s = stationFrame(lot);
  return Math.abs(end.x - s.x) < 0.01 && Math.abs(end.y - s.y) < 0.01 && wrap(end.h) === 0 && Math.abs(end.z) < 0.01;
};

/** 달리는 길: 모든 표본 점을 이은 꺾은선과 그 누적 길이 (단위) */
interface Course {
  pts: [number, number, number][];
  acc: number[];
  lift: boolean[];
  loop: boolean[];
  loopYaw: number[];
  len: number;
}
const courses = new Map<string, Course>();
/** 트랙 글자열의 달리는 길 (같은 땅·글자열이면 같은 값이라 State 밖에 기억한다) */
export function courseOf(lot: LotDef, track: string, coaster: CoasterDef): Course {
  const key = `${lot.name}:${coaster.key}:${track}`;
  let c = courses.get(key);
  if (c) return c;
  const { parts } = layTrack(lot, track, coaster);
  const pts: [number, number, number][] = [], lift: boolean[] = [], loop: boolean[] = [], loopYaw: number[] = [];
  for (const p of parts)
    for (let i = pts.length ? 1 : 0; i < p.pts.length; i++) {
      pts.push(p.pts[i]);
      lift.push(p.lift);
      loop.push(p.loop);
      loopYaw.push(p.angle);
    }
  const acc = [0];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
    acc.push(acc[i - 1] + Math.sqrt(dx * dx + dy * dy + dz * dz));
  }
  c = { pts, acc, lift, loop, loopYaw, len: acc[acc.length - 1] };
  courses.set(key, c);
  return c;
}

/** 달린 거리 s (0 ~ len) 의 자리 (타일 단위) 와 자세 (yaw·pitch 도) */
function sample(c: Course, s: number): { x: number; y: number; z: number; yaw: number; pitch: number; lift: boolean; loop: boolean; slope: number } {
  s = ((s % c.len) + c.len) % c.len;
  let lo = 0, hi = c.acc.length - 1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (c.acc[m] <= s) lo = m;
    else hi = m;
  }
  const a = c.pts[lo], b = c.pts[hi], seg = c.acc[hi] - c.acc[lo] || 1, k = (s - c.acc[lo]) / seg;
  const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
  const flat = len(dx, dy);
  // 루프에서는 바닥 방향이 거꾸로 뒤집히므로 조각이 들어온 방향을 기준으로 앞뒤를 가린다
  let yaw = angleOf(dx, dy), fwd = flat;
  if (c.loop[hi]) {
    const h = c.loopYaw[hi];
    const [ch, sh] = cosSin(h);
    yaw = h;
    fwd = dx * ch + dy * sh;
  }
  return { x: a[0] + dx * k, y: a[1] + dy * k, z: a[2] + dz * k, yaw, pitch: fwd === 0 && dz === 0 ? 0 : angleOf(fwd, dz), lift: c.lift[hi], loop: c.loop[hi], slope: dz / seg };
}

/** 시험 운행: 역에서 출발해 한 바퀴 돈다. 루프 꼭대기를 못 넘으면 ok=false. 통계로 흥분도·강도를 낸다 */
export function testRun(c: Course, coaster: CoasterDef, g: number, minSpeed: number, liftSpeed: number, loopG: number) {
  const dt = 1 / 30;
  let s = PARK_S, v = liftSpeed, t = 0, vmax = 0, ok = true, top = 0, air = 0;
  while (s < c.len + PARK_S && t < 600) {
    const p = sample(c, s);
    top = Math.max(top, p.z);
    if (p.lift) v = Math.max(v, liftSpeed);
    const v2 = v * v - 2 * g * (p.loop ? loopG : 1) * p.slope * v * dt;
    if (v2 <= 0.05 && p.loop) {
      ok = false;
      break;
    }
    v = Math.sqrt(Math.max(v2, p.loop ? 0.05 : minSpeed * minSpeed));
    v *= 1 - 0.01 * dt;
    if (!p.loop && p.slope < -0.4) air += dt;
    vmax = Math.max(vmax, v);
    s += v * dt;
    t += dt;
  }
  return { ok, vmax, top, seconds: t, air };
}
/** 정차 자리: 맨 앞 칸이 역(길이 4) 안의 이 거리에 선다 */
const PARK_S = 3.4;
/** 루프 안에서 받는 중력 배율 (놀이공원 코스터답게 루프를 조금 덜 어렵게) */
/** 칸 사이 거리 (단위) */
const CAR_GAP = 1.45;

/** 트랙 글자열의 흥분도·강도 (0~10) 와 알맞은 요금 */
export function rateTrack(track: string, c: Course, coaster: CoasterDef, run: ReturnType<typeof testRun>, price: P["price"]) {
  let loops = 0, turns = 0, drops = 0, bumps = 0;
  for (const ch of track) {
    if (ch === "O") loops++;
    else if ("LRQW".includes(ch)) turns++;
    else if ("DV".includes(ch)) drops += ch === "V" ? 2 : 1;
    else if ("BP".includes(ch)) bumps++;
  }
  const len = track.length;
  const e = coaster.excite * (0.4 + 0.07 * len + 0.95 * loops + 0.35 * drops + 0.12 * turns + 0.3 * bumps + 0.18 * run.vmax + 0.15 * run.top + 0.3 * run.air);
  const i = coaster.intense * (0.5 + 0.28 * run.vmax + 0.9 * loops + 0.08 * turns + 0.12 * drops + 0.4 * run.air);
  const excite = Math.round(clamp(e, 0, 9.9) * 10) / 10, intense = Math.round(clamp(i, 0, 9.9) * 10) / 10;
  return { excite, intense, price: Math.max(price.min, Math.round(price.base + excite * price.perExcite)) };
}

// ───────────────────────── 공원: 차리기·카메라·커서·도구·짓기 ─────────────────────────

type P = Resolved<typeof parkShape>;
const tileCenter = (tile: number, tx: number, ty: number): Pt => ({ x: (tx + 0.5) * tile, y: (ty + 0.5) * tile });
function tags(def: GameDef, tx: number, ty: number): readonly string[] {
  return tileAt(def, tx, ty).tags ?? [];
}
const isPath = (def: GameDef, tx: number, ty: number) => tags(def, tx, ty).includes("path");
const isLawn = (def: GameDef, tx: number, ty: number) => tags(def, tx, ty).includes("lawn");
function mapSize(def: GameDef) {
  const rows = def.tilemap && "rows" in def.tilemap ? def.tilemap.rows : [];
  return { cols: rows[0]?.length ?? 0, rows: rows.length };
}
/** 땅 번호 (없으면 -1) */
function lotAt(p: P, tx: number, ty: number): number {
  return p.lots.findIndex((l) => tx >= l.x && ty >= l.y && tx < l.x + 4 * l.cols && ty < l.y + 4 * l.rows);
}
/** 땅의 줄 서는 길가 줄 (타일 y) 과 입구·출구 타일 x */
function queueRow(l: LotDef) {
  const y = l.side > 0 ? l.y + 4 * l.rows : l.y - 1, x0 = l.x + 4 * l.sx;
  return { y, entrance: x0 - 3, exit: x0 + 3, front: x0, path: y + l.side };
}
/** 땅에 딸린 길가 칸 (줄·입구·출구): 가게를 못 놓는다 */
function reserved(p: P, tx: number, ty: number): boolean {
  return p.lots.some((l) => {
    const q = queueRow(l);
    return ty === q.y && tx >= q.entrance && tx <= q.exit;
  });
}
/** 길과 맞닿은 잔디 칸인가 (가게·벤치·쓰레기통 자리). 맞닿은 길 칸 하나를 돌려준다 */
function pathNeighbor(def: GameDef, tx: number, ty: number): Pt | undefined {
  for (const [dx, dy] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) if (isPath(def, tx + dx, ty + dy)) return { x: tx + dx, y: ty + dy };
  return undefined;
}
/** 물건(가게·장식·벤치·쓰레기통)이 놓인 타일들 */
function occupied(ctx: Ctx, tile: number): Set<number> {
  const out = new Set<number>();
  for (const t of ctx.tables(C.stall)) {
    const c = core(t);
    for (let r = 0; r < t.ids.length; r++) out.add(Math.floor(c.y[r] / tile) * 1000 + Math.floor(c.x[r] / tile));
  }
  return out;
}

const PATH_MODELS = { straight: "path_straight", corner: "path_corner", split: "path_split", crossing: "path_crossing", end: "path_exit" };
/** 길 타일 모양: 이웃 길(위·오른쪽·아래·왼쪽)에 맞는 모델과 방향 */
function pathShape(def: GameDef, tx: number, ty: number): { model: string; angle: number } {
  const n = isPath(def, tx, ty - 1), e = isPath(def, tx + 1, ty), s = isPath(def, tx, ty + 1), w = isPath(def, tx - 1, ty);
  const k = +n + +e + +s + +w;
  if (k === 4) return { model: PATH_MODELS.crossing, angle: 0 };
  if (k === 3) return { model: PATH_MODELS.split, angle: !n ? 0 : !e ? 90 : !s ? 180 : 270 };
  if (k === 2 && n && s) return { model: PATH_MODELS.straight, angle: 90 };
  if (k === 2 && e && w) return { model: PATH_MODELS.straight, angle: 0 };
  if (k === 2) return { model: PATH_MODELS.corner, angle: n && e ? 0 : e && s ? 90 : s && w ? 180 : 270 };
  return { model: PATH_MODELS.straight, angle: n || s ? 90 : 0 };
}

/** 공원을 차린다: 잔디·길·나무·입구·빈 땅 표시·처음 시설 */
function setupPark(ctx: Ctx, p: P) {
  const tile = p.tile, def = ctx.def, { cols, rows } = mapSize(def);
  put(ctx, "ground", (cols * tile) / 2, (rows * tile) / 2);
  for (let ty = 0; ty < rows; ty++)
    for (let tx = 0; tx < cols; tx++) {
      const c = tileCenter(tile, tx, ty), tg = tags(def, tx, ty);
      if (tg.includes("path")) {
        if (ty >= rows - 2 && tx === p.entranceX) continue; // 입구 문 아래는 문이 덮는다
        const s = pathShape(def, tx, ty);
        put(ctx, s.model, c.x, c.y, s.angle);
      } else if (tg.includes("tree")) {
        put(ctx, (tx + ty) % 2 ? "tree_large" : "tree", c.x, c.y, ctx.rng.int(0, 3) * 90, 0, 1 + ctx.rng.range(0, 0.5));
      } else if (tg.includes("lawn") && ctx.rng.next() < 0.12) {
        put(ctx, ctx.rng.next() < 0.7 ? "grass" : "flowers", c.x + ctx.rng.range(-12, 12), c.y + ctx.rng.range(-12, 12), ctx.rng.int(0, 359));
      }
    }
  p.lots.forEach((l, i) => {
    const id = put(ctx, "lot_ground", (l.x + 2 * l.cols) * tile, (l.y + 2 * l.rows) * tile);
    ctx.setField(id, "lot_mark.lot", i);
  });
  put(ctx, "park_entrance", (p.entranceX + 0.5) * tile, (rows - 1.5) * tile, 90);
}

/** 화면 px 를 바닥 타일로 (orbit 카메라의 눈 광선이 z 0 평면에 닿는 곳) */
function pointerTile(ctx: Ctx, tile: number): Pt | undefined {
  const at = ctx.pointer;
  if (!at) return undefined;
  const ray = screenRay(ctx.def, ctx.game, at);
  if (!ray || ray.dir.z >= -1e-6) return undefined;
  const k = -ray.from.z / ray.dir.z;
  return { x: Math.floor((ray.from.x + ray.dir.x * k) / tile), y: Math.floor((ray.from.y + ray.dir.y * k) / tile) };
}
/** 화면 px 가 UI(도구 막대·패널·버튼) 위인가 */
function overUi(ctx: Ctx): boolean {
  const at = ctx.pointer;
  if (!at) return false;
  for (const t of ctx.tables(C.uihit)) {
    const c = core(t);
    for (let r = 0; r < t.ids.length; r++) if (Math.abs(at.x - c.x[r]) <= c.w[r] / 2 && Math.abs(at.y - c.y[r]) <= c.h[r] / 2) return true;
  }
  return false;
}

function say(ctx: Ctx, text: string, ticks = 180) {
  const v = vars(ctx.game);
  v[V.msg] = text;
  v[V.msgT] = ticks;
}
const coasterOf = (p: P, key: string) => p.coasters.find((c) => c.key === key);
const shopOf = (p: P, key: string) => p.shops.find((s) => s.key === key);
const unlocked = (ctx: Ctx, need: number) => vars(ctx.game)[V.goal] >= need;

/** 카메라: 돌리기(90° 단위로 부드럽게)·가까이/멀리, 데모는 천천히 돈다 */
function cameraControl(ctx: Ctx, p: P, demo: boolean) {
  const v = vars(ctx.game);
  if (demo) {
    v[V.camYaw] = v[V.camYaw] + 6 * ctx.dt;
    return;
  }
  if (ctx.pressed.has("rotl")) v[V.yawTo] -= 90;
  if (ctx.pressed.has("rotr")) v[V.yawTo] += 90;
  if (ctx.pressed.has("zoomin")) v[V.camDist] = Math.max(p.zoom.min, v[V.camDist] - p.zoom.step);
  if (ctx.pressed.has("zoomout")) v[V.camDist] = Math.min(p.zoom.max, v[V.camDist] + p.zoom.step);
  const d = v[V.yawTo] - v[V.camYaw];
  v[V.camYaw] = Math.abs(d) < 0.5 ? v[V.yawTo] : v[V.camYaw] + d * Math.min(1, 10 * ctx.dt);
}
/** 화면 위·오른쪽에 해당하는 바닥 방향 (카메라가 90° 단위로 돌아 있으므로) */
function screenAxes(ctx: Ctx): { up: Pt; right: Pt } {
  const yaw = Math.round(vars(ctx.game)[V.yawTo] / 90) * 90;
  const [c, s] = cosSin(yaw);
  // 눈은 바라보는 점에서 yaw 반대쪽에 있으니 화면 위(먼 쪽) = yaw 방향
  return { up: { x: Math.round(c), y: Math.round(s) }, right: { x: Math.round(-s), y: Math.round(c) } };
}

/** 눈(카메라가 따라가는 엔티티)과 커서 */
function eyeId(ctx: Ctx): number {
  for (const t of ctx.tables(C.eye)) if (t.ids.length) return t.ids[0];
  return 0;
}
function hlId(ctx: Ctx): number {
  for (const t of ctx.tables(C.hover)) if (t.ids.length) return t.ids[0];
  return 0;
}
function ghostId(ctx: Ctx): number {
  for (const t of ctx.tables(C.ghost)) if (t.ids.length) return t.ids[0];
  return 0;
}

/** 키보드·마우스로 커서 타일을 옮긴다. 키보드는 눈도 함께 옮기고, 마우스가 화면 가장자리에 있으면 눈을 민다 */
function moveCursor(ctx: Ctx, p: P) {
  const v = vars(ctx.game), tile = p.tile, { cols, rows } = mapSize(ctx.def), ax = screenAxes(ctx);
  let dx = 0, dy = 0;
  const step = (a: string) => ctx.pressed.has(a) || (ctx.input.has(a) && v[V.keyHold] > 14 && v[V.keyHold] % 4 === 0);
  if (step("up")) (dx += ax.up.x), (dy += ax.up.y);
  if (step("down")) (dx -= ax.up.x), (dy -= ax.up.y);
  if (step("right")) (dx += ax.right.x), (dy += ax.right.y);
  if (step("left")) (dx -= ax.right.x), (dy -= ax.right.y);
  v[V.keyHold] = ["up", "down", "left", "right"].some((a) => ctx.input.has(a)) ? v[V.keyHold] + 1 : 0;
  const eye = eyeId(ctx), e = posOf(ctx, eye);
  if (dx || dy) {
    v[V.cx] = clamp(v[V.cx] + dx, 0, cols - 1);
    v[V.cy] = clamp(v[V.cy] + dy, 0, rows - 1);
    const c = tileCenter(tile, v[V.cx], v[V.cy]);
    if (e) setPos(ctx, eye, c.x, c.y);
    v[V.mouse] = false;
  }
  const at = ctx.pointer;
  if (at && (Math.abs(at.x - v[V.px]) > 0.5 || Math.abs(at.y - v[V.py]) > 0.5)) {
    v[V.px] = at.x;
    v[V.py] = at.y;
    v[V.mouse] = true;
    if (!overUi(ctx)) {
      const t = pointerTile(ctx, tile);
      if (t) (v[V.cx] = clamp(t.x, 0, cols - 1)), (v[V.cy] = clamp(t.y, 0, rows - 1));
    }
  }
  // 마우스를 화면 가장자리에 두면 그쪽으로 공원을 민다
  if (at && v[V.mouse] && e && v[V.mode] !== "menu" && v[V.mode] !== "info") {
    const vw = ctx.def.view?.width ?? 960, vh = ctx.def.view?.height ?? 540, edge = 18, sp = 520 * ctx.dt;
    let mx = 0, my = 0;
    if (at.x < edge) mx -= 1;
    if (at.x > vw - edge) mx += 1;
    if (at.y < edge) my -= 1;
    if (at.y > vh - edge && at.y < vh) my += 1;
    if (mx || my) {
      const nx = clamp(e.x + (mx * ax.right.x - my * ax.up.x) * sp, 0, cols * tile), ny = clamp(e.y + (mx * ax.right.y - my * ax.up.y) * sp, 0, rows * tile);
      setPos(ctx, eye, nx, ny);
    }
  }
}

// ───────────────────────── 메뉴·정보 창·트랙 팔레트 (focus 버튼) ─────────────────────────

const TOOL_NAMES: Record<string, string> = { coaster: "롤러코스터", food: "먹거리 가게", drink: "음료·편의 시설", rest: "벤치·쓰레기통", deco: "장식" };
function closePanel(ctx: Ctx) {
  for (const t of ctx.tables(C.menu)) for (const id of t.ids) ctx.destroy(id);
  vars(ctx.game)[V.mode] = "";
}
/** 목록 칸 하나: 버튼 + 아이콘 */
function entry(ctx: Ctx, box: number, key: string, text: string, icon: string, locked: boolean) {
  const id = ctx.spawn(locked ? "entry_locked" : "entry");
  ctx.setField(id, "parent.id", box);
  ctx.setField(id, "label.text", text);
  ctx.setField(id, "pick.key", key);
  const ic = ctx.spawn(icon);
  ctx.setField(ic, "parent.id", id);
  ctx.setField(ic, "parent.ox", -133);
  return id;
}
/** 물건 목록 창 (도구 막대 1~5) */
function openMenu(ctx: Ctx, p: P, cat: string) {
  closePanel(ctx);
  const v = vars(ctx.game);
  v[V.mode] = "menu";
  v[V.menuCat] = cat;
  v[V.msg] = ""; // 안내 글이 창 제목을 덮지 않게

  const vw = ctx.def.view?.width ?? 960;
  ctx.spawn("menu_back", { pos: { x: vw / 2, y: 250 } });
  const head = ctx.spawn("menu_title", { pos: { x: vw / 2, y: 92 } });
  ctx.setField(head, "label.text", TOOL_NAMES[cat] ?? "");
  const box = ctx.spawn("menu_box", { pos: { x: vw / 2, y: 270 } });
  const goalText = (n: number) => `목표 ${n}개를 이루면 열려요`;
  if (cat === "coaster")
    for (const c of p.coasters) {
      const lock = !unlocked(ctx, c.unlock);
      entry(ctx, box, `coaster:${c.key}`, `${c.name}  $${c.cost}\n${lock ? goalText(c.unlock) : c.note}`, c.icon, lock);
    }
  else
    for (const s of p.shops) {
      const kinds: Record<string, string[]> = { food: ["food"], drink: ["drink", "toilet", "info"], rest: ["bench", "bin"], deco: ["deco"] };
      if (!(kinds[cat] ?? []).includes(s.kind)) continue;
      const lock = !unlocked(ctx, s.unlock);
      const what = s.price ? `${s.menu.length}가지 · 하나 $${s.price}` : s.kind === "toilet" ? "급한 손님이 찾아요" : s.kind === "info" ? "둘레 손님 기분이 좋아져요" : s.kind === "bench" ? "지친 손님이 앉아 쉬어요" : s.kind === "bin" ? "둘레에 쓰레기가 안 떨어져요" : "둘레 손님 기분이 좋아져요";
      entry(ctx, box, `shop:${s.key}`, `${s.name}  $${s.cost}\n${lock ? goalText(s.unlock) : what}`, s.icon, lock);
    }
}
/** 트랙 짓기 팔레트 */
const PALETTE = "SLRUDHVBOPQW";
/** coaster: 이번 틱에 지은 역은 ride.kind 가 틱 끝에야 써지므로 직접 넘긴다 */
function openBuild(ctx: Ctx, p: P, ride: number, coaster = coasterOf(p, getStr(ctx, ride, F.ride.kind))) {
  closePanel(ctx);
  const v = vars(ctx.game);
  v[V.mode] = "build";
  v[V.build] = ride;
  const vw = ctx.def.view?.width ?? 960, vh = ctx.def.view?.height ?? 540;
  // 휴대폰 터치 버튼(왼쪽 아래 방향 키·오른쪽 아래 버튼) 사이에 들어가게 가운데에서 조금 왼쪽에 놓는다
  const keys = [...PALETTE].filter((k) => k !== "O" || coaster?.loops);
  // 조각 12개 + 할 일 4개 = 4줄 (palette_back 높이가 4줄)
  const cols = 4, w = 140, gap = 4, row = 40, cx = vw / 2 - 20, x0 = cx - ((cols - 1) * (w + gap)) / 2, top = vh - 64 - 3 * row;
  ctx.spawn("palette_back", { pos: { x: cx, y: top + 1.5 * row } });
  const at = (n: number) => ({ x: x0 + (n % cols) * (w + gap), y: top + Math.floor(n / cols) * row });
  keys.forEach((k, i) => {
    const el = ELEMENTS[k];
    const id = ctx.spawn("el_btn", { pos: at(i) });
    ctx.setField(id, "label.text", `${el.key} ${el.name}`);
    ctx.setField(id, "pick.key", `el:${k}`);
  });
  const extra: [string, string][] = [["undo", "← 되돌리기"], ["finish", "{@finishBtn}"], ["leave", "나가기"], ["demolish", "철거"]];
  extra.forEach(([k, t], i) => {
    const id = ctx.spawn(k === "finish" ? "el_go" : "el_btn", { pos: at(keys.length + i) });
    ctx.setField(id, "label.text", t);
    ctx.setField(id, "pick.key", k);
  });
  refreshTrack(ctx, p, ride);
}
/** 정보 창: 손님·놀이기구·가게 */
function openInfo(ctx: Ctx, p: P, id: number) {
  closePanel(ctx);
  const v = vars(ctx.game);
  v[V.mode] = "info";
  v[V.info] = id;
  const vw = ctx.def.view?.width ?? 960;
  ctx.spawn("info_box", { pos: { x: vw - 190, y: 305 } });
  const txt = ctx.spawn("info_text", { pos: { x: vw - 190, y: 270 } });
  ctx.setField(txt, "label.text", infoText(ctx, p, id));
  const btn = (key: string, text: string, y: number) => {
    const b = ctx.spawn("info_btn", { pos: { x: vw - 190, y } });
    ctx.setField(b, "label.text", text);
    ctx.setField(b, "pick.key", key);
  };
  const e = ctx.get(id);
  if (e?.components[C.ride]) {
    btn("edit", "트랙 고치기", 366);
    btn("toggle", getStr(ctx, id, F.ride.state) === "open" ? "운행 멈추기" : "운행하기", 408);
  } else if (e?.components[C.stall]) btn("sell", "치우기 (반값 돌려받기)", 408);
  btn("close", "닫기", 450);
}

/** 정보 창 글 */
function infoText(ctx: Ctx, p: P, id: number): string {
  const e = ctx.get(id);
  if (!e) return "";
  const f = (path: string) => getNum(ctx, id, path);
  if (e.components[C.ride]) {
    const c = coasterOf(p, getStr(ctx, id, F.ride.kind));
    const st = getStr(ctx, id, F.ride.state);
    const head = `${c?.name ?? ""} (${p.lots[f(F.ride.lot)]?.name ?? ""} 땅)\n`;
    if (st === "build") return `${head}짓는 중: 트랙 ${getStr(ctx, id, F.ride.track).length}조각\n역에서 나가 한 바퀴 돌아 역으로 돌아오면 완성돼요.`;
    return `${head}${st === "open" ? "운행 중" : "멈춤"} · 요금 $${f(F.ride.price)}\n흥분도 ${f(F.ride.excite)} · 강도 ${f(F.ride.intense)}\n탄 손님 ${f(F.ride.served)}명 · 번 돈 $${f(F.ride.revenue)}\n줄 ${queueOf(ctx, id).length}명`;
  }
  if (e.components[C.stall]) {
    const s = shopOf(p, getStr(ctx, id, F.stall.shop));
    return `${s?.name ?? ""}\n${s?.price ? `팔린 것 ${f(F.stall.sold)}개 · 번 돈 $${f(F.stall.revenue)}` : s?.kind === "toilet" ? `다녀간 손님 ${f(F.stall.sold)}명` : "손님 기분을 밝혀 줘요"}`;
  }
  if (e.components[C.guest]) {
    const g = (path: string) => Math.round(getNum(ctx, id, path));
    const mood = (n: number) => (n > 75 ? "아주 좋아요" : n > 50 ? "좋아요" : n > 30 ? "그저 그래요" : "나빠요");
    return `${getStr(ctx, id, F.guest.name)} · 기분 ${mood(g(F.guest.happy))}\n돈 $${g(F.guest.money)} · 탄 놀이기구 ${g(F.guest.rides)}개\n배고픔 ${g(F.guest.hunger)} · 목마름 ${g(F.guest.thirst)}\n화장실 ${g(F.guest.toilet)} · 피로 ${100 - g(F.guest.energy)}\n"${getStr(ctx, id, F.guest.thought)}"`;
  }
  return "";
}

// ───────────────────────── 롤러코스터 짓기 ─────────────────────────

function lotDef(p: P, i: number): LotDef {
  return p.lots[i];
}
/** 역·입구·출구·줄을 세우고 놀이기구 엔티티를 만든다 */
function buildStation(ctx: Ctx, p: P, lotIdx: number, coaster: CoasterDef): number {
  const lot = lotDef(p, lotIdx), tile = p.tile, q = queueRow(lot), sf = stationFrame(lot);
  const ride = ctx.spawn("ride", { pos: { x: (sf.x + 2) * tile, y: sf.y * tile } });
  ctx.setField(ride, "ride.lot", lotIdx);
  ctx.setField(ride, "ride.kind", coaster.key);
  ctx.setField(ride, "ride.cost", coaster.cost);
  const part = (prefab: string, x: number, y: number, angle = 0, z = 0) => {
    const id = put(ctx, prefab, x * tile, y * tile, angle, z);
    ctx.addComponent(id, "part", { ride, track: false });
  };
  for (let i = 0; i < 4; i++) {
    part(i === 0 || i === 3 ? "station_gate" : i === 1 ? "station" : "station_fence", sf.x + i + 0.5, sf.y, 0);
    part(`${coaster.key}_track`, sf.x + i + 0.5, sf.y, 0, coaster.lift * tile);
  }
  const face = lot.side > 0 ? 90 : 270;
  part("ride_entrance", q.entrance + 0.5, q.y + 0.5, face);
  part("ride_exit", q.exit + 0.5, q.y + 0.5, face);
  part("queue_entrance", q.entrance + 1.5, q.y + 0.5, 0);
  for (let x = q.entrance + 2; x <= q.front; x++) part("queue_straight", x + 0.5, q.y + 0.5, 0);
  return ride;
}
/** 놀이기구의 트랙 조각·기둥·끝 마개를 다시 세운다 (글자열이 바뀔 때마다) */
function refreshTrack(ctx: Ctx, p: P, ride: number) {
  const tile = p.tile, lot = lotDef(p, getNum(ctx, ride, F.ride.lot)), coaster = coasterOf(p, getStr(ctx, ride, F.ride.kind));
  if (!coaster) return;
  for (const t of ctx.tables(C.part)) {
    const rides = numCol(t, F.part.ride), tr = fieldCol(t, F.part.track);
    for (let r = 0; r < t.ids.length; r++) if (rides?.[r] === ride && tr?.[r] === true) ctx.destroy(t.ids[r]);
  }
  const { parts, end } = layTrack(lot, getStr(ctx, ride, F.ride.track), coaster);
  const add = (prefab: string, x: number, y: number, angle: number, z: number) => {
    if (!resolveExists(ctx.def, prefab)) return;
    const id = put(ctx, prefab, x * tile, y * tile, angle, z);
    ctx.addComponent(id, "part", { ride, track: true });
  };
  for (let i = 1; i < parts.length; i++) {
    const pc = parts[i];
    add(`${coaster.key}_${pc.model}`, pc.x, pc.y, pc.angle, (pc.z + 1 + coaster.lift) * tile);
    if (pc.loop) continue;
    const mid = pc.pts[pc.pts.length >> 1], rail = mid[2] + coaster.lift;
    if (rail < 0.6) continue;
    add(`${coaster.support}_bottom`, mid[0], mid[1], pc.angle, 0);
    for (let k = 1; k < Math.floor(rail); k++) add(coaster.support, mid[0], mid[1], pc.angle, k * tile);
  }
  if (!closes(end, lot)) {
    // 이어지지 않은 트랙: 끝과 역 뒤에 마개
    const sf = stationFrame(lot);
    add(`${coaster.key}_cap_front`, end.x, end.y, end.h, (end.z + 1 + coaster.lift) * tile);
    add(`${coaster.key}_cap_back`, sf.x, sf.y, 0, (1 + coaster.lift) * tile);
  }
  const eye = eyeId(ctx);
  if (eye && vars(ctx.game)[V.mode] === "build") setPos(ctx, eye, end.x * tile, end.y * tile);
}
const resolveExists = (def: GameDef, name: string) => !!def.prefabs && Object.hasOwn(def.prefabs, name);

/** 트랙 팔레트에서 고른 것 */
function buildAction(ctx: Ctx, p: P, key: string) {
  const v = vars(ctx.game), ride = v[V.build];
  if (!ctx.alive(ride)) return closePanel(ctx);
  const lot = lotDef(p, getNum(ctx, ride, F.ride.lot)), coaster = coasterOf(p, getStr(ctx, ride, F.ride.kind));
  if (!coaster) return;
  const track = getStr(ctx, ride, F.ride.track);
  if (key.startsWith("el:")) {
    const ch = key.slice(3), el = ELEMENTS[ch];
    if (closes(layTrack(lot, track, coaster).end, lot)) return say(ctx, "트랙이 이미 이어졌어요. 완성·개장을 누르세요");
    const cost = Math.round(el.cost * coaster.piece);
    if (v[V.money] < cost) return say(ctx, `돈이 모자라요 ($${cost})`);
    const next = layTrack(lot, track + ch, coaster);
    if (next.err) return say(ctx, next.err);
    v[V.money] -= cost;
    ctx.setField(ride, "ride.track", track + ch);
    ctx.setField(ride, "ride.cost", getNum(ctx, ride, F.ride.cost) + cost);
    ctx.emit(p.events.lay, ride);
    if (closes(next.end, lot)) say(ctx, "트랙이 이어졌어요! 완성·개장을 눌러 시험 운행해 보세요", 240);
  } else if (key === "undo") {
    if (!track.length) return;
    const ch = track[track.length - 1], back = Math.round(ELEMENTS[ch].cost * coaster.piece);
    v[V.money] += back;
    ctx.setField(ride, "ride.track", track.slice(0, -1));
    ctx.setField(ride, "ride.cost", getNum(ctx, ride, F.ride.cost) - back);
  } else if (key === "finish") {
    if (!closes(layTrack(lot, track, coaster).end, lot)) return say(ctx, "트랙 끝이 역 뒤쪽으로 돌아와야 완성돼요");
    const c = courseOf(lot, track, coaster), run = testRun(c, coaster, p.gravity, p.minSpeed, p.liftSpeed, p.loopGravity);
    if (!run.ok) return say(ctx, "시험 운행 실패: 열차가 루프를 못 넘었어요. 루프 앞에 큰 낙하를 두세요", 300);
    const r = rateTrack(track, c, coaster, run, p.price);
    ctx.setField(ride, "ride.excite", r.excite);
    ctx.setField(ride, "ride.intense", r.intense);
    ctx.setField(ride, "ride.price", r.price);
    ctx.setField(ride, "ride.state", "open");
    ctx.setField(ride, "ride.s", PARK_S);
    ctx.setField(ride, "ride.phase", "load");
    ctx.setField(ride, "ride.timer", 0);
    spawnTrain(ctx, p, ride, coaster);
    ctx.emit(p.events.opened, ride);
    say(ctx, `${coaster.name} 개장! 흥분도 ${r.excite} · 강도 ${r.intense} · 요금 $${r.price}`, 300);
    closePanel(ctx);
    return;
  } else if (key === "leave") return closePanel(ctx);
  else if (key === "demolish") {
    demolish(ctx, p, ride);
    return closePanel(ctx);
  }
  refreshTrack(ctx, p, ride);
}
function spawnTrain(ctx: Ctx, p: P, ride: number, coaster: CoasterDef) {
  for (const t of ctx.tables(C.car)) {
    const rides = numCol(t, F.car.ride);
    for (let r = 0; r < t.ids.length; r++) if (rides?.[r] === ride) ctx.destroy(t.ids[r]);
  }
  coaster.cars.forEach((prefab, i) => {
    const id = ctx.spawn(prefab, { pos: { x: 0, y: 0 } });
    ctx.addComponent(id, "car", { ride, idx: i });
    ctx.addComponent(id, "tilt", {});
  });
  placeTrain(ctx, p, ride);
}
/** 놀이기구를 허문다 (지은 값의 절반을 돌려받는다). 타고 있거나 줄 선 손님은 내린다 */
function demolish(ctx: Ctx, p: P, ride: number) {
  vars(ctx.game)[V.money] += Math.round(getNum(ctx, ride, F.ride.cost) / 2);
  for (const t of ctx.tables([C.part, C.car])) {
    const a = numCol(t, F.part.ride) ?? numCol(t, F.car.ride);
    for (let r = 0; r < t.ids.length; r++) if (a?.[r] === ride) ctx.destroy(t.ids[r]);
  }
  for (const g of ridersOf(ctx, ride).concat(queueOf(ctx, ride))) leaveRide(ctx, p, g, ride, false);
  ctx.destroy(ride);
}

// ───────────────────────── 열차 운행 ─────────────────────────

function ridesOf(ctx: Ctx): number[] {
  const out: number[] = [];
  for (const t of ctx.tables(C.ride)) out.push(...t.ids);
  return out.sort((a, b) => a - b);
}
/** 놀이기구의 줄 선 손님 (줄 선 차례대로) */
function queueOf(ctx: Ctx, ride: number): number[] {
  const out: [number, number][] = [];
  for (const t of ctx.tables(C.guest)) {
    const st = fieldCol(t, F.guest.st), on = numCol(t, F.guest.ride), q = numCol(t, F.guest.qpos);
    for (let r = 0; r < t.ids.length; r++) if (st?.[r] === "queue" && on?.[r] === ride) out.push([q?.[r] ?? 0, t.ids[r]]);
  }
  return out.sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((x) => x[1]);
}
function ridersOf(ctx: Ctx, ride: number): number[] {
  const out: number[] = [];
  for (const t of ctx.tables(C.guest)) {
    const st = fieldCol(t, F.guest.st), on = numCol(t, F.guest.ride);
    for (let r = 0; r < t.ids.length; r++) if (st?.[r] === "ride" && on?.[r] === ride) out.push(t.ids[r]);
  }
  return out.sort((a, b) => a - b);
}
function carsOf(ctx: Ctx, ride: number): number[] {
  const out: [number, number][] = [];
  for (const t of ctx.tables(C.car)) {
    const rides = numCol(t, F.car.ride), idx = numCol(t, F.car.idx);
    for (let r = 0; r < t.ids.length; r++) if (rides?.[r] === ride) out.push([idx?.[r] ?? 0, t.ids[r]]);
  }
  return out.sort((a, b) => a[0] - b[0]).map((x) => x[1]);
}
/** 열차 칸과 탄 손님을 트랙 위 자리에 놓는다 */
function placeTrain(ctx: Ctx, p: P, ride: number) {
  const tile = p.tile, lot = lotDef(p, getNum(ctx, ride, F.ride.lot)), coaster = coasterOf(p, getStr(ctx, ride, F.ride.kind));
  if (!coaster) return;
  const c = courseOf(lot, getStr(ctx, ride, F.ride.track), coaster), s = getNum(ctx, ride, F.ride.s);
  const cars = carsOf(ctx, ride), riders = ridersOf(ctx, ride);
  const hang = coaster.hang === true;
  cars.forEach((car, i) => {
    const at = sample(c, s - i * CAR_GAP);
    const q = yawPitch(at.yaw, at.pitch);
    const up = qrot(q, [0, 0, hang ? -0.05 : 0.3]);
    setPos(ctx, car, (at.x + up[0]) * tile, (at.y + up[1]) * tile);
    ctx.setField(car, "height.z", (at.z + coaster.lift + up[2]) * tile);
    ctx.setField(car, "tilt.x", q[0]), ctx.setField(car, "tilt.y", q[1]), ctx.setField(car, "tilt.z", q[2]), ctx.setField(car, "tilt.w", q[3]);
    for (let k = 0; k < coaster.seats; k++) {
      const g = riders.find((id) => getNum(ctx, id, F.guest.seat) === i * coaster.seats + k);
      if (!g) continue;
      const fo = coaster.seats === 1 ? 0 : 0.28 - 0.62 * k;
      const off = qrot(q, [fo, 0, coaster.ride]);
      setPos(ctx, g, (at.x + off[0]) * tile, (at.y + off[1]) * tile);
      ctx.setField(g, "height.z", (at.z + coaster.lift + off[2]) * tile);
      ctx.setField(g, "tilt.x", q[0]), ctx.setField(g, "tilt.y", q[1]), ctx.setField(g, "tilt.z", q[2]), ctx.setField(g, "tilt.w", q[3]);
    }
  });
}
/** 줄 선 손님의 자리 (타일 단위): 앞에서부터 길가 줄을 따라 뒤로 */
function queueSpot(lot: LotDef, i: number): Pt {
  const q = queueRow(lot);
  return { x: q.front + 0.75 - i * 0.42, y: q.y + 0.5 };
}
function runRides(ctx: Ctx, p: P, dt: number) {
  for (const ride of ridesOf(ctx)) {
    const coaster = coasterOf(p, getStr(ctx, ride, F.ride.kind));
    if (!coaster) continue;
    const lot = lotDef(p, getNum(ctx, ride, F.ride.lot)), tile = p.tile;
    // 줄: 차례대로 자리로 걸어간다
    queueOf(ctx, ride).forEach((g, i) => {
      const spot = queueSpot(lot, i), at = posOf(ctx, g);
      if (!at) return;
      walkToward(ctx, g, at, { x: spot.x * tile, y: spot.y * tile }, p.walk * dt * 0.8);
      ctx.setField(g, "guest.wait", getNum(ctx, g, F.guest.wait) + dt);
    });
    const st = getStr(ctx, ride, F.ride.state);
    if (st === "build") continue;
    const phase = getStr(ctx, ride, F.ride.phase), timer = getNum(ctx, ride, F.ride.timer) + dt * 60;
    ctx.setField(ride, "ride.timer", timer);
    const c = courseOf(lot, getStr(ctx, ride, F.ride.track), coaster);
    if (phase === "load") {
      if (st !== "open") continue;
      const riders = ridersOf(ctx, ride), seats = coaster.seats * coaster.cars.length;
      if (riders.length < seats && timer > 10)
        {
          // 빈 자리 번호를 앞부터 (setField 는 틱 끝에 반영되므로 이번 틱에 태운 손님은 직접 센다)
          const taken = new Set(riders.map((id) => getNum(ctx, id, F.guest.seat)));
          const free: number[] = [];
          for (let k = 0; k < seats; k++) if (!taken.has(k)) free.push(k);
          queueOf(ctx, ride).slice(0, free.length).forEach((g, i) => board(ctx, p, g, ride, coaster, free[i]));
        }
      const anyone = ridersOf(ctx, ride).length > 0;
      if (timer >= p.loadTicks && (anyone || timer >= p.loadTicks * 3)) {
        ctx.setField(ride, "ride.phase", "run");
        ctx.setField(ride, "ride.v", p.liftSpeed);
        ctx.setField(ride, "ride.timer", 0);
        ctx.emit(p.events.dispatch, ride);
      }
    } else if (phase === "run") {
      let s = getNum(ctx, ride, F.ride.s), v = getNum(ctx, ride, F.ride.v);
      const at = sample(c, s);
      if (at.lift) v = Math.max(v, p.liftSpeed);
      v = Math.sqrt(Math.max(v * v - 2 * p.gravity * (at.loop ? p.loopGravity : 1) * at.slope * v * dt, at.loop ? 0.05 : p.minSpeed * p.minSpeed));
      if (s > c.len - 1.5) v = Math.max(p.minSpeed, v - 6 * dt); // 역 앞 브레이크
      s += v * dt;
      if (s >= c.len + PARK_S) {
        s = PARK_S;
        ctx.setField(ride, "ride.phase", "unload");
        ctx.setField(ride, "ride.timer", 0);
      }
      ctx.setField(ride, "ride.s", s);
      ctx.setField(ride, "ride.v", v);
    } else if (phase === "unload" && timer > 30) {
      const ex = getNum(ctx, ride, F.ride.excite), it = getNum(ctx, ride, F.ride.intense);
      for (const g of ridersOf(ctx, ride)) {
        const tol = getNum(ctx, g, F.guest.tol), joy = clamp(ex * 6 - Math.max(0, it - tol) * 10, -20, 60);
        ctx.setField(g, "guest.happy", clamp(getNum(ctx, g, F.guest.happy) + joy, 0, 100));
        ctx.setField(g, "guest.fun", clamp(getNum(ctx, g, F.guest.fun) + 35 + ex * 4, 0, 100));
        ctx.setField(g, "guest.rides", getNum(ctx, g, F.guest.rides) + 1);
        ctx.setField(g, "guest.last", ride);
        if (it > tol + 1.5) think(ctx, g, ["속이 울렁거려...", "너무 무서웠어!", "다신 안 탈래..."][g % 3], -1);
        else if (ex >= 6) think(ctx, g, ["와! 최고의 코스터야!", "한 번 더 타고 싶어!", "루프에서 소리 질렀어!"][g % 3], 2);
        else if (ex >= 3.5) think(ctx, g, ["재밌었다!", "바람이 시원해!", "좋았어!"][g % 3], 1);
        else think(ctx, g, ["좀 시시하네", "더 짜릿했으면...", "그냥 그랬어"][g % 3], -1);
        leaveRide(ctx, p, g, ride, true);
      }
      ctx.setField(ride, "ride.phase", "load");
      ctx.setField(ride, "ride.timer", 0);
    }
    placeTrain(ctx, p, ride);
  }
}
function board(ctx: Ctx, p: P, g: number, ride: number, coaster: CoasterDef, seat: number) {
  const price = getNum(ctx, ride, F.ride.price), money = getNum(ctx, g, F.guest.money);
  if (money < price) {
    think(ctx, g, "돈이 모자라...", -1);
    return leaveRide(ctx, p, g, ride, false);
  }
  const v = vars(ctx.game);
  ctx.setField(g, "guest.money", money - price);
  v[V.money] += price;
  v[V.income] += price;
  ctx.setField(ride, "ride.revenue", getNum(ctx, ride, F.ride.revenue) + price);
  ctx.setField(ride, "ride.served", getNum(ctx, ride, F.ride.served) + 1);
  ctx.setField(g, "guest.st", "ride");
  ctx.setField(g, "guest.seat", seat);
  const skin = getStr(ctx, g, F.guest.skin), chair = getNum(ctx, g, F.guest.chair);
  setSprite(ctx, g, `${skin}_${chair ? "wheelchair_sit" : "sit"}`);
  if (coaster.hideRiders) ctx.setField(g, "look.alpha", 0);
  if (chair) ctx.setField(chair, "look.alpha", 0);
  dropItem(ctx, g);
}
/** 놀이기구에서 내리거나 줄에서 빠진다: 출구(내림) 또는 입구 앞 길로 */
function leaveRide(ctx: Ctx, p: P, g: number, ride: number, rode: boolean) {
  const lot = lotDef(p, getNum(ctx, ride, F.ride.lot)), q = queueRow(lot), tile = p.tile;
  const x = rode ? q.exit + 0.5 : q.entrance + 0.5;
  setPos(ctx, g, x * tile, (q.y + 0.5) * tile);
  ctx.setField(g, "height.z", 0);
  ctx.setField(g, "look.alpha", 1);
  const chair = getNum(ctx, g, F.guest.chair);
  if (chair) ctx.setField(chair, "look.alpha", 1);
  ctx.setField(g, "guest.st", "idle");
  ctx.setField(g, "guest.ride", 0);
  ctx.setField(g, "guest.timer", rode ? 50 : 10);
  if (rode) emote(ctx, p, g);
  faceYaw(ctx, g, lot.side > 0 ? 90 : 270);
}

// ───────────────────────── 걷기·몸짓 ─────────────────────────

/** 방향 (도, 시계 방향, 0 = +x) */
function faceYaw(ctx: Ctx, id: number, deg: number) {
  ctx.setField(id, "look.angle", deg);
}
/** from 에서 to 로 step px 만큼 걷는다 (도착하면 true) */
function walkToward(ctx: Ctx, id: number, from: Pt, to: Pt, step: number): boolean {
  const dx = to.x - from.x, dy = to.y - from.y, d = len(dx, dy);
  if (d <= step || d < 0.5) {
    setPos(ctx, id, to.x, to.y);
    return true;
  }
  setPos(ctx, id, from.x + (dx / d) * step, from.y + (dy / d) * step);
  faceYaw(ctx, id, angleOf(dx, dy));
  return false;
}
/** 길 (지나갈 점들) 을 "x,y;x,y" 글로 */
const routeText = (pts: readonly Pt[]) => pts.map((q) => `${Math.round(q.x)},${Math.round(q.y)}`).join(";");
function routeHead(route: string): Pt | undefined {
  if (!route) return undefined;
  const cut = route.indexOf(";"), first = cut < 0 ? route : route.slice(0, cut), [x, y] = first.split(",").map(Number);
  return { x, y };
}
const routeRest = (route: string) => {
  const cut = route.indexOf(";");
  return cut < 0 ? "" : route.slice(cut + 1);
};
/** 길을 따라 걷는다 (field = "<컴포넌트>.route"). 끝까지 가면 true */
function followRoute(ctx: Ctx, id: number, field: string, step: number): boolean {
  let route = getStr(ctx, id, field), at = posOf(ctx, id);
  while (at && step > 0) {
    const head = routeHead(route);
    if (!head) break;
    const d = len(head.x - at.x, head.y - at.y);
    if (!walkToward(ctx, id, at, head, step)) break;
    step -= d;
    at = head;
    route = routeRest(route);
  }
  if (route !== getStr(ctx, id, field)) ctx.setField(id, field, route);
  return !route;
}
/** 길 찾기: 걸어갈 점들을 field 에 적는다 */
function routeTo(ctx: Ctx, id: number, field: string, to: Pt) {
  const at = posOf(ctx, id);
  if (!at) return;
  ctx.setField(id, field, routeText(ctx.path(at, to)));
}

/** 손님 그림: 클립 이름 (휠체어 손님은 앉은 자세 클립으로 바꾼다) */
function guestAnim(ctx: Ctx, g: number, clip: string) {
  const skin = getStr(ctx, g, F.guest.skin), chair = getNum(ctx, g, F.guest.chair);
  const wheel: Record<string, string> = { walk: "wheelchair_move", idle: "wheelchair_sit", sit: "wheelchair_sit", emote_yes: "wheelchair_look", emote_no: "wheelchair_look", pick_up: "wheelchair_look", interact: "wheelchair_look", holding: "wheelchair_move" };
  setSprite(ctx, g, `${skin}_${chair ? (wheel[clip] ?? "wheelchair_sit") : clip}`);
}
/** 손님 생각 (정보 창·소식 줄에 나온다). mood: +면 기쁨, -면 실망 */
function think(ctx: Ctx, g: number, text: string, mood: number) {
  ctx.setField(g, "guest.thought", text);
  const v = vars(ctx.game);
  if (mood !== 0 && ctx.rng.next() < 0.35) v[V.voice] = `${getStr(ctx, g, F.guest.name)}: "${text}"`;
  if (mood > 1) ctx.setField(g, "guest.happy", clamp(getNum(ctx, g, F.guest.happy) + 2, 0, 100));
}
/** 내리고 나서 기쁨·실망 몸짓 */
function emote(ctx: Ctx, p: P, g: number) {
  const good = getNum(ctx, g, F.guest.happy) >= 50;
  guestAnim(ctx, g, good ? "emote_yes" : "emote_no");
  ctx.setField(g, "guest.animT", 1.6);
  ctx.emit(good ? p.events.cheer : p.events.boo, g);
}
/** 들고 있던 것을 내려놓는다 (그냥 없어진다) */
function dropItem(ctx: Ctx, g: number) {
  const it = getNum(ctx, g, F.guest.item);
  if (it && ctx.alive(it)) ctx.destroy(it);
  ctx.setField(g, "guest.item", 0);
}

// ───────────────────────── 손님 ─────────────────────────

const FIRST = ["민", "서", "지", "하", "도", "예", "수", "윤", "준", "채", "아", "유", "시", "다", "로", "은"];
const LAST = ["준", "연", "우", "린", "아", "호", "빈", "율", "온", "솔", "결", "별", "담", "새", "람", "희"];
/** 공원 입구 (월드 px) */
function gate(ctx: Ctx, p: P): Pt {
  const { rows } = mapSize(ctx.def);
  return { x: (p.entranceX + 0.5) * p.tile, y: (rows - 0.6) * p.tile };
}
const pathTiles = new WeakMap<GameDef, Pt[]>();
/** 길 타일 전체 (정의에서 나오는 값이라 State 밖에 기억한다) */
function allPaths(def: GameDef): Pt[] {
  let out = pathTiles.get(def);
  if (out) return out;
  out = [];
  const { cols, rows } = mapSize(def);
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) if (isPath(def, x, y)) out.push({ x, y });
  pathTiles.set(def, out);
  return out;
}
function guestCount(ctx: Ctx): number {
  let n = 0;
  for (const t of ctx.tables(C.guest)) n += t.ids.length;
  return n;
}
/** 손님이 하나 온다: 입장료를 내고 입구에서 걷기 시작 */
function arrive(ctx: Ctx, p: P) {
  const at = gate(ctx, p), skin = p.guests[ctx.rng.int(0, p.guests.length - 1)];
  const g = ctx.spawn(skin, { pos: { x: at.x + ctx.rng.range(-10, 10), y: at.y } });
  const v = vars(ctx.game), money = ctx.rng.int(p.guestMoney.min, p.guestMoney.max);
  ctx.addComponent(g, "guest", {
    st: "idle",
    skin,
    name: `${FIRST[ctx.rng.int(0, FIRST.length - 1)]}${LAST[ctx.rng.int(0, LAST.length - 1)]}`,
    money: money - p.entryFee,
    happy: 55 + ctx.rng.int(0, 20),
    hunger: ctx.rng.int(0, 40),
    thirst: ctx.rng.int(0, 40),
    toilet: ctx.rng.int(0, 30),
    energy: 80 + ctx.rng.int(0, 20),
    fun: 30,
    tol: ctx.rng.int(3, 9),
    timer: ctx.rng.int(0, 20),
    thought: "어디부터 가 볼까?",
  });
  ctx.addComponent(g, "crossfade", { seconds: 0.2 });
  if (ctx.rng.next() < p.chairChance && p.chairs.length) {
    const chair = ctx.spawn(p.chairs[ctx.rng.int(0, p.chairs.length - 1)], { pos: { x: at.x, y: at.y } });
    ctx.addComponent(chair, "held", { by: g, kind: "chair" });
    ctx.setField(g, "guest.chair", chair);
  }
  faceYaw(ctx, g, 270);
  v[V.money] += p.entryFee;
  v[V.income] += p.entryFee;
  v[V.visitors] += 1;
  ctx.emit(p.events.cash, g);
}
/** 물건들 (가게·벤치·쓰레기통·장식) 과 그 자리 */
function stalls(ctx: Ctx): { id: number; shop: string; x: number; y: number; gx: number; gy: number }[] {
  const out: { id: number; shop: string; x: number; y: number; gx: number; gy: number }[] = [];
  for (const t of ctx.tables(C.stall)) {
    const c = core(t), s = fieldCol(t, F.stall.shop), gx = numCol(t, F.stall.gx), gy = numCol(t, F.stall.gy);
    for (let r = 0; r < t.ids.length; r++) out.push({ id: t.ids[r], shop: String(s?.[r] ?? ""), x: c.x[r], y: c.y[r], gx: gx?.[r] ?? 0, gy: gy?.[r] ?? 0 });
  }
  return out;
}
/** 다음에 할 일을 고른다 */
function decide(ctx: Ctx, p: P, g: number) {
  const n = (k: string) => getNum(ctx, g, `guest.${k}`), at = posOf(ctx, g), tile = p.tile;
  if (!at) return;
  const money = n("money"), happy = n("happy"), energy = n("energy");
  const goTo = (aim: string, tgt: number, to: Pt) => {
    ctx.setField(g, "guest.aim", aim);
    ctx.setField(g, "guest.tgt", tgt);
    ctx.setField(g, "guest.st", "walk");
    routeTo(ctx, g, F.guest.route, to);
  };
  const leave = (why: string) => {
    think(ctx, g, why, happy > 50 ? 1 : -1);
    goTo("exit", 0, gate(ctx, p));
  };
  if (energy < 12) return leave("다리가 아파... 집에 갈래");
  if (happy < 12) return leave("이 공원은 별로야. 집에 갈래");
  if (n("stay") > p.dayTicks / 60 * 1.4 && ctx.rng.next() < 0.3) return leave(happy > 60 ? "오늘 정말 즐거웠어!" : "이제 집에 가야지");
  const all = stalls(ctx);
  const near = (kinds: string[], cost: (s: ShopDef) => boolean) => {
    let best: (typeof all)[number] | undefined, bd = Infinity;
    for (const s of all) {
      const def = shopOf(p, s.shop);
      if (!def || !kinds.includes(def.kind) || !cost(def)) continue;
      const d = len(s.gx - at.x, s.gy - at.y) + ctx.rng.range(0, 3 * tile);
      if (d < bd) (bd = d), (best = s);
    }
    return best;
  };
  const visit = (s: (typeof all)[number]) => goTo("shop", s.id, { x: s.gx, y: s.gy });
  if (n("toilet") > 70) {
    const s = near(["toilet"], () => true);
    if (s) return visit(s);
    think(ctx, g, "화장실이 어디 있지?!", -1);
  }
  const hungry = n("hunger") > 60, thirsty = n("thirst") > 60;
  if (hungry || thirsty) {
    const s = near(hungry ? ["food"] : ["drink"], (d) => d.price <= money);
    if (s) return visit(s);
    if (money < 3) return leave("돈을 다 썼어. 집에 가자");
    think(ctx, g, hungry ? "배고파... 먹을 데가 없네" : "목말라... 마실 게 없나?", -1);
  }
  if (energy < 35) {
    const s = near(["bench"], () => true);
    if (s) return visit(s);
    think(ctx, g, "앉을 데가 없네...", -1);
  }
  // 놀이기구: 흥분도가 높을수록, 아직 안 탄 것일수록 끌린다
  let pick = 0, score = -Infinity;
  for (const r of ridesOf(ctx)) {
    if (getStr(ctx, r, F.ride.state) !== "open") continue;
    const q = queueOf(ctx, r).length, price = getNum(ctx, r, F.ride.price), it = getNum(ctx, r, F.ride.intense);
    if (q >= p.queueMax || price > money) continue;
    if (it > n("tol") + 2.5) continue;
    const sc = getNum(ctx, r, F.ride.excite) - q * 0.3 - (r === n("last") ? 4 : 0) + ctx.rng.range(0, 3);
    if (sc > score) (score = sc), (pick = r);
  }
  if (pick && ctx.rng.next() < 0.85) {
    const lot = lotDef(p, getNum(ctx, pick, F.ride.lot)), q = queueRow(lot);
    return goTo("ride", pick, tileCenter(tile, q.entrance, q.path));
  }
  if (!ridesOf(ctx).some((r) => getStr(ctx, r, F.ride.state) === "open") && ctx.rng.next() < 0.5) think(ctx, g, "탈 게 하나도 없잖아!", -1), ctx.setField(g, "guest.happy", happy - 6);
  if (money < 3 && n("rides") > 0) return leave("돈을 다 썼어. 집에 가자");
  // 구경: 아무 길이나 걷는다 (가끔 안내소에 들른다)
  if (ctx.rng.next() < 0.15) {
    const s = near(["info"], () => true);
    if (s) return visit(s);
  }
  const paths = allPaths(ctx.def), t = paths[ctx.rng.int(0, paths.length - 1)];
  goTo("wander", 0, tileCenter(tile, t.x, t.y));
}
/** 길 끝에 닿았을 때 */
function reach(ctx: Ctx, p: P, g: number) {
  const aim = getStr(ctx, g, F.guest.aim), tgt = getNum(ctx, g, F.guest.tgt), v = vars(ctx.game);
  ctx.setField(g, "guest.st", "idle");
  ctx.setField(g, "guest.timer", 20 + ctx.rng.int(0, 40));
  if (aim === "exit") {
    const chair = getNum(ctx, g, F.guest.chair);
    if (chair) ctx.destroy(chair);
    dropItem(ctx, g);
    v[V.left] += 1;
    return ctx.destroy(g);
  }
  if (aim === "ride") {
    if (!ctx.alive(tgt) || getStr(ctx, tgt, F.ride.state) !== "open") return think(ctx, g, "놀이기구가 멈췄네...", -1);
    if (queueOf(ctx, tgt).length >= p.queueMax) return think(ctx, g, "줄이 너무 길어!", -1);
    v[V.qseq] += 1;
    ctx.setField(g, "guest.st", "queue");
    ctx.setField(g, "guest.ride", tgt);
    ctx.setField(g, "guest.qpos", v[V.qseq]);
    ctx.setField(g, "guest.wait", 0);
    guestAnim(ctx, g, "walk");
    return;
  }
  if (aim === "shop" && ctx.alive(tgt)) {
    const def = shopOf(p, getStr(ctx, tgt, F.stall.shop)), at = posOf(ctx, tgt), me = posOf(ctx, g);
    if (!def || !at || !me) return;
    faceYaw(ctx, g, angleOf(at.x - me.x, at.y - me.y));
    ctx.setField(g, "guest.st", "shop");
    ctx.setField(g, "guest.timer", def.kind === "bench" ? 7 : def.kind === "toilet" ? 2.5 : 1.2);
    if (def.kind === "bench") {
      setPos(ctx, g, at.x, at.y);
      faceYaw(ctx, g, getNum(ctx, tgt, "look.angle") + 180);
      guestAnim(ctx, g, "sit");
      ctx.setField(g, "height.z", p.tile * 0.12);
    } else if (def.kind === "toilet") {
      ctx.setField(g, "look.alpha", 0);
      const chair = getNum(ctx, g, F.guest.chair);
      if (chair) ctx.setField(chair, "look.alpha", 0);
    } else guestAnim(ctx, g, "interact");
  }
}
/** 가게 볼일을 마친다 */
function finishShop(ctx: Ctx, p: P, g: number) {
  const tgt = getNum(ctx, g, F.guest.tgt), v = vars(ctx.game);
  ctx.setField(g, "guest.st", "idle");
  ctx.setField(g, "guest.timer", 10);
  ctx.setField(g, "height.z", 0);
  ctx.setField(g, "look.alpha", 1);
  const chair = getNum(ctx, g, F.guest.chair);
  if (chair) ctx.setField(chair, "look.alpha", 1);
  guestAnim(ctx, g, "idle");
  if (!ctx.alive(tgt)) return;
  const def = shopOf(p, getStr(ctx, tgt, F.stall.shop));
  if (!def) return;
  // 벤치에서 일어나면 길로 돌아온다
  if (def.kind === "bench") {
    setPos(ctx, g, getNum(ctx, tgt, F.stall.gx), getNum(ctx, tgt, F.stall.gy));
    ctx.setField(g, "guest.energy", 100);
    return think(ctx, g, "잠깐 쉬니까 살 것 같다", 1);
  }
  ctx.setField(tgt, "stall.sold", getNum(ctx, tgt, F.stall.sold) + 1);
  if (def.kind === "toilet") {
    ctx.setField(g, "guest.toilet", 0);
    return think(ctx, g, "휴, 살았다!", 1);
  }
  if (def.kind === "info") {
    ctx.setField(g, "guest.happy", clamp(getNum(ctx, g, F.guest.happy) + 8, 0, 100));
    return think(ctx, g, "공원 지도를 받았다!", 1);
  }
  const money = getNum(ctx, g, F.guest.money);
  if (money < def.price) return think(ctx, g, "돈이 모자라...", -1);
  ctx.setField(g, "guest.money", money - def.price);
  v[V.money] += def.price;
  v[V.income] += def.price;
  ctx.setField(tgt, "stall.revenue", getNum(ctx, tgt, F.stall.revenue) + def.price);
  ctx.setField(g, "guest.hunger", Math.max(0, getNum(ctx, g, F.guest.hunger) - def.hunger));
  ctx.setField(g, "guest.thirst", Math.max(0, getNum(ctx, g, F.guest.thirst) - def.thirst));
  if (def.thirst) ctx.setField(g, "guest.toilet", getNum(ctx, g, F.guest.toilet) + 15);
  ctx.setField(g, "guest.happy", clamp(getNum(ctx, g, F.guest.happy) + 4, 0, 100));
  ctx.emit(p.events.cash, g);
  dropItem(ctx, g);
  const what = def.menu[ctx.rng.int(0, def.menu.length - 1)];
  if (what) {
    const me = posOf(ctx, g) ?? { x: 0, y: 0 };
    const it = put(ctx, what, me.x, me.y, 0, 0, 0.55);
    ctx.addComponent(it, "held", { by: g, kind: "food" });
    ctx.setField(g, "guest.item", it);
    ctx.setField(g, "guest.itemT", 14 + ctx.rng.int(0, 10));
  }
  think(ctx, g, def.thirst > def.hunger ? ["시원하다!", "목이 확 풀리네", "달콤해!"][g % 3] : ["맛있다!", "든든하다", "또 사 먹어야지"][g % 3], 1);
}
/** 다 먹은 것: 근처에 쓰레기통이 없으면 길에 버린다 */
function litter(ctx: Ctx, p: P, g: number) {
  const at = posOf(ctx, g);
  dropItem(ctx, g);
  if (!at) return;
  const tile = p.tile;
  for (const s of stalls(ctx)) if (shopOf(p, s.shop)?.kind === "bin" && len(s.x - at.x, s.y - at.y) < 4 * tile) return;
  if (!p.litter.length) return;
  const id = put(ctx, p.litter[ctx.rng.int(0, p.litter.length - 1)], at.x + ctx.rng.range(-8, 8), at.y + ctx.rng.range(-8, 8), ctx.rng.int(0, 359));
  ctx.addComponent(id, "litter", {});
  ctx.emit(p.events.litter, id);
}
/** 들고 있는 것·휠체어를 손님 자리에 둔다 */
function placeHeld(ctx: Ctx, p: P) {
  const tile = p.tile;
  for (const t of ctx.tables(C.held)) {
    const by = numCol(t, F.held.by), kind = fieldCol(t, F.held.kind);
    for (let r = 0; r < t.ids.length; r++) {
      const id = t.ids[r], g = by?.[r] ?? 0, at = posOf(ctx, g);
      if (!at || !ctx.alive(g)) {
        ctx.destroy(id);
        continue;
      }
      const yaw = getNum(ctx, g, "look.angle"), [c, s] = cosSin(yaw), z = getNum(ctx, g, "height.z");
      if (kind?.[r] === "chair") {
        setPos(ctx, id, at.x, at.y);
        faceYaw(ctx, id, yaw);
        ctx.setField(id, "height.z", z);
      } else if (kind?.[r] === "cart") {
        setPos(ctx, id, at.x + c * 0.45 * tile, at.y + s * 0.45 * tile);
        faceYaw(ctx, id, yaw);
      } else {
        // 오른손 앞 (오른쪽 = 바라보는 쪽에서 시계 방향 90°)
        setPos(ctx, id, at.x + (c * 0.12 - s * 0.16) * tile, at.y + (s * 0.12 + c * 0.16) * tile);
        faceYaw(ctx, id, yaw);
        ctx.setField(id, "height.z", z + 0.42 * tile);
      }
    }
  }
}
/** 손님 한 틱 */
function runGuests(ctx: Ctx, p: P, dt: number) {
  const tile = p.tile, near = (a: Pt, b: Pt, r: number) => Math.abs(a.x - b.x) < r && Math.abs(a.y - b.y) < r;
  const litters: Pt[] = [], auras: Pt[] = [];
  for (const t of ctx.tables(C.litter)) {
    const c = core(t);
    for (let r = 0; r < t.ids.length; r++) litters.push({ x: c.x[r], y: c.y[r] });
  }
  for (const s of stalls(ctx)) {
    const k = shopOf(p, s.shop)?.kind;
    if (k === "deco" || k === "info") auras.push({ x: s.x, y: s.y });
  }
  for (const t of ctx.tables(C.guest)) {
    const st = fieldCol(t, F.guest.st);
    for (let r = 0; r < t.ids.length; r++) {
      const g = t.ids[r], at = posOf(ctx, g);
      if (!at || !ctx.alive(g)) continue;
      const n = (k: string) => getNum(ctx, g, `guest.${k}`), set = (k: string, val: number) => ctx.setField(g, `guest.${k}`, val);
      const state = st?.[r];
      // 필요가 차오르고, 기분은 그에 따라 오르내린다
      set("stay", n("stay") + dt);
      set("hunger", Math.min(100, n("hunger") + dt * 0.9));
      set("thirst", Math.min(100, n("thirst") + dt * 1.1));
      set("toilet", Math.min(100, n("toilet") + dt * 0.55));
      if (state !== "shop") set("energy", Math.max(0, n("energy") - dt * (state === "walk" ? 0.5 : 0.2)));
      let mood = 0;
      if (n("hunger") > 80 || n("thirst") > 80) mood -= 0.8;
      if (n("toilet") > 85) mood -= 1.2;
      if (n("energy") < 25) mood -= 0.5;
      if (state === "queue" && n("wait") > 40) mood -= 0.6;
      let dirty = 0;
      for (const l of litters) if (near(l, at, 3 * tile)) dirty++;
      mood -= Math.min(2, dirty * 0.25);
      for (const a of auras) if (near(a, at, 3 * tile)) mood += 0.35;
      set("happy", clamp(n("happy") + mood * dt, 0, 100));
      if (dirty >= 4 && ctx.rng.next() < dt * 0.05) think(ctx, g, "여기 너무 지저분해...", -1);
      // 손에 든 것 먹기
      if (n("item")) {
        set("itemT", n("itemT") - dt);
        if (n("itemT") <= 0) litter(ctx, p, g);
      }
      if (n("animT") > 0) {
        set("animT", n("animT") - dt);
        if (n("animT") <= 0 && state === "idle") guestAnim(ctx, g, "idle");
        continue;
      }
      if (state === "walk") {
        guestAnim(ctx, g, n("item") ? "holding" : "walk");
        if (followRoute(ctx, g, F.guest.route, p.walk * dt * (n("chair") ? 0.8 : 1))) reach(ctx, p, g);
      } else if (state === "queue") {
        if (n("wait") > 70) {
          think(ctx, g, "줄이 안 줄어! 그만 기다릴래", -1);
          set("happy", n("happy") - 10);
          leaveRide(ctx, p, g, n("ride"), false);
        }
      } else if (state === "shop") {
        set("timer", n("timer") - dt);
        if (getStr(ctx, getNum(ctx, g, F.guest.tgt), F.stall.shop) && n("timer") <= 0) finishShop(ctx, p, g);
        else if (!ctx.alive(n("tgt"))) finishShop(ctx, p, g);
        if (shopOf(p, getStr(ctx, n("tgt"), F.stall.shop))?.kind === "bench") set("energy", Math.min(100, n("energy") + dt * 10));
      } else if (state === "idle") {
        guestAnim(ctx, g, "idle");
        set("timer", n("timer") - dt * 60);
        if (n("timer") <= 0) decide(ctx, p, g);
      }
    }
  }
}

// ───────────────────────── 청소부 ─────────────────────────

function hireStaff(ctx: Ctx, p: P) {
  const v = vars(ctx.game);
  if (v[V.money] < p.staffCost) return say(ctx, `돈이 모자라요 ($${p.staffCost})`);
  v[V.money] -= p.staffCost;
  const at = gate(ctx, p), id = ctx.spawn(p.staffPrefab, { pos: { x: at.x, y: at.y - p.tile } });
  ctx.addComponent(id, "staff", { st: "idle" });
  ctx.addComponent(id, "crossfade", { seconds: 0.2 });
  const cart = put(ctx, p.staffCart, at.x, at.y, 0, 0, 0.8);
  ctx.addComponent(cart, "held", { by: id, kind: "cart" });
  v[V.staff] += 1;
  ctx.emit(p.events.build, id);
  say(ctx, `청소부를 고용했어요. 하루 품삯 $${p.staffWage}`);
}
/** 청소부: 가장 가까운 쓰레기로 걸어가 줍는다 */
function runStaff(ctx: Ctx, p: P, dt: number) {
  const tile = p.tile;
  const trash: { id: number; x: number; y: number }[] = [];
  for (const t of ctx.tables(C.litter)) {
    const c = core(t);
    for (let r = 0; r < t.ids.length; r++) if (ctx.alive(t.ids[r])) trash.push({ id: t.ids[r], x: c.x[r], y: c.y[r] });
  }
  const taken = new Set<number>();
  for (const t of ctx.tables(C.staff)) {
    const st = fieldCol(t, F.staff.st), tg = numCol(t, F.staff.tgt);
    for (let r = 0; r < t.ids.length; r++) if (st?.[r] === "walk" && tg?.[r]) taken.add(tg[r]);
  }
  for (const t of ctx.tables(C.staff)) {
    const st = fieldCol(t, F.staff.st);
    for (let r = 0; r < t.ids.length; r++) {
      const id = t.ids[r], at = posOf(ctx, id), skin = p.staffSkin;
      if (!at) continue;
      const timer = getNum(ctx, id, F.staff.timer) - dt;
      ctx.setField(id, "staff.timer", timer);
      if (st?.[r] === "sweep") {
        if (timer <= 0) {
          const tgt = getNum(ctx, id, F.staff.tgt);
          if (ctx.alive(tgt)) ctx.destroy(tgt), ctx.emit(p.events.sweep, id);
          ctx.setField(id, "staff.st", "idle");
        }
      } else if (st?.[r] === "walk") {
        setSprite(ctx, id, `${skin}_walk`);
        const tgt = getNum(ctx, id, F.staff.tgt);
        if (tgt && !ctx.alive(tgt)) ctx.setField(id, "staff.st", "idle");
        else if (followRoute(ctx, id, F.staff.route, p.walk * 1.15 * dt)) {
          if (tgt) {
            ctx.setField(id, "staff.st", "sweep");
            ctx.setField(id, "staff.timer", 1);
            setSprite(ctx, id, `${skin}_pick_up`);
          } else ctx.setField(id, "staff.st", "idle");
        }
      } else {
        setSprite(ctx, id, `${skin}_idle`);
        if (timer > 0) continue;
        let best: (typeof trash)[number] | undefined, bd = Infinity;
        for (const l of trash) {
          if (taken.has(l.id)) continue;
          const d = len(l.x - at.x, l.y - at.y);
          if (d < bd) (bd = d), (best = l);
        }
        if (best) {
          taken.add(best.id);
          ctx.setField(id, "staff.tgt", best.id);
          routeTo(ctx, id, F.staff.route, best);
        } else {
          const paths = allPaths(ctx.def), w = paths[ctx.rng.int(0, paths.length - 1)];
          ctx.setField(id, "staff.tgt", 0);
          routeTo(ctx, id, F.staff.route, tileCenter(tile, w.x, w.y));
        }
        ctx.setField(id, "staff.st", "walk");
        ctx.setField(id, "staff.timer", 1);
      }
    }
  }
}

// ───────────────────────── 가게·장식 놓기 ─────────────────────────

/** 물건 모델의 앞이 angle 0 에서 -x 를 본다: 길 쪽을 보게 돌리는 각도 */
const FRONT = 180;
/** 이 타일에 물건을 놓을 수 있는가 (안 되면 까닭) */
function shopSpot(ctx: Ctx, p: P, tx: number, ty: number): string {
  if (!isLawn(ctx.def, tx, ty)) return "잔디에만 놓을 수 있어요";
  if (lotAt(p, tx, ty) >= 0) return "놀이기구 땅에는 못 놓아요";
  if (reserved(p, tx, ty)) return "놀이기구 줄 자리예요";
  if (occupied(ctx, p.tile).has(ty * 1000 + tx)) return "이미 뭔가 있어요";
  if (!pathNeighbor(ctx.def, tx, ty)) return "길 바로 옆에 놓아야 손님이 와요";
  return "";
}
function placeShop(ctx: Ctx, p: P, s: ShopDef, tx: number, ty: number, free = false): number {
  const v = vars(ctx.game), tile = p.tile;
  const why = shopSpot(ctx, p, tx, ty);
  if (why) return say(ctx, why), 0;
  if (!free && v[V.money] < s.cost) return say(ctx, `돈이 모자라요 ($${s.cost})`), 0;
  if (!free) v[V.money] -= s.cost;
  const n = pathNeighbor(ctx.def, tx, ty) ?? { x: tx, y: ty }, c = tileCenter(tile, tx, ty), g = tileCenter(tile, n.x, n.y);
  const face = angleOf(g.x - c.x, g.y - c.y);
  const id = put(ctx, s.stall, c.x, c.y, s.kind === "deco" ? ctx.rng.int(0, 3) * 90 : face + FRONT);
  ctx.addComponent(id, "stall", { shop: s.key, gx: g.x, gy: g.y });
  const child = (prefab: string, ox: number, oy: number, z: number, scale: number) => {
    const k = put(ctx, prefab, c.x + ox, c.y + oy, face, z, scale);
    ctx.addComponent(k, "parent", { id, ox, oy, flip: false });
  };
  // 지붕 위 큰 간판 (sign_ 프리팹의 tween 이 돌린다) 과 계산대 위 소품
  if (s.sign) child(s.sign, 0, 0, 1.5 * tile, 1.3);
  const [fc, fs] = cosSin(face);
  s.props.forEach((prop, i) => {
    const side = (i - (s.props.length - 1) / 2) * 0.28;
    child(prop, (fc * 0.38 - fs * side) * tile, (fs * 0.38 + fc * side) * tile, 0.62 * tile, 0.7);
  });
  ctx.emit(p.events.build, id);
  return id;
}
function sellStall(ctx: Ctx, p: P, id: number) {
  const s = shopOf(p, getStr(ctx, id, F.stall.shop));
  vars(ctx.game)[V.money] += Math.round((s?.cost ?? 0) / 2);
  ctx.destroy(id);
}
/** 땅에 지어진 놀이기구 (없으면 0) */
function rideOnLot(ctx: Ctx, lot: number): number {
  for (const r of ridesOf(ctx)) if (getNum(ctx, r, F.ride.lot) === lot) return r;
  return 0;
}
function placeCoaster(ctx: Ctx, p: P, c: CoasterDef, tx: number, ty: number) {
  const lot = lotAt(p, tx, ty), v = vars(ctx.game);
  if (lot < 0) return say(ctx, "초록색 빈 땅에 지어요");
  if (rideOnLot(ctx, lot)) return say(ctx, "이 땅에는 이미 놀이기구가 있어요");
  if (v[V.money] < c.cost) return say(ctx, `돈이 모자라요 ($${c.cost})`);
  v[V.money] -= c.cost;
  v[V.tool] = "";
  const ride = buildStation(ctx, p, lot, c);
  ctx.emit(p.events.build, ride);
  openBuild(ctx, p, ride, c);
  say(ctx, "역에서 트랙을 이어 가 한 바퀴 돌아오세요 ({@trackHow})", 300);
}

// ───────────────────────── 돈·평점·목표 ─────────────────────────

function openRides(ctx: Ctx): number[] {
  return ridesOf(ctx).filter((r) => getStr(ctx, r, F.ride.state) === "open");
}
function countShops(ctx: Ctx, p: P, kinds: string[]): number {
  return stalls(ctx).filter((s) => kinds.includes(shopOf(p, s.shop)?.kind ?? "")).length;
}
function countLitter(ctx: Ctx): number {
  let n = 0;
  for (const t of ctx.tables(C.litter)) n += t.ids.length;
  return n;
}
/** 목표 하나의 지금 값 */
function measure(ctx: Ctx, p: P, kind: string): number {
  const v = vars(ctx.game);
  switch (kind) {
    case "ride":
      return openRides(ctx).length;
    case "shops":
      return countShops(ctx, p, ["food", "drink"]);
    case "guests":
      return guestCount(ctx);
    case "loop":
      return openRides(ctx).filter((r) => getStr(ctx, r, F.ride.track).includes("O")).length;
    case "rating":
      return v[V.rating];
    case "rides":
      return ridesOf(ctx).reduce((a, r) => a + getNum(ctx, r, F.ride.served), 0);
    case "staff":
      return v[V.staff];
    case "excite":
      return Math.max(0, ...openRides(ctx).map((r) => getNum(ctx, r, F.ride.excite)));
    default:
      return 0;
  }
}
function runEconomy(ctx: Ctx, p: P, dt: number) {
  const v = vars(ctx.game);
  // 평점: 손님 기분 평균 + 놀이기구 수 - 쓰레기
  const moods: number[] = [];
  for (const t of ctx.tables(C.guest)) {
    const h = numCol(t, F.guest.happy);
    for (let r = 0; r < t.ids.length; r++) moods.push(h?.[r] ?? 50);
  }
  const avg = moods.length ? moods.reduce((a, b) => a + b, 0) / moods.length : 50, rides = openRides(ctx).length;
  const target = clamp(avg * p.rating.mood + Math.min(p.rating.maxRides, rides) * p.rating.perRide - countLitter(ctx) * p.rating.litter - (rides ? 0 : p.rating.noRides), 0, 100);
  v[V.rating] = Math.round(v[V.ratingF] = v[V.ratingF] + (target - v[V.ratingF]) * Math.min(1, dt * 0.5));
  // 손님이 온다 (평점이 높을수록 자주, 공원이 클수록 많이)
  const cap = Math.round(p.maxGuests + openRides(ctx).reduce((a, r) => a + p.perRide + p.perExcite * getNum(ctx, r, F.ride.excite), 0)) + p.perShop * countShops(ctx, p, ["food", "drink", "toilet", "info"]);
  v[V.cap] = cap;
  if (guestCount(ctx) < cap) {
    v[V.arriveAcc] += dt * p.arrive * (0.3 + v[V.rating] / 70) * (rides ? 1 : 0.35);
    if (v[V.arriveAcc] >= 1) {
      v[V.arriveAcc] -= 1;
      arrive(ctx, p);
    }
  }
  // 하루가 지나면 유지비·품삯을 내고 결산
  v[V.dayT] += dt * 60;
  if (v[V.dayT] >= p.dayTicks) {
    v[V.dayT] = 0;
    const upkeep = Math.round(ridesOf(ctx).reduce((a, r) => a + getNum(ctx, r, F.ride.cost) * p.upkeep.ride, 0) + v[V.staff] * p.staffWage + countShops(ctx, p, ["food", "drink", "toilet", "info"]) * p.upkeep.shop);
    v[V.money] -= upkeep;
    say(ctx, `${v[V.day]}일째 결산: 번 돈 $${v[V.income]} · 유지비 $${upkeep}`, 300);
    v[V.income] = 0;
    v[V.day] += 1;
    v[V.debt] = v[V.money] < 0 ? v[V.debt] + 1 : 0;
    ctx.emit(p.events.day, 0);
    if (v[V.debt] >= p.bankruptDays) return finish(ctx, p, false, `빚을 ${p.bankruptDays}일 동안 못 갚아 공원이 문을 닫았어요`);
    if (v[V.day] > p.days && !v[V.won]) return finish(ctx, p, false, `축제 날까지 손님 ${p.goalGuests}명 · 평점 ${p.goalRating} 을 못 이뤘어요`);
  }
  // 목표
  const goal = p.goals[v[V.goal]];
  if (goal) {
    const cur = measure(ctx, p, goal.kind);
    v[V.goalText] = `목표 ${v[V.goal] + 1}/${p.goals.length}: ${goal.text} (${Math.floor(cur)}/${goal.need})`;
    if (cur >= goal.need) {
      v[V.goal] += 1;
      v[V.money] += goal.reward;
      const opened = [...p.coasters.filter((c) => c.unlock === v[V.goal]).map((c) => c.name), ...p.shops.filter((s) => s.unlock === v[V.goal]).map((s) => s.name)];
      say(ctx, `목표 달성! 상금 $${goal.reward}${opened.length ? ` · 새로 열림: ${opened.join(", ")}` : ""}`, 360);
      ctx.emit(p.events.goal, v[V.goal]);
    }
  } else v[V.goalText] = `축제 목표: 손님 ${p.goalGuests}명 · 평점 ${p.goalRating} (${p.days}일째까지)`;
  if (!v[V.won] && guestCount(ctx) >= p.goalGuests && v[V.rating] >= p.goalRating) finish(ctx, p, true, `${v[V.day]}일 만에 손님 ${guestCount(ctx)}명, 평점 ${v[V.rating]}!`);
}
function finish(ctx: Ctx, p: P, won: boolean, why: string) {
  const v = vars(ctx.game);
  v[V.endText] = why;
  if (won) v[V.won] = true;
  ctx.emit(won ? p.events.win : p.events.lose, 0);
  ctx.push(won ? "won" : "lost");
}

// ───────────────────────── 도구 막대·커서 ─────────────────────────

const TOOLS: [string, string, string][] = [
  ["coaster", "롤러코스터", "i_coaster"],
  ["food", "먹거리", "i_burger"],
  ["drink", "음료·편의", "i_drinks"],
  ["rest", "벤치·쓰레기통", "i_bench"],
  ["deco", "장식", "i_tree"],
  ["staff", "청소부 고용", "i_staff"],
];
function spawnToolbar(ctx: Ctx) {
  TOOLS.forEach(([key, name, icon], i) => {
    const id = ctx.spawn("tool_btn", { pos: { x: 90, y: 106 + i * 42 } });
    ctx.setField(id, "tool.key", key);
    ctx.setField(id, "label.text", `${name}  ${i + 1} `);
    const ic = ctx.spawn(icon);
    ctx.setField(ic, "parent.id", id);
    ctx.setField(ic, "parent.ox", -56);
    ctx.setField(ic, "parent.oy", 14);
    ctx.setField(ic, "look.scale", 0.48);
  });
}
/** 화면 px 위의 도구 막대 단추 */
function toolAt(ctx: Ctx, at: Pt): string {
  for (const t of ctx.tables(C.tool)) {
    const c = core(t), k = fieldCol(t, F.tool.key);
    for (let r = 0; r < t.ids.length; r++) if (Math.abs(at.x - c.x[r]) <= c.w[r] / 2 && Math.abs(at.y - c.y[r]) <= c.h[r] / 2) return String(k?.[r] ?? "");
  }
  return "";
}
function useTool(ctx: Ctx, p: P, key: string) {
  if (key === "staff") return hireStaff(ctx, p);
  vars(ctx.game)[V.tool] = "";
  openMenu(ctx, p, key);
}
/** 커서 표시: 고른 칸 (놓을 수 있으면 초록, 아니면 빨강) 과 놓을 가게 미리보기 */
function showCursor(ctx: Ctx, p: P) {
  const v = vars(ctx.game), tile = p.tile, hl = hlId(ctx), gh = ghostId(ctx), tool = String(v[V.tool]);
  const c = tileCenter(tile, v[V.cx], v[V.cy]), hide = v[V.mode] === "menu" || v[V.mode] === "info" || v[V.mode] === "build";
  if (hl) {
    setPos(ctx, hl, c.x, c.y);
    let ok = true;
    if (tool.startsWith("shop:")) ok = !shopSpot(ctx, p, v[V.cx], v[V.cy]);
    else if (tool.startsWith("coaster:")) {
      const lot = lotAt(p, v[V.cx], v[V.cy]);
      ok = lot >= 0 && !rideOnLot(ctx, lot);
    }
    ctx.setField(hl, "look.alpha", hide ? 0 : 0.75);
    ctx.setField(hl, "look.tint", ok ? "#7dff8a" : "#ff6b6b");
  }
  // 코스터를 고르면 빈 땅이 밝아진다
  for (const t of ctx.tables(C.lot_mark)) {
    const k = numCol(t, F.lot_mark.lot);
    for (let r = 0; r < t.ids.length; r++) {
      const free = !rideOnLot(ctx, k?.[r] ?? 0), on = tool.startsWith("coaster:") && free;
      ctx.setField(t.ids[r], "look.mix", on ? 0.45 : 0);
    }
  }
  if (!gh) return;
  const s = tool.startsWith("shop:") ? shopOf(p, tool.slice(5)) : undefined;
  if (!s || hide) return ctx.setField(gh, "look.alpha", 0);
  setSprite(ctx, gh, s.stall);
  setPos(ctx, gh, c.x, c.y);
  const n = pathNeighbor(ctx.def, v[V.cx], v[V.cy]);
  if (n) faceYaw(ctx, gh, angleOf(n.x - v[V.cx], n.y - v[V.cy]) + FRONT);
  ctx.setField(gh, "look.alpha", 0.6);
}
/** 바닥의 한 점 (월드 px): 마우스면 광선이 닿은 곳, 키보드면 커서 칸 가운데 */
function aimPoint(ctx: Ctx, p: P): Pt {
  const v = vars(ctx.game), at = ctx.pointer;
  if (v[V.mouse] && at) {
    const ray = screenRay(ctx.def, ctx.game, at);
    if (ray && ray.dir.z < -1e-6) {
      const k = -ray.from.z / ray.dir.z;
      return { x: ray.from.x + ray.dir.x * k, y: ray.from.y + ray.dir.y * k };
    }
  }
  return tileCenter(p.tile, v[V.cx], v[V.cy]);
}
/** 고른 칸에 도구를 쓰거나, 도구가 없으면 그 자리의 손님·가게·놀이기구를 살펴본다 */
function worldClick(ctx: Ctx, p: P) {
  const v = vars(ctx.game), tool = String(v[V.tool]), tx = v[V.cx], ty = v[V.cy], tile = p.tile;
  if (tool.startsWith("shop:")) {
    const s = shopOf(p, tool.slice(5));
    if (s && placeShop(ctx, p, s, tx, ty)) say(ctx, `${s.name} 을(를) 놓았어요 ({@keepOrStop})`);
    return;
  }
  if (tool.startsWith("coaster:")) {
    const c = coasterOf(p, tool.slice(8));
    return c && placeCoaster(ctx, p, c, tx, ty);
  }
  const aim = aimPoint(ctx, p);
  let best = 0, bd = 0.7 * tile;
  for (const t of ctx.tables(C.guest)) {
    const c = core(t), st = fieldCol(t, F.guest.st);
    for (let r = 0; r < t.ids.length; r++) {
      if (st?.[r] === "ride") continue;
      const d = len(c.x[r] - aim.x, c.y[r] - aim.y);
      if (d < bd) (bd = d), (best = t.ids[r]);
    }
  }
  if (best) return openInfo(ctx, p, best);
  for (const s of stalls(ctx)) if (Math.floor(s.x / tile) === tx && Math.floor(s.y / tile) === ty) return openInfo(ctx, p, s.id);
  const lot = lotAt(p, tx, ty);
  if (lot >= 0) {
    const ride = rideOnLot(ctx, lot);
    if (ride) return getStr(ctx, ride, F.ride.state) === "build" ? openBuild(ctx, p, ride) : openInfo(ctx, p, ride);
    return say(ctx, "빈 땅이에요. 롤러코스터(1)를 골라 지어 보세요");
  }
}
/** 패널 버튼 (focus 이벤트) */
function onPick(ctx: Ctx, p: P, key: string) {
  const v = vars(ctx.game);
  if (key.startsWith("coaster:") || key.startsWith("shop:")) {
    const need = key.startsWith("coaster:") ? coasterOf(p, key.slice(8))?.unlock : shopOf(p, key.slice(5))?.unlock;
    if (!unlocked(ctx, need ?? 0)) return say(ctx, `목표 ${need}개를 이루면 열려요`);
    closePanel(ctx);
    v[V.tool] = key;
    return say(ctx, key.startsWith("coaster:") ? "지을 빈 땅(초록)을 고르세요" : "길 바로 옆 잔디를 고르세요", 240);
  }
  if (key.startsWith("el:") || ["undo", "finish", "leave", "demolish"].includes(key)) return buildAction(ctx, p, key);
  const id = v[V.info];
  if (key === "edit" && ctx.alive(id)) {
    for (const g of ridersOf(ctx, id).concat(queueOf(ctx, id))) leaveRide(ctx, p, g, id, false);
    for (const c of carsOf(ctx, id)) ctx.destroy(c);
    ctx.setField(id, "ride.state", "build");
    return openBuild(ctx, p, id);
  }
  if (key === "toggle" && ctx.alive(id)) {
    const open = getStr(ctx, id, F.ride.state) === "open";
    if (open) for (const g of queueOf(ctx, id)) leaveRide(ctx, p, g, id, false);
    ctx.setField(id, "ride.state", open ? "closed" : "open");
    return openInfo(ctx, p, id);
  }
  if (key === "sell" && ctx.alive(id)) sellStall(ctx, p, id);
  closePanel(ctx);
}
/** 숫자 키 → 트랙 조각 (짓는 중) 또는 도구 (평소) */
const NUM_KEYS = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const KEY_OF = "1234567890zx";
function numberKeys(ctx: Ctx, p: P) {
  const v = vars(ctx.game);
  NUM_KEYS.forEach((a, i) => {
    if (!ctx.pressed.has(a)) return;
    if (v[V.mode] === "build") {
      const ride = v[V.build], c = coasterOf(p, getStr(ctx, ride, F.ride.kind));
      const keys = [...PALETTE].filter((k) => k !== "O" || c?.loops);
      const want = KEY_OF[i];
      const el = keys.find((k) => ELEMENTS[k].key === want);
      if (el) buildAction(ctx, p, `el:${el}`);
    } else if (i < TOOLS.length) useTool(ctx, p, TOOLS[i][0]);
  });
}
/** 게임패드의 짓기 버튼: 짓기 창이 없으면 첫 짓기 창, 열려 있으면 다음 짓기로 (숫자 키 대신) */
function nextTool(ctx: Ctx, p: P) {
  const v = vars(ctx.game);
  if (v[V.mode] === "build") return;
  const menus = TOOLS.filter(([k]) => k !== "staff"); // 청소부 고용은 창 없이 바로 돈을 쓰므로 돌아가며 열지 않는다
  const i = v[V.mode] === "menu" ? menus.findIndex(([k]) => k === v[V.menuCat]) : -1;
  useTool(ctx, p, menus[(i + 1) % menus.length][0]);
}
/** 패널 글 (정보 창은 매 틱 새로) */
function refreshInfo(ctx: Ctx, p: P) {
  const v = vars(ctx.game);
  if (v[V.mode] !== "info") return;
  if (!ctx.alive(v[V.info])) return closePanel(ctx);
  for (const t of ctx.tables(C.info_text)) for (const id of t.ids) ctx.setField(id, "label.text", infoText(ctx, p, v[V.info]));
}
function hint(ctx: Ctx): string {
  const v = vars(ctx.game), tool = String(v[V.tool]);
  if (v[V.mode] === "build") return "{@hintBuild}";
  if (v[V.mode]) return "{@hintMenu}";
  if (tool) return "{@hintPlace}";
  return "{@hintIdle}";
}

// ───────────────────────── 타이틀 데모 ─────────────────────────

/** 타이틀 데모: 엔티티는 만든 시스템이 끝나야 읽히므로 몇 틱에 나눠 차린다 (stage 1 → 4) */
function setupDemo(ctx: Ctx, p: P) {
  const v = vars(ctx.game), tile = p.tile, ride = ridesOf(ctx)[0];
  v[V.goal] = 99;
  if (v[V.stage] === 1) {
    ctx.setField(ride, "ride.track", p.demoTrack ?? "");
  } else if (v[V.stage] === 2) {
    v[V.build] = ride;
    buildAction(ctx, p, "finish");
    refreshTrack(ctx, p, ride);
    for (const { shop, x, y } of p.demoShops) {
      const s = shopOf(p, shop);
      if (s) placeShop(ctx, p, s, x, y, true);
    }
    for (let i = 0; i < 26; i++) arrive(ctx, p);
  } else if (v[V.stage] === 3) {
    // 손님을 길 여기저기에 흩어 둔다
    const paths = allPaths(ctx.def);
    for (const t of ctx.tables(C.guest))
      for (const g of t.ids) {
        const w = paths[ctx.rng.int(0, paths.length - 1)];
        setPos(ctx, g, (w.x + 0.5) * tile, (w.y + 0.5) * tile);
        ctx.setField(g, "guest.money", 300);
      }
    const eye = eyeId(ctx);
    if (eye) setPos(ctx, eye, p.demoEye.x * tile, p.demoEye.y * tile);
    say(ctx, "", 0);
  }
  v[V.stage] += 1;
}

// ───────────────────────── 시스템 ─────────────────────────

function setupPlay(ctx: Ctx, p: P) {
  const v = vars(ctx.game), tile = p.tile, { rows } = mapSize(ctx.def);
  v[V.money] = p.startMoney;
  v[V.goal] = 0;
  spawnToolbar(ctx);
  const eye = eyeId(ctx);
  if (eye) setPos(ctx, eye, (p.entranceX + 0.5) * tile, (rows - 8) * tile);
  v[V.cx] = p.entranceX;
  v[V.cy] = rows - 8;
  // 입구 둘레의 처음 시설
  for (const { shop, x, y } of p.startShops) {
    const s = shopOf(p, shop);
    if (s) placeShop(ctx, p, s, x, y, true);
  }
  say(ctx, "{@welcome}", 420);
}
function resetVars(ctx: Ctx, p: P) {
  const v = vars(ctx.game);
  Object.assign(v, { [V.money]: 0, [V.income]: 0, [V.rating]: 50, [V.ratingF]: 50, [V.day]: 1, [V.dayT]: 0, [V.dayLen]: p.dayTicks, [V.goal]: 0, [V.goalText]: "", [V.msg]: "", [V.msgT]: 0, [V.voice]: "", [V.mode]: "", [V.tool]: "", [V.build]: 0, [V.info]: 0, [V.speed]: 1, [V.qseq]: 0, [V.debt]: 0, [V.staff]: 0, [V.visitors]: 0, [V.left]: 0, [V.won]: false, [V.endText]: "", [V.arriveAcc]: 0, [V.cap]: 0, [V.camYaw]: 270, [V.yawTo]: 270, [V.camDist]: 1000, [V.keyHold]: 0, [V.mouse]: false, [V.hint]: "", [V.guests]: 0, [V.days]: p.days, [V.speedText]: "", [V.stage]: 0 });
}

const park = system(
  parkShape,
  "루프 랜드 한 판: 공원을 차리고(첫 틱), 카메라·커서·도구 막대·패널 버튼(ui.pick)을 받아 가게·코스터를 짓고, 열차·손님·청소부·돈·평점·목표를 돌린다. demo 면 타이틀 화면의 저절로 도는 공원",
  (ctx, p) => {
    const v = vars(ctx.game), demo = ctx.game.scene === "title";
    if (!demo && ctx.game.scene !== "play") return;
    if (!ctx.tables(C.ground).some((t) => t.ids.length)) {
      resetVars(ctx, p);
      setupPark(ctx, p);
      if (demo) buildStation(ctx, p, 0, p.coasters[0]), (v[V.stage] = 1);
      else setupPlay(ctx, p);
      return;
    }
    if (demo && v[V.stage] < 4) return setupDemo(ctx, p);
    cameraControl(ctx, p, demo);
    const dt = ctx.dt * (demo ? 1 : v[V.speed]);
    if (!demo) {
      if (ctx.pressed.has("speed")) v[V.speed] = v[V.speed] >= 3 ? 1 : v[V.speed] + 1;
      if (ctx.pressed.has("help")) ctx.push("help");
      if (v[V.mode] !== "menu" && v[V.mode] !== "info") moveCursor(ctx, p);
      for (const ev of ctx.events(p.ui.pick)) onPick(ctx, p, getStr(ctx, ev.a, F.pick.key));
      numberKeys(ctx, p);
      if (ctx.pressed.has("tools")) nextTool(ctx, p);
      if (v[V.mode] === "build" && ctx.pressed.has("undo")) buildAction(ctx, p, "undo");
      if (v[V.mode] === "build" && ctx.pressed.has("done")) buildAction(ctx, p, "finish");
      if (ctx.pressed.has("back")) {
        if (v[V.mode]) closePanel(ctx);
        else v[V.tool] = "";
      }
      const at = ctx.pointer, tapped = ctx.pressed.has("tap") && at;
      if (tapped && !overUi(ctx)) {
        if (!v[V.mode]) worldClick(ctx, p);
      } else if (tapped && !v[V.mode]) {
        const k = toolAt(ctx, at);
        if (k) useTool(ctx, p, k);
      }
      if (ctx.pressed.has("use") && !v[V.mode]) worldClick(ctx, p);
      showCursor(ctx, p);
      refreshInfo(ctx, p);
    }
    runRides(ctx, p, dt);
    runGuests(ctx, p, dt);
    runStaff(ctx, p, dt);
    placeHeld(ctx, p);
    if (!demo) runEconomy(ctx, p, dt);
    if (v[V.msgT] > 0 && (v[V.msgT] -= 1) <= 0) v[V.msg] = "";
    v[V.guests] = guestCount(ctx);
    v[V.hint] = hint(ctx);
    v[V.speedText] = v[V.speed] > 1 ? `▶ ${v[V.speed]}배` : "";
  },
  { pointer: true },
);

export const systems: SystemRegistry = { park };
