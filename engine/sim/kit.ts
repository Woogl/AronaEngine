// UI 키트: 엔진이 주는 UI 프리팹(ui_button·ui_panel·ui_slider·ui_dialogue·ui_speaker·ui_choice·ui_list·ui_tip)과 game.json widgets(패널·버튼·메뉴·슬라이더·대화창·목록 상자를 한 줄로 놓기). 모양은 game.json ui(스타일)가 정한다.
import type { Component, GameDef, PrefabDef, UiStyle, Vec, WidgetButton, WidgetList, WidgetSlider } from "./types.ts";

/** ui(스타일)에 적지 않은 값 */
const DEFAULT_STYLE = {
  text: { size: 20, color: "#ffffff" },
  button: { w: 240, h: 44, color: "#334155", outline: "#ffd166", gap: 12 },
  panel: { color: "#0f172ae6" },
  dialogue: { w: 640, h: 120, tag: "#475569", choiceW: 200 },
  tip: { w: 300, h: 60 },
};

/** 적은 값 + 기본값으로 채운 스타일 */
export function uiStyle(def: GameDef): typeof DEFAULT_STYLE & { button: { sprite?: string }; panel: { sprite?: string }; slider: { fill?: string; pad?: number }; dialogue: { tagText: string } } {
  const s: UiStyle = def.ui ?? {};
  return {
    text: { ...DEFAULT_STYLE.text, ...s.text },
    button: { ...DEFAULT_STYLE.button, ...s.button },
    panel: { ...DEFAULT_STYLE.panel, ...s.panel },
    slider: { ...s.slider },
    dialogue: { ...DEFAULT_STYLE.dialogue, tagText: s.text?.color ?? DEFAULT_STYLE.text.color, ...s.dialogue },
    tip: { ...DEFAULT_STYLE.tip, ...s.tip },
  };
}

/** 키트 프리팹 이름 (게임은 이 이름으로 프리팹을 만들 수 없다) */
export const KIT_PREFABS = ["ui_button", "ui_panel", "ui_slider", "ui_dialogue", "ui_speaker", "ui_choice", "ui_list", "ui_tip"] as const;

/** 이름표(ui_speaker)의 크기: 글자 크기의 배수 */
const TAG_W = 7.5, TAG_H = 1.75;

/** 키트 프리팹: 이 게임의 스타일로 만든 프리팹 값. 키트 이름이 아니면 undefined */
export function kitPrefab(def: GameDef, name: string): PrefabDef | undefined {
  const p = kitLook(def, name);
  // 키트는 모두 unlit: 어두운 씬(dark)에서도 메뉴·대화창은 어둠 위에 제 색으로
  return p && { ...p, components: { ...p.components, unlit: {} } };
}

function kitLook(def: GameDef, name: string): PrefabDef | undefined {
  const s = uiStyle(def);
  const label = { size: s.text.size, color: s.text.color };
  const button = (w: number): PrefabDef => ({ collider: { w, h: s.button.h }, color: s.button.color, sprite: s.button.sprite, z: 1, components: { button: { outline: s.button.outline }, label } });
  switch (name) {
    case "ui_button":
      return button(s.button.w);
    case "ui_choice":
      return button(s.dialogue.choiceW);
    case "ui_slider": {
      // 버튼 모양의 홈을 채운다 (채움 색·여백은 ui.slider, 안 적으면 slider 컴포넌트 기본값)
      const b = button(s.button.w);
      return { ...b, components: { ...b.components, slider: { ...s.slider } } };
    }
    case "ui_panel":
      return { color: s.panel.color, sprite: s.panel.sprite };
    case "ui_tip":
      // 설명 상자: focus 가 자리·글·보이기(look.alpha)를 정한다. 버튼(z 1) 위에
      return { collider: { w: s.tip.w, h: s.tip.h }, color: s.panel.color, sprite: s.panel.sprite, z: 2, components: { tooltip: {}, look: { alpha: 0 }, label: { size: Math.round(s.text.size * 0.8), color: s.text.color, wrap: true } } };
    case "ui_list":
      return { color: s.panel.color, sprite: s.panel.sprite, components: { list: {} } };
    case "ui_dialogue":
      return { collider: { w: s.dialogue.w, h: s.dialogue.h }, color: s.panel.color, sprite: s.panel.sprite, components: { dialogue: {}, label: { ...label, align: "left", wrap: true } } };
    case "ui_speaker":
      return { collider: { w: Math.round(s.text.size * TAG_W), h: Math.round(s.text.size * TAG_H) }, color: s.dialogue.tag, z: 1, components: { speaker: {}, label: { size: Math.round(s.text.size * 0.85), color: s.dialogue.tagText } } };
    default:
      return undefined;
  }
}

