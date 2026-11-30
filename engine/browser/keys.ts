// 키 설정: 액션마다 누를 키를 플레이어가 바꾼다. 바꾼 키는 이 브라우저에만 저장하고(./store.ts), 시뮬레이션에는 여전히 액션 이름만 들어간다 (리플레이·봇과 무관).
import { langIndex, renderText } from "../sim/locale.ts";
import type { GameDef, State } from "../sim/types.ts";
import { FONT_FAMILY } from "./text-layer.ts";
import { gameSaveKeys, store } from "./store.ts";

/** 액션 → 키 목록 */
export type Keymap = Record<string, string[]>;

/** 엔진이 쓰는 키 (R: 다시 시작)와 글자가 아닌 키(조합 키·한글 입력 중·데드 키). 액션에 줄 수 없다 */
const RESERVED = ["r", "Shift", "Control", "Alt", "Meta", "AltGraph", "CapsLock", "Process", "Dead", "Unidentified", "HangulMode", "HanjaMode"];

/** 키 이름을 맞춘다: 글자 하나는 소문자로 (Shift·CapsLock 이 켜져 있어도, 누른 채 Shift 를 눌러 뗄 때 "D" 가 와도 같은 키로 듣게). 표·찾기 모두 이것을 거친다 */
export const keyName = (key: string) => (key.length === 1 ? key.toLowerCase() : key);

/** game.json 의 키 (키보드로 누르는 액션만) */
export function defaultKeys(def: GameDef): Keymap {
  return Object.fromEntries(Object.entries(def.actions).filter(([, a]) => a.keys.length > 0).map(([name, a]) => [name, a.keys.map(keyName)]));
}

/** action 의 키를 key 하나로 바꾼 새 표. 그 키를 쓰던 다른 액션은 그 키를 잃고, 키가 하나도 안 남으면 action 이 쓰던 키를 받는다 (맞바꾸기). 없는 액션·예약된 키면 그대로 */
export function rebind(map: Keymap, action: string, key: string): Keymap {
  key = keyName(key);
  if (!Object.hasOwn(map, action) || RESERVED.includes(key)) return map;
  const old = map[action];
  const out: Keymap = {};
  for (const [name, keys] of Object.entries(map)) {
    if (name === action) out[name] = [key];
    else {
      const rest = keys.filter((k) => k !== key);
      out[name] = rest.length ? rest : old.filter((k) => k !== key);
    }
  }
  return out;
}

/** 저장된 키를 game.json 의 키 위에 덮는다. 지금 있는 액션의 맞는 값만 쓰고, 게임이 바뀌어 새 액션의 기본 키가 저장된 키와 겹치면 그 키는 저장된 쪽이 갖는다. 저장된 값끼리 키가 겹치거나 키가 하나도 없는 액션이 생기면 저장된 값을 버린다 */
export function merged(base: Keymap, saved: Record<string, unknown>, valid: (v: unknown) => v is string[]): Keymap {
  const mine = new Map(Object.keys(base).filter((n) => valid(saved[n])).map((n) => [n, (saved[n] as string[]).map(keyName)]));
  const all = [...mine.values()].flat();
  const taken = new Set(all);
  if (taken.size !== all.length) return base;
  const out: Keymap = {};
  for (const [name, keys] of Object.entries(base)) {
    out[name] = mine.get(name) ?? keys.filter((k) => !taken.has(k));
    if (!out[name].length) return base;
  }
  return out;
}

/** 화면에 보일 키 이름 */
export function keyLabel(key: string): string {
  const names: Record<string, string> = { " ": "Space", ArrowLeft: "←", ArrowRight: "→", ArrowUp: "↑", ArrowDown: "↓", Escape: "Esc" };
  return names[key] ?? (key.length === 1 ? key.toUpperCase() : key);
}

