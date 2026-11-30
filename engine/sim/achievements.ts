// 업적: game.json achievements 의 달성 여부를 저장되는 변수(save.vars)에서 읽고, 이번 틱에 달성된 것을 찾고, 목록(HUD)과 달성 알림의 그리기 명령을 만든다.
// - 달성 기록은 따로 없다: 업적마다 가리키는 변수가 참이 되거나(참거짓) goal 이상이 되면(숫자) 달성이다. 변수가 save.vars 라 판이 바뀌어도 남고 리플레이에도 기록된다.
// - step 이 틱 앞뒤 vars 를 견주어 "achieved" 이벤트(a = 업적 번호)를 낸다. 알림은 브라우저 연출(fx)이 그 이벤트를 보고 띄운다 (State 에 들어가지 않는다).
import { renderText } from "./locale.ts";
import { pictureCmds, type Look } from "./picture.ts";
import type { DrawCmd, MeasureText } from "./draw.ts";
import type { AchievementDef, GameDef, HudItem, State, Vars } from "./types.ts";

/** 엔진이 내는 이벤트 중 게임이 직접 낼 수 없는 것 (ctx.emit 이 막는다: 진행 저장의 save·load·loaded 는 저장소를 움직이고, achieved 는 달성 알림을 띄운다) */
export const ENGINE_EVENTS: readonly string[] = ["save", "load", "loaded", "achieved"];
/** 게임이 그 이벤트를 내려 할 때의 까닭 */
export const engineEventWhy = (type: string) => (type === "achieved" ? "업적 달성이 쓰는 이벤트라 낼 수 없음 (업적 변수를 바꾸면 엔진이 낸다)" : "진행 저장이 쓰는 이벤트라 낼 수 없음");

/** 업적이 달성됐나: 참거짓 변수는 true, 숫자 변수는 goal 이상 */
export function achieved(a: AchievementDef, vars: Vars): boolean {
  const v = vars[a.var];
  return typeof v === "number" ? v >= (a.goal ?? 1) : v === true;
}

/** 틱 앞(before)에는 아니었고 뒤(after)에는 달성된 업적 번호들 (적은 순서) */
export function newlyAchieved(def: GameDef, before: Vars, after: Vars): number[] {
  const out: number[] = [];
  (def.achievements ?? []).forEach((a, i) => {
    if (after[a.var] !== before[a.var] && achieved(a, after) && !achieved(a, before)) out.push(i);
  });
  return out;
}

const LOCKED_ALPHA = 0.4;
const GOLD = "#f5c542";

/** 업적 하나의 줄: 아이콘 + 제목 + 설명 (+ 숫자 업적의 진행). (x, y) 는 왼쪽 위, 높이는 size × 2.6 */
function row(out: DrawCmd[], def: GameDef, s: Pick<State, "vars" | "players">, a: AchievementDef, x: number, y: number, w: number, size: number, measure: MeasureText, done: boolean, solid = false) {
  const h = Math.round(size * 2.6), icon = Math.round(size * 2);
  const alpha = done ? 1 : LOCKED_ALPHA;
  const secret = !done && a.hidden === true;
  out.push(solid ? { k: "rect", x, y, w, h, color: "#15171f" } : { k: "rect", x, y, w, h, color: "#000", alpha: 0.45 }); // 알림은 비치지 않는 바탕
  out.push({ k: "rect", x, y, w: 3, h, color: done ? GOLD : "#888" });
  const sp = a.icon && !secret ? def.sprites?.[a.icon] : undefined;
  const ix = x + 3 + Math.round((h - icon) / 2), iy = y + Math.round((h - icon) / 2);
  if (sp) pictureCmds(out, sp, ix, iy, icon, icon, false, done ? undefined : { alpha, angle: 0, px: 0, py: 0 });
  else out.push({ k: "circle", x: ix + icon / 2, y: iy + icon / 2, r: icon / 2 - 2, color: done ? GOLD : "#888", ring: 2, alpha });
  const tx = ix + icon + 8;
  out.push({ k: "text", text: secret ? "???" : renderText(def, s, a.title), x: tx, y: y + Math.round(size * 1.15), size, color: done ? GOLD : "#fff", align: "left", shadow: true, alpha });
  if (!secret) out.push({ k: "text", text: renderText(def, s, a.text), x: tx, y: y + Math.round(size * 2.2), size: Math.round(size * 0.8), color: "#ddd", align: "left", shadow: true, alpha });
  const v = s.vars[a.var];
  if (typeof v === "number" && !done) {
    const p = `${Math.max(0, Math.floor(v))}/${a.goal ?? 1}`, ps = Math.round(size * 0.8);
    out.push({ k: "text", text: p, x: x + w - 8 - measure(p, ps), y: y + Math.round(size * 1.15), size: ps, color: "#ddd", align: "left", shadow: true });
  }
}

/** HUD 의 업적 목록: (x, y) 왼쪽 위부터 columns 칸(기본 1)에 적은 순서대로, 칸 너비 w. 달성 못 한 것은 흐리게, hidden 이면 "???" */
export function achievementListCmds(out: DrawCmd[], def: GameDef, s: Pick<State, "vars" | "players">, h: HudItem, measure: MeasureText) {
  const list = h.achievements;
  if (!list) return;
  const size = h.size ?? 14, cols = list.columns ?? 1, gap = 6, rh = Math.round(size * 2.6);
  (def.achievements ?? []).forEach((a, i) => {
    const c = i % cols, r = Math.floor(i / cols);
    row(out, def, s, a, h.x + c * (list.w + gap), h.y + r * (rh + gap), list.w, size, measure, achieved(a, s.vars));
  });
}

/** 달성 알림이 머무는 시간 (초): 내려오기·머물기·올라가기 */
export const TOAST_SECONDS = { in: 0.3, stay: 2.6, out: 0.3 } as const;

/** 달성 알림 (화면 좌표, 화면 위 가운데). age: 뜬 뒤 지난 초. 다 사라졌으면 빈 목록 */
export function achievementToastCmds(def: GameDef, s: Pick<State, "vars" | "players">, index: number, age: number, width: number): DrawCmd[] {
  const a = def.achievements?.[index];
  const { in: tin, stay, out: tout } = TOAST_SECONDS;
  if (!a || age < 0 || age >= tin + stay + tout) return [];
  const size = 14, w = Math.min(320, width - 16), h = Math.round(size * 2.6);
  const k = age < tin ? age / tin : age < tin + stay ? 1 : 1 - (age - tin - stay) / tout; // 내려온 정도 0..1
  const ease = 1 - (1 - k) * (1 - k);
  const x = Math.round((width - w) / 2), y = Math.round(-h + ease * (h + 10));
  const out: DrawCmd[] = [{ k: "rect", x: x - 2, y: y - 2, w: w + 4, h: h + 4, color: GOLD }];
  row(out, def, s, a, x, y, w, size, () => 0, true, true); // 달성한 줄은 진행 글이 없어 글자 너비를 재지 않는다
  return out;
}
