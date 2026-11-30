// 플레이테스트 봇. idle 은 하한(가만히 있으면 못 나간다), solver 는 퍼즐을 아는 플레이어 흉내 (물건 앞으로 걸어가 겨눠 조사하고, 가방에서 쪽지를 맞춰 뒤집어 본 숫자를 키패드에 넣고 나간다).
import { core, fieldCol, numCol, type SystemTable } from "../../engine/sim/ecs.ts";
import type { Policy } from "../../engine/sim/headless.ts";
import { angleOf } from "../../engine/sim/math.ts";
import type { GameDef, State } from "../../engine/sim/types.ts";
import { C, V, vars } from "./components.gen.ts";

/** 타이틀에서 새로 시작만 누르고 가만히 있는다 */
export const idle: Policy = (s) => (s.scene === "title" && s.tick % 2 ? ["confirm"] : []);

interface Spot {
  x: number;
  y: number;
}

/** 봇의 판단 기준 (게임 규칙이 아니라 사람 흉내): 물건마다 서서 조사하는 자리, 막히면 돌아가는 방 가운데, 이만큼 가까우면 다 왔다, 한 틱에 마우스를 이 px 까지 민다, 몸 반지름 */
const STAND: Record<string, Spot> = {
  pillow: { x: 320, y: 312 },
  key: { x: 320, y: 312 },
  drawer: { x: 116, y: 196 },
  noteA: { x: 116, y: 196 },
  driver: { x: 116, y: 196 },
  frame: { x: 140, y: 70 },
  noteB: { x: 140, y: 70 },
  keypad: { x: 290, y: 70 },
};
const HUB: Spot = { x: 300, y: 200 };
/** 문 앞 (여기서 곧장 북쪽으로 나간다) */
const DOOR: Spot = { x: 240, y: 40 };
const NEAR = 10;
const MOUSE_MAX = 120;
const BODY = 16;
/** 겨누는 자리: 상자 가운데에서 면까지의 이만큼 */
const FACE = 0.85;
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
const dist = (a: Spot, b: Spot) => Math.sqrt((a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y));

interface Box extends Spot {
  z: number;
  w: number;
  h: number;
}
/** 보이는 spot (id → 가운데 x·y·높이, 바닥 크기) */
function spots(s: State): Map<string, Box> {
  const out = new Map<string, Box>();
  for (const t of tables(s, C.spot)) {
    const c = core(t), id = fieldCol(t, "spot.id"), alpha = numCol(t, "look.alpha"), z = numCol(t, "height.z"), tall = numCol(t, "height.tall");
    for (let r = 0; r < t.ids.length; r++) if ((alpha?.[r] ?? 1) > 0) out.set(String(id?.[r]), { x: c.x[r], y: c.y[r], z: (z?.[r] ?? 0) + (tall?.[r] ?? 0) / 2, w: c.w[r], h: c.h[r] });
  }
  return out;
}

/** 바닥 위 선분 a→b 가 막는 상자(몸 반지름만큼 부풀림)를 지나는가 */
function hitsBlock(blocks: SystemTable[], a: Spot, b: Spot): boolean {
  const dx = b.x - a.x, dy = b.y - a.y;
  for (const t of blocks) {
    const c = core(t);
    for (let r = 0; r < t.ids.length; r++) {
      const x0 = c.x[r] - c.w[r] / 2 - BODY, x1 = c.x[r] + c.w[r] / 2 + BODY, y0 = c.y[r] - c.h[r] / 2 - BODY, y1 = c.y[r] + c.h[r] / 2 + BODY;
      let lo = 0, hi = 1;
      for (const [o, d, mn, mx] of [[a.x, dx, x0, x1], [a.y, dy, y0, y1]]) {
        if (d === 0) {
          if (o <= mn || o >= mx) lo = 2;
          continue;
        }
        const t0 = (mn - o) / d, t1 = (mx - o) / d;
        lo = Math.max(lo, Math.min(t0, t1));
        hi = Math.min(hi, Math.max(t0, t1));
      }
      if (lo < hi) return true;
    }
  }
  return false;
}

/** 쪽지 뒷면에서 읽어 둔 암호 (사람이 외워 두는 흉내, 타이틀과 뒷면을 보기 전 판에서 비운다) */
let known = "";

/** 화면에 보이는 숫자 그림을 왼쪽부터 읽는다 (뒷면이 카메라 쪽일 때만: spin 이 뒤쪽) */
function readDigits(s: State, def: GameDef): string {
  const v = vars(s), spin = v[V.spin] as number, p = paramsOf(def, "inspect", "inspect");
  if (spin < Number(p.backFrom) || spin > Number(p.backTo)) return "";
  const marks: { y: number; n: string }[] = [];
  for (const t of tables(s, C.digit)) {
    const c = core(t), alpha = numCol(t, "look.alpha");
    for (let r = 0; r < t.ids.length; r++) if ((alpha?.[r] ?? 1) > 0) marks.push({ y: c.y[r], n: String(c.sprite[r]).replace("digit_", "") });
  }
  return marks.sort((a, b) => b.y - a.y).map((m) => m.n).join("");
}

