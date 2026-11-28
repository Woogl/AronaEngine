// 키 설정: 액션마다 누를 키를 플레이어가 바꾼다. 바꾼 키는 이 브라우저에만 저장하고(localStorage), 시뮬레이션에는 여전히 액션 이름만 들어간다 (리플레이·봇과 무관).
import { langIndex, renderText } from "../sim/locale.ts";
import type { GameDef, State } from "../sim/types.ts";
import { FONT_FAMILY } from "./text-layer.ts";

/** 액션 → 키 목록 */
export type Keymap = Record<string, string[]>;

/** 엔진이 쓰는 키 (R: 다시 시작). 액션에 줄 수 없다 */
const RESERVED = ["r", "R"];

/** game.json 의 키 (키보드로 누르는 액션만) */
export function defaultKeys(def: GameDef): Keymap {
  return Object.fromEntries(Object.entries(def.actions).filter(([, a]) => a.keys.length > 0).map(([name, a]) => [name, [...a.keys]]));
}

/** action 의 키를 key 하나로 바꾼 새 표. 그 키를 쓰던 다른 액션은 그 키를 잃고, 키가 하나도 안 남으면 action 이 쓰던 키를 받는다 (맞바꾸기). 없는 액션·예약된 키면 그대로 */
export function rebind(map: Keymap, action: string, key: string): Keymap {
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

/** 화면에 보일 키 이름 */
export function keyLabel(key: string): string {
  const names: Record<string, string> = { " ": "Space", ArrowLeft: "←", ArrowRight: "→", ArrowUp: "↑", ArrowDown: "↓", Escape: "Esc" };
  return names[key] ?? (key.length === 1 ? key.toUpperCase() : key);
}

/** 지금 키 표: game.json 의 키에 저장된 값을 덮은 것. 바꾸면 바로 저장한다 */
export function createKeymap(def: GameDef) {
  const storageKey = `arona:${def.id}:keys`;
  const base = defaultKeys(def);
  let map = base;
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(storageKey) ?? "{}");
    const valid = (v: unknown): v is string[] => Array.isArray(v) && v.length > 0 && v.every((k) => typeof k === "string" && !RESERVED.includes(k));
    // 저장된 값은 지금 있는 액션의 것만 쓴다 (게임이 바뀌어 사라진 액션·깨진 값은 버린다)
    if (typeof saved === "object" && saved !== null) map = Object.fromEntries(Object.entries(base).map(([name, keys]) => [name, valid((saved as Record<string, unknown>)[name]) ? (saved as Record<string, string[]>)[name] : keys]));
  } catch {
    /* 저장 불가 환경·깨진 값은 기본 키로 */
  }
  let byKey = new Map<string, string>();
  const index = () => {
    byKey = new Map();
    for (const [name, keys] of Object.entries(map)) for (const k of keys) byKey.set(k, name);
  };
  index();
  const store = (next: Keymap) => {
    map = next;
    index();
    try {
      if (next === base) localStorage.removeItem(storageKey);
      else localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      /* 저장 불가 환경은 이번 실행 동안만 */
    }
  };
  return {
    /** 이 키가 누르는 액션 */
    actionOf: (key: string) => byKey.get(key),
    all: (): Keymap => structuredClone(map),
    set: (action: string, key: string) => store(rebind(map, action, key)),
    reset: () => store(base),
  };
}

const TEXT = {
  title: ["키 설정", "Key Settings"],
  press: ["누를 키…", "Press a key…"],
  reset: ["기본값으로", "Reset to defaults"],
  close: ["닫기", "Close"],
  hint: ["↑↓ 고르기 · Enter 바꾸기 · Esc 닫기", "↑↓ select · Enter change · Esc close"],
};

/** 키 설정 화면을 띄운다 (게임 위의 DOM). 열려 있는 동안 키 입력은 이 화면만 받는다. 닫히면 onClose */
export function openKeySettings(def: GameDef, keymap: ReturnType<typeof createKeymap>, vars: State["vars"], onClose: () => void) {
  // 엔진 글은 한국어·영어만: 게임의 지금 언어가 ko 로 시작하면 한국어, 언어 표가 없어도 한국어
  const lang = def.locale ? (def.locale.langs[langIndex(def, vars)].startsWith("ko") ? 0 : 1) : 0;
  const t = (k: keyof typeof TEXT) => TEXT[k][lang];
  const actions = Object.keys(defaultKeys(def));
  const rows = [...actions, "reset", "close"];
  let at = 0;
  let capturing = false;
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
        label.textContent = def.actions[name].label ? renderText(def, vars, def.actions[name].label) : name;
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
  const close = () => {
    removeEventListener("keydown", onKey, true);
    removeEventListener("keyup", swallow, true);
    root.remove();
    onClose();
  };
  const choose = () => {
    if (rows[at] === "close") return close();
    if (rows[at] === "reset") keymap.reset();
    else capturing = true;
    render();
  };
  const swallow = (e: KeyboardEvent) => e.stopImmediatePropagation();
  const onKey = (e: KeyboardEvent) => {
    e.stopImmediatePropagation(); // 게임 입력·R(다시 시작)이 이 키를 보지 않게
    e.preventDefault();
    if (capturing) {
      capturing = false;
      if (e.key !== "Escape") keymap.set(rows[at], e.key); // Esc 는 바꾸기를 그만둔다
    } else if (e.key === "Escape") return close();
    else if (e.key === "ArrowUp") at = (at + rows.length - 1) % rows.length;
    else if (e.key === "ArrowDown") at = (at + 1) % rows.length;
    else if (e.key === "Enter" || e.key === " ") return choose();
    render();
  };
  addEventListener("keydown", onKey, true);
  addEventListener("keyup", swallow, true);
  render();
  document.body.append(root);
}
