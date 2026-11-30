// 플레이테스트 봇. idle 은 하한(가만히 있으면 못 나간다), solver 는 퍼즐을 아는 플레이어 흉내 (물건 앞으로 걸어가 겨눠 조사한다: 검 → 쇠창살 → 열쇠 → 궤짝 → 횃불 → 솥 → 병 셋 → 차가운 불 → 깃발 → 색초 → 문).
import { core, fieldCol, numCol, type SystemTable } from "../../engine/sim/ecs.ts";
import type { Policy } from "../../engine/sim/headless.ts";
import { angleOf, clamp, len, wrapAngle } from "../../engine/sim/math.ts";
import type { GameDef, State } from "../../engine/sim/types.ts";
import { C, V, vars } from "./components.gen.ts";

/** 타이틀에서 새로 시작만 누르고 가만히 있는다 */
export const idle: Policy = (s) => (s.scene === "title" && s.tick % 2 ? ["confirm"] : []);

interface Spot {
  x: number;
  y: number;
}

/** 봇의 판단 기준 (게임 규칙이 아니라 사람 흉내): 물건마다 서서 조사하는 자리 */
const STAND: Record<string, Spot> = {
  note: { x: 122, y: 300 },
  blade: { x: 400, y: 400 },
  grate: { x: 400, y: 345 },
  key: { x: 414, y: 330 },
  chest: { x: 112, y: 404 },
  chestOpen: { x: 112, y: 404 },
  torch: { x: 124, y: 400 },
  candle: { x: 114, y: 204 },
  cauldron: { x: 300, y: 336 },
  bBed: { x: 500, y: 384 },
  bCoins: { x: 204, y: 366 },
  bMoon: { x: 552, y: 92 },
  bKeg: { x: 500, y: 112 },
  bFeast: { x: 114, y: 30 },
  bShield: { x: 560, y: 256 },
  sealYellow: { x: 151, y: 96 },
  sealBlue: { x: 171, y: 96 },
  sealRed: { x: 309, y: 96 },
  sealGreen: { x: 329, y: 96 },
  bannerRed: { x: 400, y: 84 },
  bannerGreen: { x: 520, y: 150 },
  bannerBlue: { x: 240, y: 380 },
  bannerYellow: { x: 560, y: 320 },
  door: { x: 240, y: 70 },
  sconce1: { x: 480, y: 80 },
};
/** 문 밖 (문이 열리면 여기로 걸어 나간다) */
const OUT: Spot = { x: 240, y: -150 };
/** 이만큼 가까우면 다 왔다, 한 틱에 마우스를 이 px 까지 민다, 몸 반지름(+여유), 길 찾는 칸 크기 */
const NEAR = 8;
const MOUSE_MAX = 120;
const BODY = 15;
const CELL = 8;
/** 겨누는 자리: 상자 가운데에서 면까지의 이만큼 */
const FACE = 0.7;

/** 화면에서 field(글 label.text·할 일 button.emit) 가 value 인 버튼을 누르는 입력 (사람이 보고 누르듯 버튼 엔티티 자리로, 없으면 빈 입력) */
export function tap(s: State, field: string, value: string): string[] {
  for (const t of s.ecs.tables as unknown as SystemTable[]) {
    const col = fieldCol(t, field);
    if (!col || !t.components.includes(C.button)) continue;
    const c = core(t);
    for (let r = 0; r < t.ids.length; r++) if (col[r] === value) return [`@${Math.round(c.x[r])},${Math.round(c.y[r])}`, "click"];
  }
  return [];
}
/** 씬 scene 의 시스템 use 에 적은 값 (game.json) */
export function paramsOf(def: GameDef, scene: string, use: string): Record<string, unknown> {
  const x = def.scenes?.[scene]?.systems?.find((y) => typeof y === "object" && y.use === use);
  return (typeof x === "object" ? x.with : undefined) ?? {};
}

const tables = (s: State, tag: string) => s.ecs.tables.filter((t) => t.components.includes(tag)) as unknown as SystemTable[];
const dist = (a: Spot, b: Spot) => len(a.x - b.x, a.y - b.y);

