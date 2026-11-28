// 모바일 터치: 가상 패드 + 페이지 확대 막기. 가상 패드는 game.json 의 actions 에서 자동 생성되므로 게임마다 따로 작성할 필요가 없다.
// left/right/up/down 은 왼쪽 아래 방향 패드, 나머지 액션은 오른쪽 아래 버튼이 된다.
import type { GameDef } from "../sim/types.ts";

const DIRS: Record<string, string> = { up: "▲", left: "◀", right: "▶", down: "▼" };

export function shouldShowTouch(): boolean {
  const q = new URLSearchParams(location.search).get("touch");
  if (q === "1") return true;
  if (q === "0") return false;
  return matchMedia("(pointer: coarse)").matches || "ontouchstart" in window;
}

/** 게임 화면에서 두 번 탭·핀치로 페이지가 확대되지 않게 한다. iOS Safari 는 viewport 의 user-scalable=no 를 무시하므로
 *  touch-action 과 함께 핀치(gesture*)·빠른 두 번째 탭(touchend)을 직접 막는다. 입력은 pointer 이벤트로 받으므로 영향이 없다. */
export function blockPageZoom() {
  const css = "touch-action:none;overscroll-behavior:none;-webkit-touch-callout:none;-webkit-user-select:none;user-select:none;-webkit-tap-highlight-color:transparent";
  document.documentElement.style.cssText += css;
  document.body.style.cssText += css;
  const stop = (e: Event) => e.preventDefault();
  for (const t of ["gesturestart", "gesturechange", "gestureend", "dblclick"]) document.addEventListener(t, stop, { passive: false });
  // 여러 손가락 터치(핀치)와 300ms 안의 두 번째 탭은 브라우저 기본 동작(확대)을 막는다
  document.addEventListener("touchmove", (e) => e.touches.length > 1 && e.preventDefault(), { passive: false });
  let lastEnd = 0;
  document.addEventListener(
    "touchend",
    (e) => {
      if (e.timeStamp - lastEnd < 300) e.preventDefault();
      lastEnd = e.timeStamp;
    },
    { passive: false },
  );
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
  // 마우스에 매핑된 액션(끌어서 조종, 탭으로 시작 등)은 캔버스 터치가 곧 마우스 left 이므로 버튼을 만들지 않는다
  const others = Object.keys(def.actions).filter((a) => !(a in DIRS) && !def.actions[a].mouse?.length);
  for (const a of Object.keys(def.actions)) if (a in DIRS) btn(a, DIRS[a], pos[a]);
  others.forEach((a, i) => btn(a, a.slice(0, 4).toUpperCase(), `right:${16 + (i % 2) * 80}px;bottom:${24 + Math.floor(i / 2) * 80}px;font-size:14px`));
  document.body.append(root);
  return root;
}
