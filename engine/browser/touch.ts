// 모바일 터치 조작: 가상 조이스틱·방향키·버튼 + 페이지 확대 막기. game.json touch (없으면 actions 에서 자동) 로 만든다.
// 누른 것은 키보드와 같이 액션 이름으로만 입력에 들어간다 (봇·리플레이·결정론과 같은 길). 게임마다 터치 코드를 쓰지 않는다.
import { renderText } from "../sim/locale.ts";
import { DIR_ACTIONS as DIRS, type GameDef, type State, type TouchDef } from "../sim/types.ts";
import { sceneDef } from "../sim/world.ts";
import { FONT_FAMILY } from "./text-layer.ts";

/** 8방향 칸 (오른쪽부터 시계 방향, 화면 y 는 아래로) → 누를 방향 액션 */
const SECTORS = [["right"], ["right", "down"], ["down"], ["down", "left"], ["left"], ["left", "up"], ["up"], ["up", "right"]];
/** 중심에서 이 비율(반지름 대비) 안쪽은 방향 액션을 누르지 않는다 */
const DEAD = 0.3;
/** 아날로그 기울기("~x,y")의 데드존: 방향 액션보다 작게 두어 살짝 민 만큼 천천히 걷는다 */
const ANALOG_DEAD = 0.12;
/** 방향을 바꾸려면 칸 경계를 이 각도(라디안)만큼 넘어야 한다: 경계 근처에서 방향이 떨리지 않게 */
const SECTOR_HOLD = (10 * Math.PI) / 180;
/** 누르던 방향은 데드존의 이 비율까지 들어와야 뗀다 (가운데 근처에서 눌렸다 떼였다 하지 않게) */
const DEAD_HOLD = 0.7;
/** 고정 조이스틱은 받침 반지름의 이 배 안을 대야 잡힌다 (밖은 캔버스로) */
const FIXED_REACH = 1.6;

/** 터치 입력을 받는 쪽 (input.ts). 누를 때 한 번은 다음 틱에 들어가게 기억한다 */
export interface TouchSink {
  press(action: string): void;
  release(action: string): void;
  /** 조이스틱 기울기 (반지름 = 1, 아래가 +y): dead 안쪽이면 안 기울인 것. 아날로그 스틱 토큰 "~x,y" 가 된다 (방향 액션과 함께) */
  stick(x: number, y: number, dead: number): void;
  /** 조이스틱 영역을 움직이지 않고 짧게 탭: 그 자리 캔버스를 탭한 것으로 (마우스 left 액션·포인터) */
  tap(clientX: number, clientY: number): void;
}
/** 조이스틱 영역에서 이 시간(ms) 안에 움직이지 않고 떼면 캔버스 탭으로 넘긴다 (시작 화면 탭·대화 넘기기가 왼쪽 아래에서도 되게) */
const TAP_MS = 300;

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
  for (const t of ["gesturestart", "gesturechange", "gestureend"]) document.addEventListener(t, stop, { passive: false });
  // 여러 손가락 터치(핀치)와 300ms 안의 두 번째 탭(touch-action 을 모르는 iOS 12 이하 대비)은 브라우저 기본 동작(확대)을 막는다
  document.addEventListener("touchmove", (e) => e.cancelable && e.touches.length > 1 && e.preventDefault(), { passive: false });
  let lastEnd = 0;
  document.addEventListener(
    "touchend",
    (e) => {
      if (e.cancelable && e.timeStamp - lastEnd < 300) e.preventDefault(); // 취소할 수 없는 이벤트(스크롤 중)를 막으려 하면 브라우저가 경고한다
      lastEnd = e.timeStamp;
    },
    { passive: false },
  );
}

/** 이 씬의 터치 조작: 씬의 touch → (버튼 위젯이 있는 씬이면 없음: 탭으로 고르는 화면을 조이스틱이 가리지 않게) → 게임의 touch.
 *  안 적은 move 는 방향 액션이 있고 pointer 게임이 아니면 조이스틱 (pointer 게임은 손가락 자리로 조종한다). 안 적은 buttons 는 방향도 마우스도 아닌 액션 (마우스 액션은 캔버스 터치가 곧 마우스 left 다) */
