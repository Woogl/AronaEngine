// 브라우저 입력 → 액션 이름 배열. 키보드·게임패드·마우스·터치가 모두 같은 액션으로 모인다.
// 시뮬레이션에는 액션 이름과 토큰(def.pointer 일 때 "@x,y" 포인터, 스틱을 기울이면 "~x,y")만 들어간다 (멀티플레이/리플레이 경계).
import { viewSize } from "../sim/camera.ts";
import { DIR_ACTIONS, type GameDef } from "../sim/types.ts";
import { STICK_SCALE } from "../sim/world.ts";
import { stickDirs, type TouchSink } from "./touch.ts";

/** 표준 게임패드 매핑 (https://w3c.github.io/gamepad/#remapping) */
const PAD_INDEX: Record<string, number> = {
  A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7, Back: 8, Start: 9, LS: 10, RS: 11, Up: 12, Down: 13, Left: 14, Right: 15,
};
const DEFAULT_PAD: Record<string, string[]> = {
  left: ["Left"],
  right: ["Right"],
  up: ["Up"],
  down: ["Down"],
};
const MOUSE_BUTTON = ["left", "middle", "right"] as const;

/** 패드 스틱을 이 길이보다 덜 기울이면 안 기울인 것 (손 떨림·낡은 스틱 쏠림). 그 밖은 0~1 로 다시 펴서 살짝 기울이면 천천히.
 *  방향 액션도 이 데드존부터 눌리니 (움직임과 어긋나지 않게) 쏠림이 이보다 큰 패드는 혼자 걷는다 */
const STICK_DEAD = 0.25;

/** 기울기 (길이 0~1 이상) → 스틱 토큰 "~x,y" (-100~100 정수), 데드존 안이면 undefined. 터치 조이스틱·게임패드가 같은 규칙을 쓴다 */
export function stickToken(x: number, y: number, dead = STICK_DEAD): string | undefined {
  const len = Math.hypot(x, y);
  if (len <= dead) return undefined;
  const k = Math.min(1, (len - dead) / (1 - dead)) / len;
  return `~${Math.round(x * k * STICK_SCALE)},${Math.round(y * k * STICK_SCALE)}`;
}

function padPressed(gp: Gamepad, b: string): boolean {
  const ax = (i: number) => gp.axes[i] ?? 0;
  if (b === "LStickLeft") return ax(0) < -0.5;
  if (b === "LStickRight") return ax(0) > 0.5;
  if (b === "LStickUp") return ax(1) < -0.5;
  if (b === "LStickDown") return ax(1) > 0.5;
  const btn = gp.buttons[PAD_INDEX[b]];
  return !!btn && (btn.pressed || btn.value > 0.5);
}

