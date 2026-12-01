// 다국어 글: game.json locale 의 문자열 테이블에서 지금 언어·지금 입력 장치의 글을 고르고, 글 속 {변수}·{p1.변수} 를 전역 값·플레이어별 값으로 채운다 (HUD·UI 가 쓴다).
import type { DeviceText, GameDef, InputDevice, LocaleText, Scalar, State } from "./types.ts";

/** 글 속의 문자열 키 `{@키}` */
export const STRING_REF = /\{@(\w+)\}/g;
/** 글 속의 변수 `{변수}`, 플레이어별 값은 `{p1.변수}` (플레이어별 값 이름만 쓰면 보는 플레이어의 값) */
export const VAR_REF = /\{((?:p\d+\.)?\w+)\}/g;

/** 지금 언어가 langs 의 몇 번째인지: vars[locale.var] 의 언어 코드 (langs 에 없으면 첫 언어) */
export function langIndex(def: GameDef, vars: State["vars"]): number {
  const loc = def.locale, v = loc?.var ? vars[loc.var] : undefined;
  const i = loc?.langs && typeof v === "string" ? loc.langs.indexOf(v) : -1;
  return i >= 0 ? i : 0;
}

/** 글에 넣을 변수 값: 숫자는 소수점 버림, 문자열·참거짓은 그대로 */
const varText = (v: Scalar | undefined) => (typeof v === "number" ? String(Math.floor(v)) : String(v ?? 0));

/** 화면이 읽는 이름 "p2.score" (2번 플레이어의 값) 를 나눈다. 전역 값 이름이면 undefined */
export function playerRef(name: string): { player: number; name: string } | undefined {
  const m = /^p(\d+)\.(\w+)$/.exec(name);
  return m ? { player: Number(m[1]), name: m[2] } : undefined;
}

/** 화면(HUD·글자)이 읽는 값: 이름이 "p2.score" 꼴이면 그 플레이어의 값, 전역 값 이름이면 그 값, 플레이어별 값 이름만이면 보는 플레이어의 값 (s 가 seenBy 로 얹은 값, 아니면 1번. 없으면 undefined) */
export function shownVar(s: Pick<State, "vars" | "players">, name: string): Scalar | undefined {
  const p = playerRef(name);
  const vars = p ? s.players[p.player - 1]?.vars : Object.hasOwn(s.vars, name) ? s.vars : s.players[0]?.vars;
  const key = p ? p.name : name;
  return vars && Object.hasOwn(vars, key) ? vars[key] : undefined;
}

/** 입력 장치 (장치별 글의 키) */
export const DEVICES: readonly InputDevice[] = ["keys", "touch", "pad"];

/** 입력 장치마다 나눈 글({ keys, touch, pad })인지 */
export const isDeviceText = (t: LocaleText | DeviceText | undefined): t is DeviceText => typeof t === "object" && t !== null && !Array.isArray(t);

/** 문자열 키 하나의 글: 지금 장치의 글에서 지금 언어의 것 (없는 키면 "") */
export function localeString(def: GameDef, key: string, lang: number, device: InputDevice = "keys"): string {
  const table = def.locale?.strings, entry = table && Object.hasOwn(table, key) ? table[key] : undefined;
  const t = isDeviceText(entry) ? (entry[device] ?? entry.keys) : entry;
  return (Array.isArray(t) ? t[lang] : typeof t === "string" ? t : undefined) ?? "";
}

/**
 * 화면에 보일 글: `{@키}` 를 지금 언어·입력 장치(device, 기본 keys)의 문자열로 바꾼 뒤 `{변수}`·`{p1.변수}` 를 값(숫자는 소수점 버림)으로 채운다. 문자열 안의 `{변수}` 도 채운다.
 * 변수 값이 `{@키}` 를 담은 문자열이면 (게임 TS 가 고른 안내 글) 그 문자열도 한 번 더 바꾼다
 */
export function renderText(def: GameDef, s: Pick<State, "vars" | "players">, text: string, device: InputDevice = "keys"): string {
  const lang = langIndex(def, s.vars);
  const fill = (t: string, deep: boolean): string =>
    t.replace(STRING_REF, (_, k: string) => localeString(def, k, lang, device)).replace(VAR_REF, (_, k: string) => {
      const v = varText(shownVar(s, k));
      return deep && v.includes("{@") ? fill(v, false) : v;
    });
  return fill(text, true);
}