/** 지금 키 표: game.json 의 키에 저장된 값을 덮은 것. 바꾸면 바로 저장한다 */
export function createKeymap(def: GameDef) {
  const storageKey = gameSaveKeys(def.id).keys;
  const base = defaultKeys(def);
  // 2번 플레이어부터의 키(game.json players.keys)는 1번의 액션에 줄 수 없다
  const others = new Set((def.players?.keys ?? []).flatMap((m) => Object.values(m).flat().map(keyName)));
  let map = base;
  try {
    const saved: unknown = JSON.parse(store.get(storageKey) ?? "{}");
    const valid = (v: unknown): v is string[] => Array.isArray(v) && v.length > 0 && v.every((k) => typeof k === "string" && !RESERVED.includes(keyName(k)) && !others.has(keyName(k)));
    // 저장된 값은 지금 있는 액션의 것만 쓴다 (게임이 바뀌어 사라진 액션·깨진 값은 버린다)
    if (typeof saved === "object" && saved !== null) map = merged(base, saved as Record<string, unknown>, valid);
  } catch {
    /* 저장 불가 환경·깨진 값은 기본 키로 */
  }
  let byKey = new Map<string, string>();
  const index = () => {
    byKey = new Map();
    for (const [name, keys] of Object.entries(map)) for (const k of keys) byKey.set(k, name);
  };
  index();
  const keep = (next: Keymap) => {
    map = next;
    index();
    try {
      if (next === base) store.remove(storageKey);
      else store.set(storageKey, JSON.stringify(next));
    } catch {
      /* 저장 불가 환경은 이번 실행 동안만 */
    }
  };
  return {
    /** 이 키가 누르는 액션 */
    actionOf: (key: string) => byKey.get(keyName(key)),
    all: (): Keymap => structuredClone(map),
    set: (action: string, key: string) => void (others.has(keyName(key)) || keep(rebind(map, action, key))),
    /** 기본 키(game.json)로 */
    reset: () => keep(base),
  };
}

const TEXT = {
  title: ["키 설정", "Key Settings"],
  press: ["누를 키…", "Press a key…"],
  reset: ["기본값으로", "Reset to defaults"],
  close: ["닫기", "Close"],
  hint: ["↑↓ 고르기 · Enter 바꾸기 · Esc 닫기 (게임패드: A 고르기 · B 닫기, 키 바꾸기는 키보드로)", "↑↓ select · Enter change · Esc close (gamepad: A select · B close, change keys with a keyboard)"],
};