/** 위젯이 만드는 엔티티 하나: 키트 프리팹 + 이 자리에서 덮어쓸 값 */
export interface WidgetSpawn {
  prefab: string;
  pos: Vec;
  size?: { w?: number; h?: number };
  color?: string;
  components?: Record<string, Component>;
}

/** 버튼 위젯 → button·label 에 덮어쓸 값 */
function buttonSpawn(b: WidgetButton, pos: Vec, focused: boolean): WidgetSpawn {
  const act: Component = {};
  if (b.goto !== undefined) act.goto = b.goto;
  if (b.push !== undefined) act.push = b.push;
  if (b.pop !== undefined) act.pop = b.pop;
  if (b.emit !== undefined) act.emit = b.emit;
  if (b.tip !== undefined) act.tip = b.tip;
  return { prefab: "ui_button", pos, size: b.w === undefined ? undefined : { w: b.w }, components: { button: { ...act, focused }, label: { text: b.text } } };
}

/** 슬라이더 위젯 → button·slider·label 에 덮어쓸 값 */
function sliderSpawn(sl: WidgetSlider, pos: Vec): WidgetSpawn {
  const slider: Component = { var: sl.var };
  if (sl.min !== undefined) slider.min = sl.min;
  if (sl.max !== undefined) slider.max = sl.max;
  if (sl.step !== undefined) slider.step = sl.step;
  const button: Component = { focused: sl.focused === true };
  if (sl.emit !== undefined) button.emit = sl.emit;
  if (sl.tip !== undefined) button.tip = sl.tip;
  return { prefab: "ui_slider", pos, size: sl.w === undefined ? undefined : { w: sl.w }, components: { button, slider, label: { text: sl.text ?? "" } } };
}

/** 목록 위젯 → list 에 덮어쓸 값 (적은 것만) */
function listFields(l: WidgetList): Component {
  const out: Component = {};
  if (l.cols !== undefined) out.cols = l.cols;
  if (l.gap !== undefined) out.gap = l.gap;
  if (l.pad !== undefined) out.pad = l.pad;
  return out;
}

/** widgets → 만들 엔티티들 (적은 순서대로: 뒤에 적은 것이 위에 그려진다) */
export function widgetSpawns(def: GameDef): WidgetSpawn[] {
  const s = uiStyle(def);
  const out: WidgetSpawn[] = [];
  for (const w of def.widgets ?? []) {
    const pos = { x: w.x, y: w.y };
    if (w.panel) out.push({ prefab: "ui_panel", pos, size: { w: w.panel.w, h: w.panel.h }, color: w.panel.color });
    if (w.list) out.push({ prefab: "ui_list", pos, size: { w: w.list.w, h: w.list.h }, components: { list: listFields(w.list) } });
    if (w.button) out.push(buttonSpawn(w.button, pos, w.button.focused === true));
    // 메뉴: 첫 버튼이 (x, y), 아래로 버튼 높이 + gap 씩. 첫 버튼에 포커스
    for (const [i, b] of (w.menu ?? []).entries()) out.push(buttonSpawn(b, { x: w.x, y: w.y + i * (s.button.h + s.button.gap) }, i === 0));
    if (w.slider) out.push(sliderSpawn(w.slider, pos));
    if (w.dialogue) {
      // 대화창 (x, y 가 가운데)과 그 왼쪽 위에 얹은 말하는 이 이름표
      const tag = kitPrefab(def, "ui_speaker")?.collider;
      out.push({ prefab: "ui_dialogue", pos });
      out.push({ prefab: "ui_speaker", pos: { x: w.x - s.dialogue.w / 2 + (tag?.w ?? 0) / 2, y: w.y - s.dialogue.h / 2 - (tag?.h ?? 0) / 2 } });
    }
  }
  // 버튼 위젯에 tip 이 하나라도 있으면 설명 상자 하나 (맨 위에, 자리는 focus 가 정한다)
  const tips = (def.widgets ?? []).some((w) => w.button?.tip || w.slider?.tip || w.menu?.some((b) => b.tip));
  if (tips) out.push({ prefab: "ui_tip", pos: { x: 0, y: 0 } });
  return out;
}
