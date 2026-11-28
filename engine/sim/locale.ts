// 다국어 글: game.json locale 의 문자열 테이블에서 지금 언어의 글을 고르고, 글 속 {변수} 를 vars 값으로 채운다 (HUD·UI 가 쓴다).
import type { GameDef, State } from "./types.ts";

/** 글 속의 문자열 키 `{@키}` */
export const STRING_REF = /\{@(\w+)\}/g;
/** 글 속의 변수 `{변수}` */
export const VAR_REF = /\{(\w+)\}/g;

/** 지금 언어의 번호: vars[locale.var] (범위를 벗어나면 첫 언어) */
export function langIndex(def: GameDef, vars: State["vars"]): number {
  const i = def.locale ? Math.floor(vars[def.locale.var] ?? 0) : 0;
  return def.locale && i >= 0 && i < def.locale.langs.length ? i : 0;
}

/** 화면에 보일 글: `{@키}` 를 지금 언어의 문자열로 바꾼 뒤 `{변수}` 를 vars 값(소수점 버림)으로 채운다. 문자열 안의 `{변수}` 도 채운다 */
export function renderText(def: GameDef, vars: State["vars"], text: string): string {
  const lang = langIndex(def, vars);
  return text.replace(STRING_REF, (_, k: string) => def.locale?.strings[k]?.[lang] ?? "").replace(VAR_REF, (_, k: string) => String(Math.floor(vars[k] ?? 0)));
}