/** 키 설정 화면을 띄운다 (게임 위의 DOM). 열려 있는 동안 키 입력은 이 화면만 받는다. 닫히면 onClose */
export function openKeySettings(def: GameDef, keymap: ReturnType<typeof createKeymap>, state: Pick<State, "vars" | "players">, onClose: () => void) {
  // 엔진 글은 한국어·영어만: 게임의 지금 언어가 ko 로 시작하면 한국어, 언어 표가 없어도 한국어
  const lang = def.locale?.langs ? (def.locale.langs[langIndex(def, state.vars)].startsWith("ko") ? 0 : 1) : 0;
  const t = (k: keyof typeof TEXT) => TEXT[k][lang];
  const actions = Object.keys(defaultKeys(def));
  const rows = [...actions, "reset", "close"];
  let at = 0;
  let capturing = false;
  // 패드로 닫았으면 패드 버튼을 다 뗀 뒤에 게임으로 돌아간다 (누른 채 돌아가면 게임이 그 버튼을 새로 누른 것으로 본다)
  let leaving = false;
  const root = document.createElement("div");
  root.id = "arona-keys";
  root.style.cssText = `position:fixed;inset:0;z-index:20;display:flex;align-items:center;justify-content:center;background:rgba(2,6,23,.8);color:#e2e8f0;font:bold 16px ${FONT_FAMILY}`;
  const panel = document.createElement("div");
  panel.style.cssText = "min-width:280px;max-width:90vw;max-height:90vh;overflow:auto;padding:20px 24px;background:#0f172a;border:2px solid #334155;border-radius:12px";
  root.append(panel);
  const render = () => {
    panel.replaceChildren();
    const h = document.createElement("div");
    h.textContent = t("title");
    h.style.cssText = "font-size:22px;text-align:center;margin-bottom:12px";
    panel.append(h);
    const map = keymap.all();
    rows.forEach((name, i) => {
      const row = document.createElement("div");
      row.dataset.row = name;
      row.style.cssText = `display:flex;justify-content:space-between;gap:24px;padding:8px 12px;margin:4px 0;border-radius:8px;cursor:pointer;border:2px solid ${i === at ? "#ffd166" : "transparent"};background:#1e293b`;
      const label = document.createElement("span");
      const value = document.createElement("span");
      if (name === "reset" || name === "close") label.textContent = t(name);
      else {
        label.textContent = def.actions[name].label ? renderText(def, state, def.actions[name].label) : name;
        value.textContent = capturing && i === at ? t("press") : map[name].map(keyLabel).join(" · ");
        value.style.color = "#ffd166";
      }
      row.append(label, value);
      row.addEventListener("click", () => ((at = i), choose()));
      panel.append(row);
    });
    const hint = document.createElement("div");
    hint.textContent = t("hint");
    hint.style.cssText = "font-size:12px;text-align:center;margin-top:12px;color:#94a3b8";
    panel.append(hint);
  };
  let padFrame = 0;
  const close = () => {
    removeEventListener("keydown", onKey, true);
    removeEventListener("keyup", onUp, true);
    cancelAnimationFrame(padFrame);
    root.remove();
    onClose();
  };
  const choose = () => {
    if (rows[at] === "close") return close();
    if (rows[at] === "reset") keymap.reset();
    else capturing = true;
    render();
  };
  const onUp = (e: KeyboardEvent) => e.stopImmediatePropagation();
  const onKey = (e: KeyboardEvent) => {
    e.stopImmediatePropagation(); // 게임 입력·R(다시 시작)이 이 키를 보지 않게
    e.preventDefault();
    if (e.repeat) return; // 연 키(예: 확인 Enter)를 누른 채면 자동 반복만 들어온다
    if (leaving) return e.key === "Escape" ? close() : undefined; // 패드로 닫는 중: 패드 버튼을 못 떼도 Esc 로는 닫힌다
    if (capturing) {
      capturing = false;
      if (e.key !== "Escape") keymap.set(rows[at], e.key); // Esc 는 바꾸기를 그만둔다
    } else if (e.key === "Escape") return close();
    else if (e.key === "ArrowUp") at = (at + rows.length - 1) % rows.length;
    else if (e.key === "ArrowDown") at = (at + 1) % rows.length;
    else if (e.key === "Enter" || e.key === " ") return choose();
    render();
  };
  // 게임패드: 위·아래로 고르고 A 로 고르기, B·Start 로 닫기 (누른 순간만. 연 버튼을 뗀 뒤부터). 키를 바꾸는 것은 키보드로만
  const padButtons = { up: 12, down: 13, a: 0, b: 1, start: 9 };
  let padWas = new Set<string>(["a", "b", "start", "up", "down"]);
  const pollPad = () => {
    const now = new Set<string>();
    for (const gp of navigator.getGamepads?.() ?? []) {
      if (!gp) continue;
      for (const [name, i] of Object.entries(padButtons)) if (gp.buttons[i]?.pressed) now.add(name);
      if ((gp.axes[1] ?? 0) < -0.5) now.add("up");
      if ((gp.axes[1] ?? 0) > 0.5) now.add("down");
    }
    const fresh = new Set([...now].filter((n) => !padWas.has(n)));
    const hit = (n: string) => fresh.has(n);
    padWas = now;
    if (leaving) {
      if (!now.size) return close(); // 이 화면이 듣는 버튼·스틱을 다 뗀 뒤 (다른 버튼이 눌려 있어도 갇히지 않게)
    } else if (hit("b") || hit("start")) {
      if (capturing) capturing = false;
      else leaving = true;
    } else if (capturing) {
      // 키를 기다리는 동안 패드는 B·Start(그만두기)만 듣는다
    } else if (hit("up")) at = (at + rows.length - 1) % rows.length;
    else if (hit("down")) at = (at + 1) % rows.length;
    else if (hit("a") && rows[at] === "close") leaving = true;
    else if (hit("a") && rows[at] === "reset") keymap.reset();
    if (fresh.size) render();
    padFrame = requestAnimationFrame(pollPad);
  };
  addEventListener("keydown", onKey, true);
  addEventListener("keyup", onUp, true);
  padFrame = requestAnimationFrame(pollPad);
  render();
  document.body.append(root);
}
