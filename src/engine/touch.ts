// 모바일 터치 가상 패드. game.json 의 actions 에서 자동 생성되므로 게임마다 따로 작성할 필요가 없다.
// left/right/up/down 은 왼쪽 아래 방향 패드, 나머지 액션은 오른쪽 아래 버튼이 된다.
import type { GameDef } from "./types.ts";

const DIRS: Record<string, string> = { up: "▲", left: "◀", right: "▶", down: "▼" };

export function shouldShowTouch(): boolean {
  const q = new URLSearchParams(location.search).get("touch");
  if (q === "1") return true;
  if (q === "0") return false;
  return matchMedia("(pointer: coarse)").matches || "ontouchstart" in window;
}

export function createTouchPad(def: GameDef, held: Set<string>, onTap: () => void) {
  const root = document.createElement("div");
  root.dataset.touchpad = "";
  root.style.cssText =
    "position:fixed;inset:auto 0 0 0;height:180px;pointer-events:none;user-select:none;-webkit-user-select:none;touch-action:none;z-index:10";
  const btn = (action: string, label: string, css: string) => {
    const b = document.createElement("div");
    b.textContent = label;
    b.dataset.action = action;
    b.style.cssText =
      "position:absolute;width:64px;height:64px;border-radius:50%;background:rgba(255,255,255,.18);border:2px solid rgba(255,255,255,.35);" +
      "color:#fff;font:bold 20px system-ui,sans-serif;display:flex;align-items:center;justify-content:center;pointer-events:auto;touch-action:none;" +
      css;
    const down = (e: PointerEvent) => {
      e.preventDefault();
      b.setPointerCapture?.(e.pointerId);
      held.add(action);
      b.style.background = "rgba(255,255,255,.4)";
      onTap();
    };
    const up = () => {
      held.delete(action);
      b.style.background = "rgba(255,255,255,.18)";
    };
    b.addEventListener("pointerdown", down);
    b.addEventListener("pointerup", up);
    b.addEventListener("pointercancel", up);
    b.addEventListener("lostpointercapture", up);
    root.append(b);
  };
  const pos: Record<string, string> = {
    up: "left:84px;bottom:100px",
    down: "left:84px;bottom:12px",
    left: "left:16px;bottom:56px",
    right: "left:152px;bottom:56px",
  };
  // 키가 없고 마우스에 매핑된 액션(예: 끌어서 조종)은 캔버스 터치로 하므로 버튼을 만들지 않는다
  const others = Object.keys(def.actions).filter((a) => !(a in DIRS) && !(def.actions[a].keys.length === 0 && def.actions[a].mouse?.length));
  for (const a of Object.keys(def.actions)) if (a in DIRS) btn(a, DIRS[a], pos[a]);
  others.forEach((a, i) => btn(a, a.slice(0, 4).toUpperCase(), `right:${16 + (i % 2) * 80}px;bottom:${24 + Math.floor(i / 2) * 80}px;font-size:14px`));
  document.body.append(root);
  return root;
}
