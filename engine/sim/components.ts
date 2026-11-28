// 컴포넌트: 엔티티에 붙는 타입 있는 데이터. game.json components 에 { 필드: 기본값 } 으로 선언하고,
// 기본값의 타입(number|string|boolean)이 필드 타입이다. 필드 없는 {} 는 태그. 검증기가 이름·필드·타입을 실행 전에 확인한다.
import type { Component, ComponentDecl, GameDef, SystemRegistry } from "./types.ts";

/** 엔진이 쓰는 컴포넌트 (선언 없이 쓸 수 있음, 게임이 같은 이름을 선언할 수 없음) */
export const BUILTIN_COMPONENTS: Record<string, ComponentDecl> = {
  button: {
    fields: { focused: false, outline: "#ffd166", goto: "", push: "", pop: false, emit: "" },
    doc: "버튼: focus 시스템이 이 중 하나에 포커스를 두고(focused), 포커스된 버튼은 collider 둘레에 outline 색 테두리로 그린다. 고르면 focus 가 그 버튼의 할 일을 한다: goto(이 씬으로 간다)·push(이 씬을 올린다)·pop(이 화면을 내린다)·emit(이 이벤트를 낸다, a=버튼. 게임 시스템이 읽는다) 중 적은 것",
  },
  blink: { fields: { ticks: 0 }, doc: "ticks > 0 동안 렌더러가 깜빡여 그림 (보이기만 한다. 피격 무적은 hurt 모듈). countdown 으로 줄인다" },
  choice: { fields: { index: 0, box: 0, of: "" }, doc: "선택지 버튼: dialogue 시스템이 만든 버튼에 붙이는 번호(index, 0부터)와 어느 대화창(box)의 어느 줄(of)의 선택지인지. 직접 붙이지 않는다" },
  dialogue: { fields: { id: "", line: 0, choice: -1 }, doc: "대화창: dialogues 의 어느 대사(id)의 몇 번째 줄(line, 0부터. -1 이면 쉼)을 보여 주는지와 마지막으로 고른 선택지 번호(choice). label 과 함께 붙이고 dialogue 시스템이 글을 쓴다. 게임 시스템이 ctx.setField 로 id·line 을 바꿔 대사를 시작·분기한다" },
  fsm: { fields: { state: "", ticks: 0 }, doc: "상태 머신(FSM): 지금 상태 이름(state)과 그 상태로 지난 틱 수(ticks, 엔진이 매 틱 끝에 1씩 늘림). 바꾸기는 ctx.setFsm 하나로 (ticks=0·fsm 이벤트). 어떤 상태가 있고 언제 바뀌는지는 게임 TS 코드. 프리팹에 처음 상태를 둔다" },
  label: { fields: { text: "", size: 16, color: "#fff", align: "center", wrap: false }, doc: "글자: 엔티티 자리에 text 를 그린다 (HUD text 와 같이 {변수}·{@문자열 키}, 줄바꿈은 \\n). align 은 center(가운데)·left·right (collider 의 그 변에 맞춤). wrap 이 true 면 collider 폭에 맞춰 줄을 바꾸고 위에서부터 쓴다 (대화창·설명). 그림·색 상자 위에 그리며, 글자만 보이려면 프리팹 color 를 투명(#0000)으로" },
  look: { fields: { angle: 0, scale: 1, alpha: 1, blend: "normal" }, doc: "그리는 모습: 그림 가운데(그림이 없으면 pos)를 중심으로 angle 도 돌리고(시계 방향) scale 배로 키우고 alpha(0~1)로 비치게 그린다. blend 는 섞는 방식: normal(덮기)·add(더하기: 빛·네온)·multiply(곱하기: 그림자)·screen(부드러운 빛). 보이기만 한다 (collider·충돌은 그대로). 좌우 반전(facing) 뒤에 돌리고, 글자(label)는 돌지 않는다. 시간에 따라 바꾸기는 tween 시스템, 게임 규칙은 numCol(t, \"look.angle\")" },
  lifespan: { fields: { ticks: 0 }, doc: "수명: 남은 틱. countdown { field: lifespan.ticks, destroyAtZero: true } 로 줄이고 0 이면 지운다 (잠깐 남는 시체·연기·폭발)" },
  tween: { fields: { ticks: 0 }, doc: "트윈 시계: 시작한 뒤 지난 틱 수 (엔진이 매 틱 끝에 1씩 늘림). tween 시스템 줄들이 이 시계로 필드를 바꾼다. 다시 시작은 ctx.setField(id, \"tween.ticks\", 0)" },
  speaker: { fields: {}, doc: "말하는 이 이름표: dialogue 시스템이 지금 줄의 말하는 이를 이 엔티티의 label 에 쓴다 (label 과 함께 붙인다. 키트 프리팹 ui_speaker 에 붙어 있다)" },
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

/** 정의가 쓰는 시스템 이름 (씬 포함). 조립은 검증 전에 부르므로 모양이 틀린 값은 건너뛴다 (검증기가 따로 거부한다) */
export function usedSystems(def: GameDef): string[] {
  const names = new Set<string>();
  const scenes: unknown[] = typeof def.scenes === "object" && def.scenes !== null ? Object.values(def.scenes) : [];
  const lists: unknown[] = [def.systems, ...scenes.map((sc) => (typeof sc === "object" && sc !== null ? (sc as { systems?: unknown }).systems : undefined))];
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const s of list as unknown[]) {
      const use = typeof s === "object" && s !== null ? (s as { use?: unknown }).use : undefined;
      if (typeof use === "string") names.add(use);
    }
  }
  return [...names];
}

/** 쓰는 시스템의 전용 컴포넌트(system() 의 components)를 components 에 넣은 정의. 조립(npm run assemble)과 손으로 만든 정의(테스트)가 쓴다.
 *  게임이 같은 이름을 선언했거나 두 시스템의 컴포넌트 이름이 겹치면 errors */
export function withSystemComponents(def: GameDef, systems: SystemRegistry): { def: GameDef; errors: string[] } {
  const components = { ...def.components };
  const owner = new Map<string, string>();
  const errors: string[] = [];
  for (const use of usedSystems(def)) {
    const decls = Object.hasOwn(systems, use) ? systems[use].components : undefined;
    for (const [name, decl] of Object.entries(decls ?? {})) {
      if (owner.has(name)) errors.push(`components.${name}: 시스템 ${owner.get(name)} 와 ${use} 의 전용 컴포넌트 이름이 겹친다`);
      else if (Object.hasOwn(components, name)) errors.push(`components.${name}: 시스템 ${use} 의 전용 컴포넌트다 (게임에서 선언하지 않는다)`);
      else {
        owner.set(name, use);
        components[name] = { ...decl.fields };
      }
    }
  }
  return { def: owner.size ? { ...def, components } : def, errors };
}