interface Box extends Spot {
  z: number;
  w: number;
  h: number;
}
/** 보이는 spot (id → 가운데 x·y·높이, 바닥 크기) */
export function spots(s: State): Map<string, Box> {
  const out = new Map<string, Box>();
  for (const t of tables(s, C.spot)) {
    const c = core(t), id = fieldCol(t, "spot.id"), alpha = numCol(t, "look.alpha"), z = numCol(t, "height.z"), tall = numCol(t, "height.tall");
    for (let r = 0; r < t.ids.length; r++) if ((alpha?.[r] ?? 1) > 0) out.set(String(id?.[r]), { x: c.x[r], y: c.y[r], z: (z?.[r] ?? 0) + (tall?.[r] ?? 0) / 2, w: c.w[r], h: c.h[r] });
  }
  return out;
}

/** 걸을 수 있는 칸 (막는 상자를 몸 반지름만큼 부풀려 뺀다). 방과 문 밖 계단참을 덮는 격자 */
const X0 = -40, Y0 = -230, COLS = 92, ROWS = 96;
function freeCells(s: State): Uint8Array {
  const free = new Uint8Array(COLS * ROWS).fill(1);
  for (const t of tables(s, C.block)) {
    const c = core(t);
    for (let r = 0; r < t.ids.length; r++) {
      const i0 = Math.ceil((c.x[r] - c.w[r] / 2 - BODY - X0) / CELL), i1 = Math.floor((c.x[r] + c.w[r] / 2 + BODY - X0) / CELL);
      const j0 = Math.ceil((c.y[r] - c.h[r] / 2 - BODY - Y0) / CELL), j1 = Math.floor((c.y[r] + c.h[r] / 2 + BODY - Y0) / CELL);
      for (let j = Math.max(0, j0); j <= Math.min(ROWS - 1, j1); j++) for (let i = Math.max(0, i0); i <= Math.min(COLS - 1, i1); i++) free[j * COLS + i] = 0;
    }
  }
  return free;
}
const cellOf = (p: Spot) => clamp(Math.round((p.y - Y0) / CELL), 0, ROWS - 1) * COLS + clamp(Math.round((p.x - X0) / CELL), 0, COLS - 1);
const centerOf = (k: number): Spot => ({ x: X0 + (k % COLS) * CELL, y: Y0 + Math.floor(k / COLS) * CELL });
/** to 칸까지의 걸음 수 (못 가는 칸은 -1). 막는 상자 수가 같으면 다시 쓴다 (문이 열리면 새로 센다) */
const fields = new Map<string, Int32Array>();
function stepsTo(s: State, to: Spot): Int32Array {
  const blocks = tables(s, C.block).reduce((n, t) => n + t.ids.length, 0), key = `${Math.round(to.x)},${Math.round(to.y)},${blocks}`;
  const hit = fields.get(key);
  if (hit) return hit;
  const free = freeCells(s), steps = new Int32Array(COLS * ROWS).fill(-1), queue = [cellOf(to)];
  steps[queue[0]] = 0;
  for (let q = 0; q < queue.length; q++) {
    const k = queue[q], i = k % COLS, j = Math.floor(k / COLS);
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const ni = i + di, nj = j + dj, nk = nj * COLS + ni;
      if (ni < 0 || nj < 0 || ni >= COLS || nj >= ROWS || !free[nk] || steps[nk] >= 0) continue;
      steps[nk] = steps[k] + 1;
      queue.push(nk);
    }
  }
  if (fields.size > 200) fields.clear();
  fields.set(key, steps);
  return steps;
}
/** me 에서 to 로 가는 길의 다음 점 (몇 칸 앞: 가까우면 to 그대로) */
function nextPoint(s: State, me: Spot, to: Spot): Spot {
  const steps = stepsTo(s, to);
  let k = cellOf(me);
  if (steps[k] < 0) return to; // 막힌 칸에 서 있으면 곧장
  for (let n = 0; n < 3 && steps[k] > 0; n++) {
    const i = k % COLS, j = Math.floor(k / COLS);
    let best = k;
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const ni = i + di, nj = j + dj, nk = nj * COLS + ni;
      if (ni < 0 || nj < 0 || ni >= COLS || nj >= ROWS || steps[nk] < 0 || steps[nk] >= steps[best]) continue;
      if (di && dj && (steps[j * COLS + ni] < 0 || steps[nj * COLS + i] < 0)) continue; // 모서리를 비껴 지나지 않는다
      best = nk;
    }
    k = best;
  }
  return steps[k] === 0 ? to : centerOf(k);
}

