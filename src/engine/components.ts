// 컴포넌트: 엔티티에 붙는 타입 있는 데이터. game.json components 에 { 필드: 기본값 } 으로 선언하고,
// 기본값의 타입(number|string|boolean)이 필드 타입이다. 필드 없는 {} 는 태그. 검증기가 이름·필드·타입을 실행 전에 확인한다.
import type { Component, GameDef } from "./types.ts";

/** 엔진이 쓰는 컴포넌트 (선언 없이 쓸 수 있음, 게임이 같은 이름을 선언할 수 없음) */
export const BUILTIN_COMPONENTS: Record<string, { fields: Component; doc: string }> = {
  blink: { fields: { ticks: 0 }, doc: "ticks > 0 동안 렌더러가 깜빡여 그림 (무적 시간). countdown 으로 줄인다" },
  jumper: { fields: { coyote: 0, jumpBuf: 0, held: false }, doc: "platformerControl 내부 상태 (자동으로 붙음)" },
  parent: { fields: { id: 0, ox: 0, oy: 0, flip: true }, doc: "부모 엔티티 번호, 오프셋, flip(부모 facing 이 -1 이면 ox 반전·facing 따라감). 프리팹 children 이 붙이고 followParent 가 부모를 따라가게 한다" },
};

/** 컴포넌트 이름 → 필드 기본값 (빌트인 + 게임 선언). 없는 이름이면 undefined */
export function componentFields(def: GameDef, name: string): Component | undefined {
  return Object.hasOwn(BUILTIN_COMPONENTS, name) ? BUILTIN_COMPONENTS[name].fields : def.components && Object.hasOwn(def.components, name) ? def.components[name] : undefined;
}

/** 기본값 + 덮어쓸 값으로 새 컴포넌트 값 */
export function makeComponent(def: GameDef, name: string, values?: Component): Component {
  return { ...componentFields(def, name), ...values };
}

/** "컴포넌트.필드" 를 나눈다 (예: "blink.ticks") */
export function splitField(path: string): [string, string] {
  const i = path.indexOf(".");
  return i < 0 ? [path, ""] : [path.slice(0, i), path.slice(i + 1)];
}

/** 엔티티 컴포넌트 필드 값 (없으면 undefined) */
export function fieldOf(components: Record<string, Component>, path: string) {
  const [c, f] = splitField(path);
  return Object.hasOwn(components, c) && Object.hasOwn(components[c], f) ? components[c][f] : undefined;
}

/** 엔티티가 이 컴포넌트를 가졌는가 (봇·테스트용 헬퍼) */
export const has = (e: { components: Record<string, Component> }, name: string) => Object.hasOwn(e.components, name);