export function touchLayout(def: GameDef, scene = ""): Required<TouchDef> {
  const d = sceneDef(def, scene);
  const own = scene ? def.scenes?.[scene]?.touch : undefined;
  const menu = (d.widgets ?? []).some((w) => w.button !== undefined || w.menu !== undefined);
  const t: TouchDef = own ?? (menu ? { move: "none", buttons: [], leftButtons: [] } : (def.touch ?? {}));
  return {
    move: t.move ?? (DIRS.some((a) => a in def.actions) && !def.pointer ? "stick" : "none"),
    stick: t.stick ?? "floating",
    buttons: t.buttons ?? Object.keys(def.actions).filter((a) => !DIRS.includes(a) && !def.actions[a].mouse?.length && !t.leftButtons?.includes(a)),
    leftButtons: t.leftButtons ?? [],
  };
}

/** 중심에서 (dx, dy) 만큼 민 손가락 → 8방향 칸 (오른쪽 0부터 시계 방향), 반지름 r 의 dead 안쪽은 -1.
 *  prev(지금 누르던 칸)를 주면 경계를 SECTOR_HOLD 만큼 넘어야 바뀌고, 데드존의 DEAD_HOLD 까지 들어와야 뗀다 */
export function stickSector(dx: number, dy: number, r: number, dead = DEAD, prev = -1): number {
  const len = Math.hypot(dx, dy);
  if (len <= r * dead * (prev < 0 ? 1 : DEAD_HOLD)) return -1;
  const a = Math.atan2(dy, dx);
  if (prev >= 0) {
    const off = Math.abs(((a - (prev * Math.PI) / 4 + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);
    if (off <= Math.PI / 8 + SECTOR_HOLD) return prev;
  }
  return (Math.round(a / (Math.PI / 4)) + 8) % 8;
}

/** 칸 → 누를 방향 액션. 게임에 없는 방향은 뺀다 (좌우만 있는 게임은 대각선이 좌우가 된다) */
export function sectorDirs(sector: number, has: (a: string) => boolean): string[] {
  return sector < 0 ? [] : SECTORS[sector].filter(has);
}

/** 중심에서 (dx, dy) 만큼 민 손가락 → 누를 방향 액션 (8방향, 반지름 r 의 dead 안쪽은 없음) */
export function stickDirs(dx: number, dy: number, r: number, has: (a: string) => boolean, dead = DEAD): string[] {
  return sectorDirs(stickSector(dx, dy, r, dead), has);
}

/** 버튼 자리: 첫 버튼은 오른쪽 아래 구석(크게), 나머지는 그 둘레 호(왼쪽 → 위)에. 반환은 첫 버튼 중심 기준 (dx 왼쪽+, dy 위쪽+), 크기 u 배 */
export function buttonSpot(i: number): { dx: number; dy: number } {
  if (i === 0) return { dx: 0, dy: 0 };
  const ring = i <= 3 ? 1.55 : 2.75;
  const k = i <= 3 ? i - 1 : i - 4;
  const step = i <= 3 ? 45 : 30;
  const deg = 180 - k * step; // 180 = 왼쪽, 90 = 위 (반시계)
  const rad = (deg * Math.PI) / 180;
  return { dx: -Math.cos(rad) * ring, dy: Math.sin(rad) * ring };
}

type Owner = { kind: "move"; at: number; x: number; y: number; moved: boolean } | { kind: "button"; action: string };

/** 한 배치(이동 + 버튼)의 DOM 과 손가락 처리. 씬이 바뀌어 배치가 달라지면 버리고 새로 만든다 */
function buildPad(def: GameDef, layout: Required<TouchDef>, root: HTMLElement, sink: TouchSink, onTap: () => void) {
  const has = (a: string) => Object.hasOwn(def.actions, a);
  const ui = def.ui ?? {};
  const fill = ui.button?.color ?? "#ffffff";
  const edge = ui.button?.outline ?? "#ffffff";
  const ink = ui.text?.color ?? "#ffffff";
  const soft = (c: string, pct: number) => `color-mix(in srgb, ${c} ${pct}%, transparent)`;
  const el = (css: string, parent: HTMLElement = root) => {
    const d = document.createElement("div");
    d.style.cssText = "position:absolute;box-sizing:border-box;touch-action:none;" + css;
    parent.append(d);
    return d;
  };

  /** 손가락마다 무엇을 잡았는지 (브라우저 층 상태: 시뮬레이션 State 가 아니다) */
  const owners = new Map<number, Owner>();
  const pressDirs = new Set<string>();
  let sector = -1;
  const setDirs = (next: string[]) => {
    for (const d of [...pressDirs]) if (!next.includes(d)) (pressDirs.delete(d), sink.release(d));
    for (const d of next) if (!pressDirs.has(d)) (pressDirs.add(d), sink.press(d));
  };

  // ── 이동: 조이스틱 또는 방향키 (고정, 미끄러지며 8방향). 조이스틱은 floating = 왼쪽 아래 영역 아무 데나 대면 그 자리에 생기고
  //    멀리 끌면 받침이 따라오며 떼면 제자리로, fixed = 늘 같은 자리 (받침 둘레를 대야 잡히고 받침은 움직이지 않는다)
  const floating = layout.stick === "floating";
  let u = 64; // 크기 단위: 화면 짧은 변의 12% (48~80px)
  let moveCenter = { x: 0, y: 0 };
  let moveRadius = 1;
  let restCenter = { x: 0, y: 0 };
  let zone: HTMLElement | undefined;
  let base: HTMLElement | undefined;
  let knob: HTMLElement | undefined;
  const arms: Record<string, HTMLElement> = {};
  if (layout.move === "stick") {
    zone = el(floating ? "left:0;bottom:0;width:50%;height:70%;pointer-events:auto" : "border-radius:50%;pointer-events:auto");
    zone.dataset.touch = "stick";
    zone.dataset.stick = layout.stick;
    base = el(`border-radius:50%;background:${soft(fill, 22)};border:2px solid ${soft(edge, 45)};pointer-events:none`, zone);
    knob = el(`border-radius:50%;background:${soft(fill, 55)};border:2px solid ${soft(edge, 80)};pointer-events:none`, zone);
  } else if (layout.move === "dpad") {
    // 십자 키패드: 한 덩어리 십자 판 위에 네 팔 (눌린 팔만 밝아진다). 손가락은 판 둘레 원 어디서든 받는다
    zone = el("pointer-events:auto;border-radius:50%");
    zone.dataset.touch = "dpad";
    const plus = "polygon(33% 0,67% 0,67% 33%,100% 33%,100% 67%,67% 67%,67% 100%,33% 100%,33% 67%,0 67%,0 33%,33% 33%)";
    el(`inset:0;background:${soft(edge, 55)};clip-path:${plus};pointer-events:none`, zone);
    el(`inset:2px;background:${soft(fill, 26)};clip-path:${plus};pointer-events:none`, zone);
    el(`left:42%;top:42%;width:16%;height:16%;border-radius:50%;background:${soft(edge, 30)};pointer-events:none`, zone);
    for (const d of DIRS.filter(has)) {
      const a = el(`border-radius:18%;background:transparent;color:${ink};display:flex;align-items:center;justify-content:center;pointer-events:none`, zone);
      a.textContent = { up: "▲", down: "▼", left: "◀", right: "▶" }[d] ?? "";
      arms[d] = a;
    }
  }
  const placeKnob = (dx: number, dy: number) => {
    if (!zone || !base || !knob) return;
    const r = moveRadius, k = Math.round(r * 0.9);
    const zr = zone.getBoundingClientRect();
    const cx = moveCenter.x - zr.left, cy = moveCenter.y - zr.top;
    Object.assign(base.style, { width: `${r * 2}px`, height: `${r * 2}px`, left: `${cx - r}px`, top: `${cy - r}px` });
    Object.assign(knob.style, { width: `${k}px`, height: `${k}px`, left: `${cx + dx - k / 2}px`, top: `${cy + dy - k / 2}px` });
  };
  const showArms = () => {
    for (const [d, a] of Object.entries(arms)) a.style.background = pressDirs.has(d) ? soft(edge, 70) : "transparent";
  };

  // ── 버튼: 이름은 액션 label (update 가 지금 언어로 채운다)
  //    sides 이동이면 left·right 도 버튼으로 아래 양쪽 모퉁이에 (따로 누르고, 옆으로 밀면 바뀐다)
  const sideDirs = layout.move === "sides" ? (["left", "right"] as const).filter(has) : [];
  const lefts = new Set(layout.leftButtons);
  const buttons = [...sideDirs, ...layout.buttons, ...layout.leftButtons].map((action, i) => {
    const side = i < sideDirs.length ? sideDirs[i] : undefined;
    const hand = lefts.has(action) ? ("left" as const) : ("right" as const);
    const node = el(`border-radius:${side ? "28%" : "50%"};background:${soft(fill, 30)};border:2px solid ${soft(edge, 55)};color:${ink};font:bold 15px ${FONT_FAMILY};display:flex;align-items:center;justify-content:center;text-align:center;line-height:1.1;word-break:keep-all;overflow:hidden;pointer-events:auto`);
    if (side) node.dataset.side = side;
    else node.dataset.action = action;
    if (side === "right") node.dataset.touch = "sides"; // 이동 조작 표시 (스모크가 이 자리를 밀어 본다)
    return { action, node, label: def.actions[action]?.label, size: 1, side, hand };
  });
  const lit = (action: string, on: boolean) => {
    const b = buttons.find((x) => x.action === action);
    if (!b) return;
    b.node.style.background = on ? soft(edge, 70) : soft(fill, 30);
    b.node.style.borderColor = on ? edge : soft(edge, 55);
    b.node.style.transform = on ? "scale(0.92)" : "";
  };
  const buttonAt = (x: number, y: number) => {
    const hit = document.elementFromPoint(x, y);
    return buttons.find((b) => b.node === hit || b.node.contains(hit))?.action;
  };

  /** 긴 이름은 글자를 줄여 두 줄까지 원 안에 넣는다 */
  function fitLabels() {
    for (const b of buttons) b.node.style.fontSize = `${Math.round(b.size * (b.side ? 0.4 : Math.max(0.15, Math.min(0.26, 1.6 / Math.max(1, b.node.textContent?.length ?? 1)))))}px`;
  }
  const place = () => {
    const vw = innerWidth, vh = innerHeight;
    u = Math.max(48, Math.min(80, Math.round(Math.min(vw, vh) * 0.12)));
    const m = Math.round(u * 0.45);
    moveRadius = Math.max(60, Math.min(96, Math.round(u * 1.3))); // 엄지로 끝까지 밀 거리: 너무 짧으면 조금만 움직여도 끝까지 간다
    restCenter = { x: m + moveRadius * 1.15, y: vh - m - moveRadius * 1.15 };
    if (layout.move === "stick" && !floating && zone) {
      const reach = moveRadius * FIXED_REACH;
      Object.assign(zone.style, { width: `${reach * 2}px`, height: `${reach * 2}px`, left: `${restCenter.x - reach}px`, top: `${restCenter.y - reach}px` });
    }
    if (layout.move === "stick" && ![...owners.values()].some((o) => o.kind === "move")) (moveCenter = restCenter), placeKnob(0, 0);
    if (layout.move === "dpad" && zone) {
      const size = Math.round(moveRadius * 2.1), a = size * 0.3;
      moveCenter = { x: m + size / 2, y: vh - m - size / 2 };
      Object.assign(zone.style, { width: `${size}px`, height: `${size}px`, left: `${m}px`, bottom: `${m}px` });
      const spot: Record<string, [number, number]> = { up: [0.5, 0.17], down: [0.5, 0.83], left: [0.17, 0.5], right: [0.83, 0.5] };
      for (const [d, node] of Object.entries(arms)) {
        const [fx, fy] = spot[d];
        Object.assign(node.style, { width: `${a}px`, height: `${a}px`, left: `${fx * size - a / 2}px`, top: `${fy * size - a / 2}px`, fontSize: `${Math.round(a * 0.4)}px` });
      }
    }
    const big = Math.round(u * 1.25);
    const sideSize = Math.round(u * 1.5);
    const cx = vw - m - big / 2, cy = vh - m - big / 2 - (sideDirs.length ? sideSize + m : 0); // sides 면 액션 버튼은 오른쪽 화살표 위로
    for (const b of buttons) {
      if (!b.side) continue;
      b.size = sideSize;
      Object.assign(b.node.style, { width: `${sideSize}px`, height: `${sideSize}px`, left: `${b.side === "left" ? m : vw - m - sideSize}px`, top: `${vh - m - sideSize}px`, padding: "0" });
    }
    for (const hand of ["right", "left"] as const)
      buttons.filter((b) => !b.side && b.hand === hand).forEach((b, i) => {
        const size = i === 0 ? big : u;
        const { dx, dy } = buttonSpot(i);
        const x = hand === "right" ? cx - dx * u : vw - cx + dx * u; // 왼손 버튼은 오른쪽 배치의 거울
        b.size = size;
        Object.assign(b.node.style, { width: `${size}px`, height: `${size}px`, left: `${x - size / 2}px`, top: `${cy - dy * u - size / 2}px`, padding: `0 ${Math.round(size * 0.08)}px` });
      });
    fitLabels();
  };

  // ── 손가락: 누른 자리로 주인을 정하고, 움직임·뗌은 창에서 손가락 번호로 따라간다 (멀티터치). 터치는 누른 요소가 포인터를 잡아도 창까지 올라온다
  const moveTo = (x: number, y: number) => {
    let dx = x - moveCenter.x, dy = y - moveCenter.y;
    const r = moveRadius, dist = Math.hypot(dx, dy);
    if (layout.move === "stick" && floating && dist > r) {
      // 떠 있는 조이스틱 밖으로 끌면 받침이 손가락을 따라온다 (엄지가 미끄러져도 방향이 끊기지 않고, 되돌릴 때 바로 반대로 간다)
      moveCenter = { x: x - (dx / dist) * r, y: y - (dy / dist) * r };
      (dx = x - moveCenter.x), (dy = y - moveCenter.y);
    }
    sector = stickSector(dx, dy, layout.move === "dpad" ? r * 1.15 : r, DEAD, sector);
    setDirs(sectorDirs(sector, has));
    if (layout.move === "stick") {
      // 고정 조이스틱은 받침 밖으로 나가도 손잡이는 테두리에 머물고 기울기는 끝(1)까지
      const k = Math.min(1, r / Math.max(1e-9, Math.hypot(dx, dy)));
      sink.stick((dx * k) / r, (dy * k) / r, ANALOG_DEAD);
      placeKnob(dx * k, dy * k);
    } else showArms();
  };
  zone?.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    onTap();
    if ([...owners.values()].some((o) => o.kind === "move")) return; // 이동은 손가락 하나만
    owners.set(e.pointerId, { kind: "move", at: e.timeStamp, x: e.clientX, y: e.clientY, moved: false });
    if (layout.move === "stick" && floating) moveCenter = { x: e.clientX, y: e.clientY };
    moveTo(e.clientX, e.clientY);
  });
  for (const b of buttons)
    b.node.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      onTap();
      owners.set(e.pointerId, { kind: "button", action: b.action });
      sink.press(b.action);
      lit(b.action, true);
    });
  const held = (action: string) => [...owners.values()].some((o) => o.kind === "button" && o.action === action);
  const onMove = (e: PointerEvent) => {
    const o = owners.get(e.pointerId);
    if (!o) return;
    if (o.kind === "move") {
      o.moved ||= Math.hypot(e.clientX - o.x, e.clientY - o.y) >= moveRadius * DEAD; // 처음 댄 자리에서 (고정 조이스틱은 가운데가 아닌 데를 대도 탭일 수 있다)
      return moveTo(e.clientX, e.clientY);
    }
    const now = buttonAt(e.clientX, e.clientY); // 옆 버튼으로 밀면 그 버튼으로 바뀐다
    if (!now || now === o.action) return;
    owners.set(e.pointerId, { kind: "button", action: now });
    if (!held(o.action)) (sink.release(o.action), lit(o.action, false));
    sink.press(now);
    lit(now, true);
  };
  const onEnd = (e: PointerEvent) => {
    const o = owners.get(e.pointerId);
    if (!o) return;
    owners.delete(e.pointerId);
    if (o.kind === "move") {
      sector = -1;
      setDirs([]);
      sink.stick(0, 0, ANALOG_DEAD);
      if (layout.move === "stick" && !o.moved && e.type === "pointerup" && e.timeStamp - o.at < TAP_MS) sink.tap(e.clientX, e.clientY);
      if (layout.move === "stick") (moveCenter = restCenter), placeKnob(0, 0);
      else showArms();
    } else if (!held(o.action)) (sink.release(o.action), lit(o.action, false));
  };
  addEventListener("pointermove", onMove);
  addEventListener("pointerup", onEnd);
  addEventListener("pointercancel", onEnd);
  addEventListener("resize", place);
  window.visualViewport?.addEventListener("resize", place);
  place();

  let shown = "";
  return {
    labels(vars: Pick<State, "vars" | "players">) {
      const texts = buttons.map((b) => (b.side ? { left: "◀", right: "▶" }[b.side] : b.label ? renderText(def, vars, b.label) : b.action.slice(0, 4).toUpperCase()));
      if (texts.join("\n") === shown) return;
      shown = texts.join("\n");
      buttons.forEach((b, i) => (b.node.textContent = texts[i]));
      fitLabels();
    },
    /** 누르던 것을 모두 떼고 DOM·리스너를 치운다 */
    destroy() {
      setDirs([]);
      sink.stick(0, 0, ANALOG_DEAD);
      for (const a of new Set([...owners.values()].flatMap((o) => (o.kind === "button" ? [o.action] : [])))) sink.release(a);
      owners.clear();
      removeEventListener("pointermove", onMove);
      removeEventListener("pointerup", onEnd);
      removeEventListener("pointercancel", onEnd);
      removeEventListener("resize", place);
      window.visualViewport?.removeEventListener("resize", place);
      root.replaceChildren();
    },
  };
}