const cap = (word: string) => `${word[0].toUpperCase()}${word.slice(1)}`;

/** 다음에 조사할 물건 (퍼즐 순서). 문이 열렸으면 "out" */
function goal(s: State): string {
  const v = vars(s), done = String(v[V.done]).split(","), torch = String(v[V.torch]), hand = String(v[V.hand]);
  for (const id of ["note", "blade", "grate", "key", "chest"]) if (!done.includes(id)) return id;
  if (!done.includes("recipe")) return "chestOpen";
  if (!done.includes("torch")) return "torch";
  if (!done.includes("lit")) return "candle";
  if (!done.includes("fire")) return "cauldron";
  if (!v[V.brewed]) {
    const want = String(v[V.recipe]).split(",")[String(v[V.brew]).split(",").filter(Boolean).length];
    return hand === want ? "cauldron" : want;
  }
  if (torch !== "cold") return "cauldron";
  if (v[V.doorOpen]) return "out";
  // 깃발 하나를 살펴본 뒤 (점이 뜨는 것을 본다) 색초를 차례대로
  if (!String(v[V.msg]).includes("점") && !String(v[V.sealLit])) return "bannerRed";
  const order = String(v[V.sealOrder]).split(","), lit = String(v[V.sealLit]).split(",").filter(Boolean);
  return `seal${cap(order[lit.length])}`;
}

/** 숙련 봇: 퍼즐 순서대로 물건을 조사하고 (visit), 쪽지가 펼쳐지면 닫는다 */
export const solver: Policy = (s, def) => {
  const odd = s.tick % 2 === 1;
  if (s.scene === "title") return odd ? ["confirm"] : [];
  if (s.scene === "read" || s.scene === "bag") return odd ? ["bag"] : [];
  if (s.scene !== "play") return [];
  return visit(goal(s))(s, def);
};

/** 플레이 화면에서 want(spot.id, 문이 열렸으면 "out")의 조사 자리로 걸어가 겨누고 use 를 누른다. 쪽지가 펼쳐지면 닫는다 */
export const visit = (want: string): Policy => (s, def) => {
  const v = vars(s), odd = s.tick % 2 === 1;
  if (s.scene === "title") return odd ? ["confirm"] : [];
  if (s.scene === "read") return odd ? ["bag"] : [];
  const pt = tables(s, C.player)[0];
  if (s.scene !== "play" || !pt?.ids.length) return [];
  const me = { x: core(pt).x[0], y: core(pt).y[0] };
  const out: string[] = [];
  const sens = Number(paramsOf(def, "play", "lookAround").sens), eye = Number(paramsOf(def, "play", "gaze").eye);
  const turn = (yaw: number, pitch: number) => {
    const dy = wrapAngle(yaw - (v[V.yaw] as number));
    const px = clamp(Math.trunc(dy / sens), -MOUSE_MAX, MOUSE_MAX), py = clamp(Math.trunc((pitch - (v[V.pitch] as number)) / sens), -MOUSE_MAX, MOUSE_MAX);
    if (px || py) out.push(`^${px},${py}`);
    return Math.abs(dy);
  };
  const stand = want === "out" ? OUT : STAND[want];
  if (!stand) return out;
  if (dist(me, stand) > NEAR) {
    const next = nextPoint(s, me, stand);
    if (turn(angleOf(next.x - me.x, next.y - me.y), 0) < 25) out.push("up");
    return out;
  }
  const t = spots(s).get(want);
  if (!t) return out;
  // 사람이 보는 쪽 면을 겨눈다 (가운데는 가구 속일 수 있다): 상자 안쪽 FACE 만큼 들어간 자리 가운데 나와 가장 가까운 곳
  const at = { x: clamp(me.x, t.x - (t.w / 2) * FACE, t.x + (t.w / 2) * FACE), y: clamp(me.y, t.y - (t.h / 2) * FACE, t.y + (t.h / 2) * FACE) };
  const flat = dist(me, at), off = turn(angleOf(at.x - me.x, at.y - me.y), angleOf(flat, eye - t.z));
  if (off < 3 && v[V.aim] === want && odd) out.push("use");
  return out;
};

export const bots = { idle, solver };