/** keyAction: 키 → 액션 (키 설정에서 바꾼 키가 반영된 표, keys.ts) */
export function createInput(def: GameDef, canvas: HTMLCanvasElement, keyAction: (key: string) => string | undefined, onUserGesture: () => void) {
  const held = new Set<string>(); // 키보드
  const touchHeld = new Set<string>(); // 터치 조작 (touch.ts): 키보드와 따로 두어 한쪽을 떼도 다른 쪽이 누른 것은 남는다
  let touchStick: string | undefined; // 터치 조이스틱의 스틱 토큰 (기울이는 동안)
  const mouseHeld = new Set<string>();
  // 한 틱보다 짧게 눌렀다 뗀 키·마우스·터치도 다음 틱에 한 번은 들어가게 기억한다 (빠른 탭이 사라지지 않게)
  const tapped = new Set<string>();
  const mouseToAction = new Map<string, string[]>();
  for (const [name, a] of Object.entries(def.actions)) {
    for (const m of a.mouse ?? []) mouseToAction.set(m, [...(mouseToAction.get(m) ?? []), name]);
  }
  const view = viewSize(def);
  /** 화면(view) 좌표 (카메라 적용 전). 캔버스가 창에 맞게 커져도 게임 좌표는 view 크기 그대로다 */
  let pointer: { x: number; y: number } | undefined;
  /** 마지막으로 누른 자리: 한 틱보다 짧은 터치(누르자마자 떼어 pointer 가 사라짐)도 다음 틱에 누른 자리와 함께 들어가게 기억한다 */
  let tapPoint: { x: number; y: number } | undefined;

  addEventListener("keydown", (e) => {
    onUserGesture();
    const a = keyAction(e.key);
    if (!a) return;
    e.preventDefault();
    // 자동 반복은 새로 누른 것이 아니다 (키 설정 화면을 Esc 를 누른 채 닫으면 반복이 게임에 새로 눌린 것으로 들어가지 않게)
    if (!e.repeat) (held.add(a), tapped.add(a));
  });
  addEventListener("keyup", (e) => {
    const a = keyAction(e.key);
    if (a) held.delete(a);
  });
  addEventListener("blur", () => (held.clear(), mouseHeld.clear(), touchHeld.clear(), (touchStick = undefined)));

  const toCanvas = (e: { clientX: number; clientY: number }) => {
    const r = canvas.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * view.width, y: ((e.clientY - r.top) / r.height) * view.height };
  };
  canvas.addEventListener("pointermove", (e) => void (pointer = toCanvas(e)));
  /** 캔버스를 누름: 그 자리가 포인터가 되고 btn 에 매핑된 액션을 누른다 (조이스틱 영역을 짧게 탭한 것도 여기로 온다) */
  const pressAt = (e: { clientX: number; clientY: number }, btn: string | undefined) => {
    onUserGesture();
    pointer = tapPoint = toCanvas(e);
    for (const a of (btn && mouseToAction.get(btn)) ?? []) (mouseHeld.add(a), tapped.add(a));
  };
  const lift = (btn: string | undefined, touch: boolean) => {
    for (const a of (btn && mouseToAction.get(btn)) ?? []) mouseHeld.delete(a);
    if (touch) pointer = undefined; // 손가락을 떼면 포인터 없음
  };
  canvas.addEventListener("pointerdown", (e) => {
    canvas.setPointerCapture?.(e.pointerId);
    pressAt(e, e.pointerType === "mouse" ? MOUSE_BUTTON[e.button] : "left");
    if (mouseToAction.size || def.pointer) e.preventDefault();
  });
  const up = (e: PointerEvent) => lift(e.pointerType === "mouse" ? MOUSE_BUTTON[e.button] : "left", e.pointerType !== "mouse");
  canvas.addEventListener("pointerup", up);
  canvas.addEventListener("pointercancel", up);
  canvas.addEventListener("contextmenu", (e) => mouseToAction.has("right") && e.preventDefault());

  return {
    /** 터치 조작이 누르고 뗀다: 누른 것은 한 틱보다 짧아도 다음 틱에 한 번은 들어간다 (키보드와 같다) */
    touch: {
      press: (a: string) => (touchHeld.add(a), tapped.add(a)),
      release: (a: string) => void touchHeld.delete(a),
      stick: (x: number, y: number, dead: number) => void (touchStick = stickToken(x, y, dead)),
      tap: (clientX: number, clientY: number) => {
        const r = canvas.getBoundingClientRect(); // 캔버스 밖(남는 여백)은 캔버스를 누른 것이 아니다
        if (clientX < r.left || clientX > r.right || clientY < r.top || clientY > r.bottom) return;
        pressAt({ clientX, clientY }, "left");
        lift("left", true);
      },
    } satisfies TouchSink,
    /** 이번 틱 액션 + 토큰 (포인터는 화면 좌표 "@x,y": sim 이 state.camera 로 월드 좌표를 만든다, 스틱은 "~x,y") */
    read(): string[] {
      const out = new Set([...held, ...mouseHeld, ...touchHeld, ...tapped]);
      tapped.clear();
      // 스틱은 하나만: 터치 조이스틱 → 게임패드 왼쪽 스틱. 다른 장치(키보드·터치 방향키·패드 D-패드)로 방향을 누르는 중이면 패드 스틱은 듣지 않는다 (쏠린 스틱이 그 이동을 흐리지 않게)
      const pads = (navigator.getGamepads?.() ?? []).filter((gp): gp is Gamepad => !!gp);
      for (const gp of pads)
        for (const [name, a] of Object.entries(def.actions)) {
          const buttons = a.pad ?? DEFAULT_PAD[name] ?? [];
          if (buttons.some((b) => padPressed(gp, b))) out.add(name);
        }
      const otherDir = DIR_ACTIONS.some((d) => out.has(d));
      // 방향 액션에 pad 를 직접 정한 게임은 패드 스틱을 이동에 쓰지 않는다 (토큰도 방향 액션도 없음)
      const padOwnsDirs = DIR_ACTIONS.some((d) => def.actions[d]?.pad);
      let stick = touchStick;
      for (const gp of pads) {
        const x = gp.axes[0] ?? 0, y = gp.axes[1] ?? 0;
        const token = stick || otherDir || padOwnsDirs ? undefined : stickToken(x, y);
        if (!token) continue;
        stick = token;
        // 방향 액션도 같은 데드존·8방향으로 (터치 조이스틱과 같은 규칙)
        for (const d of stickDirs(x, y, 1, (n) => Object.hasOwn(def.actions, n), STICK_DEAD)) out.add(d);
      }
      const list = [...out].sort(); // 순서 고정 (리플레이 비교가 쉬움)
      const at = tapPoint ?? pointer; // 방금 눌렀으면 누른 자리 (그 뒤로 움직였어도)
      tapPoint = undefined;
      if (def.pointer && at) list.push(`@${Math.round(at.x)},${Math.round(at.y)}`);
      if (stick) list.push(stick);
      return list;
    },
    /** 아무 게임패드 버튼이라도 눌렸는지 (게임 오버 화면 재시작용) */
    anyPadButton(): boolean {
      return (navigator.getGamepads?.() ?? []).some((gp) => gp?.buttons.some((b) => b.pressed));
    },
    clear() {
      held.clear();
      touchHeld.clear();
      touchStick = undefined;
      tapped.clear();
      mouseHeld.clear();
      tapPoint = undefined;
    },
  };
}