/** 다음에 조사할 물건 (퍼즐 순서). 쪽지 두 장이 다 있으면 "bag", 암호를 알면 "keypad", 문이 열렸으면 "out" */
function goal(s: State, seen: Map<string, unknown>): string {
  const v = vars(s), inv = String(v[V.inv]).split(",");
  for (const id of ["pillow", "key", "drawer", "noteA", "driver", "frame", "noteB"]) if (seen.has(id)) return id;
  if (v[V.doorOpen]) return "out";
  if (inv.includes("noteA") && inv.includes("noteB")) return "bag";
  return "keypad";
}

/** 숙련 봇: 퍼즐 순서대로 물건을 조사하고 (visit), 가방에서 쪽지를 맞춰 뒤집어 본 숫자를 키패드에 넣는다 */
export const solver: Policy = (s, def) => {
  const v = vars(s), odd = s.tick % 2 === 1;
  if (s.scene === "title") {
    known = "";
    return odd ? ["confirm"] : [];
  }
  if (s.scene === "keypad") {
    const typed = String(v[V.typed]);
    const next = typed.length < known.length ? known[typed.length] : String(paramsOf(def, "keypad", "keypad").enter);
    return odd ? tap(s, "label.text", next) : [];
  }
  if (s.scene === "bag") {
    const inv = String(v[V.inv]).split(",").filter(Boolean);
    if (known) return odd ? ["bag"] : [];
    if (inv.includes("noteA")) {
      const want = v[V.pick] === "noteA" ? "noteB" : "noteA";
      return odd ? tap(s, "label.text", `{slot${inv.indexOf(want) + 1}}`) : [];
    }
    if (v[V.pick] !== "note") return odd ? tap(s, "label.text", `{slot${inv.indexOf("note") + 1}}`) : [];
    return odd ? tap(s, "button.emit", String(paramsOf(def, "bag", "inventory").lookEvent)) : [];
  }
  if (s.scene === "inspect") {
    known = readDigits(s, def);
    return known ? (odd ? ["bag"] : []) : ["right"];
  }
  if (s.scene !== "play") return [];
  if (!String(v[V.done]).split(",").includes("seen")) known = "";
  const want = goal(s, spots(s));
  // 가방은 쪽지를 다 모은 뒤 한 번 연다 (맞춘 뒤에는 암호를 안다)
  if (want === "bag" || (want === "keypad" && !known)) return odd ? ["bag"] : [];
  return visit(want)(s, def);
};

/** 플레이 화면에서 want(spot.id, 문이 열렸으면 "out")의 조사 자리로 걸어가 겨누고 use 를 누른다 (길은 막히면 방 가운데를 거친다) */
export const visit = (want: string): Policy => (s, def) => {
  const v = vars(s), odd = s.tick % 2 === 1;
  if (s.scene === "title") return odd ? ["confirm"] : [];
  const pt = tables(s, C.player)[0];
  if (s.scene !== "play" || !pt?.ids.length) return [];
  const me = { x: core(pt).x[0], y: core(pt).y[0] };
  const seen = spots(s);
  const out: string[] = [];
  const sens = Number(def.scenes?.play?.systems?.find((x) => x.use === "lookAround")?.with?.sens);
  const eye = Number(def.scenes?.play?.systems?.find((x) => x.use === "gaze")?.with?.eye);
  const turn = (yaw: number, pitch: number) => {
    let dy = yaw - (v[V.yaw] as number);
    dy = ((dy % 360) + 540) % 360 - 180;
    const px = Math.max(-MOUSE_MAX, Math.min(MOUSE_MAX, Math.trunc(dy / sens))), py = Math.max(-MOUSE_MAX, Math.min(MOUSE_MAX, Math.trunc((pitch - (v[V.pitch] as number)) / sens)));
    if (px || py) out.push(`^${px},${py}`);
    return Math.abs(dy);
  };
  const stand = want === "out" ? (me.y > 30 && Math.abs(me.x - DOOR.x) > NEAR ? DOOR : { x: DOOR.x, y: -100 }) : STAND[want] ?? HUB;
  if (dist(me, stand) > NEAR) {
    const next = hitsBlock(tables(s, C.block), me, stand) ? HUB : stand;
    if (turn(angleOf(next.x - me.x, next.y - me.y), 0) < 20) out.push("up");
    return out;
  }
  const t = seen.get(want);
  if (!t) return out;
  // 사람이 보는 쪽 면을 겨눈다 (가운데는 책상 같은 가구 속일 수 있다): 상자 안쪽 FACE 만큼 들어간 자리 가운데 나와 가장 가까운 곳
  const clamp = (a: number, c: number, half: number) => Math.max(c - half * FACE, Math.min(c + half * FACE, a));
  const at = { x: clamp(me.x, t.x, t.w / 2), y: clamp(me.y, t.y, t.h / 2) };
  const flat = dist(me, at), off = turn(angleOf(at.x - me.x, at.y - me.y), angleOf(flat, eye - t.z));
  if (off < 3 && v[V.aim] === want && odd) out.push("use");
  return out;
};

export const bots = { idle, solver };