/** 터치 조작 화면 (DOM). update(state) 가 그리기마다 씬에 맞는 배치·다국어 이름·보이기를 맞춘다 */
export function createTouchPad(def: GameDef, sink: TouchSink, onTap: () => void) {
  const root = document.createElement("div");
  root.dataset.touchpad = "";
  root.style.cssText = "position:fixed;inset:0;pointer-events:none;z-index:10;touch-action:none";
  document.body.append(root);
  let key = "";
  let pad: ReturnType<typeof buildPad> | undefined;
  /** 누르던 것을 모두 놓는다 (다음 update 가 새로 만든다): 창이 포커스를 잃어 손가락 뗌이 오지 않을 때, 입력을 비울 때 */
  const reset = () => {
    pad?.destroy();
    pad = undefined;
    key = "";
  };
  addEventListener("blur", reset);
  let current: Required<TouchDef> | undefined;
  return {
    reset,
    /** 지금 보이는 배치 (디버그 API·스모크) */
    layout: () => current,
    update(state: State) {
      // 판이 끝나면 숨긴다 (게임 종료 화면의 재시작 탭을 막지 않게)
      const layout = state.status === "playing" ? touchLayout(def, state.scene) : { move: "none" as const, stick: "floating" as const, buttons: [], leftButtons: [] };
      current = layout;
      const next = JSON.stringify(layout);
      if (next !== key) {
        key = next;
        pad?.destroy();
        pad = buildPad(def, layout, root, sink, onTap);
      }
      pad?.labels(state);
    },
  };
}
