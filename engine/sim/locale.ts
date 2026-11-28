// 다국어 글: game.json locale 의 문자열 테이블에서 지금 언어의 글을 고르고, 글 속 {변수} 를 vars 값으로 채운다 (HUD·UI 가 쓴다).
import type { GameDef, Scalar, State } from "./types.ts";

/** 글 속의 문자열 키 `{@키}` */
export const STRING_REF = /\{@(\w+)\}/g;
/** 글 속의 변수 `{변수}` */
export const VAR_REF = /\{(\w+)\}/g;

/** 지금 언어가 langs 의 몇 번째인지: vars[locale.var] 의 언어 코드 (langs 에 없으면 첫 언어) */
export function langIndex(def: GameDef, vars: State["vars"]): number {
  const v = def.locale ? vars[def.locale.var] : undefined;
  const i = def.locale && typeof v === "string" ? def.locale.langs.indexOf(v) : -1;
  return i >= 0 ? i : 0;
}

/** 글에 넣을 변수 값: 숫자는 소수점 버림, 문자열·참거짓은 그대로 */
const varText = (v: Scalar | undefined) => (typeof v === "number" ? String(Math.floor(v)) : String(v ?? 0));

/** 화면에 보일 글: `{@키}` 를 지금 언어의 문자열로 바꾼 뒤 `{변수}` 를 vars 값(숫자는 소수점 버림)으로 채운다. 문자열 안의 `{변수}` 도 채운다 */
export function renderText(def: GameDef, vars: State["vars"], text: string): string {
  const lang = langIndex(def, vars);
  return text.replace(STRING_REF, (_, k: string) => def.locale?.strings[k]?.[lang] ?? "").replace(VAR_REF, (_, k: string) => varText(vars[k]));
}
