// 브라우저 입력 → 액션 이름 배열. 키보드·게임패드·마우스·터치가 모두 같은 액션으로 모인다.
// 시뮬레이션에는 액션 이름과 토큰(지금 씬의 pointer 일 때 "@x,y" 포인터, 스틱을 기울이면 "~x,y", 지금 씬의 mouseLook 일 때 민 거리 "^x,y")만 들어간다 (멀티플레이/리플레이 경계).
// 플레이어가 여럿인 게임(game.json players): 키보드는 players.keys 의 키가 2번부터의 것이고, 게임패드는 꽂힌 순서대로 1번·2번…, 마우스·터치는 1번이다. 2번부터의 토큰은 앞에 "2:" 가 붙는다.
import { screenFrame } from "../sim/camera.ts";
import { DIR_ACTIONS, type GameDef } from "../sim/types.ts";
import { asPlayer, STICK_SCALE } from "../sim/world.ts";
import { keyName } from "./keys.ts";
import { stickDirs, type TouchSink } from "./touch.ts";
import { len } from "../sim/math.ts";

/** n번 플레이어의 토큰 하나 (1번은 그대로, 2번부터 "2:left") */
const tokenOf = (n: number, token: string): string => asPlayer(n, [token])[0];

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

/** 마우스 시점 게임: 터치는 이만큼(px) 넘게 끌면 시점 돌리기, 그보다 덜 움직이고 TAP_MS 안에 떼면 탭 (마우스 left) */
const LOOK_DRAG_PX = 8, LOOK_TAP_MS = 300;

/** 터치 시점: 화면 짧은 변을 천천히 끝까지 끌면 마우스로 이만큼(px) 민 것 (sens 0.14 면 약 100도). 폰·태블릿 크기와 상관없이 같은 손놀림이 같은 각도다 */
const TOUCH_LOOK_SPAN = 700;
/** 빨리 휙 끌면 더 돈다: 짧은 변을 초당 TOUCH_SLOW_SPEED 번 끄는 빠르기까지는 1배 (겨냥이 정밀하다), TOUCH_FAST_SPEED 번부터 TOUCH_FAST_GAIN 배.
 *  빠르기는 TOUCH_SPEED_MS 동안을 고르게 본 값 (이벤트 간격이 들쭉날쭉해도 배율이 떨지 않게) */
const TOUCH_SLOW_SPEED = 1, TOUCH_FAST_SPEED = 4, TOUCH_FAST_GAIN = 1.6, TOUCH_SPEED_MS = 100;
/** 틱마다 들어온 터치 이동을 이만큼의 틱에 나눠 내보낸다: 손가락 이벤트가 틱과 어긋나 와서 (한 틱에 둘, 다음 틱에 없음) 시점이 덜컹이는 것을 고르게 한다 */
const TOUCH_LOOK_TICKS = 2;

/** 터치 끌기 → 시점 이동 (마우스 px 로 환산). 크기 맞추기·빠르기 가속·틱 사이 고르기 */
export function touchLook() {
  const pending = { x: 0, y: 0 };
  const due = () => Array.from({ length: TOUCH_LOOK_TICKS }, () => ({ x: 0, y: 0 }));
  let ahead = due(); // ahead[i] = i 틱 뒤에 내보낼 몫
  let speed = 0; // 고르게 본 빠르기 (초당 짧은 변 몇 번)
  return {
    /** 손가락이 dx·dy(CSS px) 를 ms 동안 움직였다. short = 캔버스 짧은 변 (CSS px) */
    move(dx: number, dy: number, ms: number, short: number) {
      const span = Math.max(ms, 1), w = 1 - Math.exp(-span / TOUCH_SPEED_MS);
      speed += (len(dx, dy) / short / (span / 1000) - speed) * w;
      const t = Math.min(1, Math.max(0, (speed - TOUCH_SLOW_SPEED) / (TOUCH_FAST_SPEED - TOUCH_SLOW_SPEED)));
      const k = (TOUCH_LOOK_SPAN / short) * (1 + (TOUCH_FAST_GAIN - 1) * t);
      pending.x += dx * k;
      pending.y += dy * k;
    },
    /** 이번 틱에 내보낼 이동 (정수 아닌 값): 들어온 이동을 이번 틱부터 TOUCH_LOOK_TICKS 틱에 같게 나눈다 */
    next(): { x: number; y: number } {
      for (const a of ahead) [a.x, a.y] = [a.x + pending.x / TOUCH_LOOK_TICKS, a.y + pending.y / TOUCH_LOOK_TICKS];
      [pending.x, pending.y] = [0, 0];
      const [out, ...rest] = ahead;
      ahead = [...rest, { x: 0, y: 0 }];
      return out;
    },
    /** 손가락을 새로 댔다: 지난 끌기의 빠르기를 잊는다 (휙 끈 뒤 천천히 겨냥할 때 배율이 남지 않게) */
    start() {
      speed = 0;
    },
    clear() {
      [pending.x, pending.y, speed] = [0, 0, 0];
      ahead = due();
    },
  };
}

const WHEEL_NOTCH_PX = 80; // 휠 한 칸으로 치는 거리 (보통 마우스는 한 칸에 100px)
const WHEEL_LINE_PX = 40; // 줄 단위(deltaMode 1)로 오는 휠의 한 줄
const WHEEL_PAGE_PX = 400; // 쪽 단위(deltaMode 2)로 오는 휠의 한 쪽
const WHEEL_QUEUE_MAX = 4; // 밀린 칸은 이만큼만 (트랙패드를 세게 밀어도 목록이 한참 굴러가지 않게)

/** 휠: 굴린 거리를 칸으로 바꿔 줄을 세우고, 한 칸씩 틱을 하나 비워 가며 내준다.
 *  트랙패드처럼 매 틱 이벤트가 와도 칸마다 "새로 누름"(ctx.pressed)이 된다 */
export function wheelSteps() {
  const queue: string[][] = [];
  let distance = 0;
  let gap = false;
  return {
    /** px 단위 세로 거리 dy 만큼 굴렸다 (방향이 바뀌면 남은 거리를 버린다) */
    scroll(acts: string[], dy: number) {
      if (Math.sign(dy) !== Math.sign(distance)) distance = 0;
      distance += dy;
      while (Math.abs(distance) >= WHEEL_NOTCH_PX) {
        distance -= Math.sign(distance) * WHEEL_NOTCH_PX;
        if (queue.length < WHEEL_QUEUE_MAX) queue.push(acts);
      }
    },
    /** 이번 틱에 누를 액션 (칸 사이에는 빈 틱) */
    next(): string[] {
      if (gap || !queue.length) return ((gap = false), []);
      gap = true;
      return queue.shift() ?? [];
    },
    clear() {
      queue.length = 0;
      distance = 0;
      gap = false;
    },
  };
}

/** 기울기 (길이 0~1 이상) → 스틱 토큰 "~x,y" (-100~100 정수), 데드존 안이면 undefined. 터치 조이스틱·게임패드가 같은 규칙을 쓴다 */
export function stickToken(x: number, y: number, dead = STICK_DEAD): string | undefined {
  const mag = len(x, y);
  if (mag <= dead) return undefined;
  const k = Math.min(1, (mag - dead) / (1 - dead)) / mag;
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
/** mode: 지금 씬의 마우스 쓰는 법 (씬마다 game.json 의 pointer·mouseLook 을 덮어쓴다, 안 주면 게임의 값) */
export function createInput(def: GameDef, canvas: HTMLCanvasElement, keyAction: (key: string) => string | undefined, onUserGesture: () => void, mode: () => Pick<GameDef, "pointer" | "mouseLook"> = () => def) {
  const held = new Set<string>(); // 키보드
  const touchHeld = new Set<string>(); // 터치 조작 (touch.ts): 키보드와 따로 두어 한쪽을 떼도 다른 쪽이 누른 것은 남는다
  let touchStick: string | undefined; // 터치 조이스틱의 스틱 토큰 (기울이는 동안)
  const mouseHeld = new Set<string>();
  // 한 틱보다 짧게 눌렀다 뗀 키·마우스·터치도 다음 틱에 한 번은 들어가게 기억한다 (빠른 탭이 사라지지 않게)
  const tapped = new Set<string>();
  const wheel = wheelSteps();
  const mouseToAction = new Map<string, string[]>();
  for (const [name, a] of Object.entries(def.actions)) {
    for (const m of a.mouse ?? []) mouseToAction.set(m, [...(mouseToAction.get(m) ?? []), name]);
  }
  // 2번 플레이어부터의 키 → 토큰 ("2:left")
  const otherKeys = new Map<string, string>();
  (def.players?.keys ?? []).forEach((map, i) => {
    for (const [action, keys] of Object.entries(map)) for (const k of keys) otherKeys.set(keyName(k), tokenOf(i + 2, action));
  });
  const actionOfKey = (key: string) => otherKeys.get(keyName(key)) ?? keyAction(key);
  /** 화면(view) 좌표 (카메라 적용 전). 캔버스가 창에 맞게 커져도 게임 좌표는 view 크기 그대로다 (view.expand 로 넓힌 둘레는 0 보다 작거나 view 보다 큰 값) */
  let pointer: { x: number; y: number } | undefined;
  /** 마지막으로 누른 자리: 한 틱보다 짧은 터치(누르자마자 떼어 pointer 가 사라짐)도 다음 틱에 누른 자리와 함께 들어가게 기억한다 */
  let tapPoint: { x: number; y: number } | undefined;
  /** 마우스가 캔버스 위에 있다 (game.json cursor 그림을 그린다. 터치·마우스 잠금 중에는 아니다) */
  let mouse = false;

  addEventListener("keydown", (e) => {
    onUserGesture();
    const a = actionOfKey(e.key);
    if (!a) return;
    e.preventDefault();
    // 자동 반복은 새로 누른 것이 아니다 (키 설정 화면을 Esc 를 누른 채 닫으면 반복이 게임에 새로 눌린 것으로 들어가지 않게)
    if (!e.repeat) (held.add(a), tapped.add(a));
  });
  addEventListener("keyup", (e) => {
    const a = actionOfKey(e.key);
    if (a) held.delete(a);
  });
  addEventListener("blur", () => (held.clear(), mouseHeld.clear(), touchHeld.clear(), (touchStick = undefined)));

  const toCanvas = (e: { clientX: number; clientY: number }) => {
    const r = canvas.getBoundingClientRect(), f = screenFrame(def, r.width / r.height);
    return { x: ((e.clientX - r.left) / r.width) * f.width - f.ox, y: ((e.clientY - r.top) / r.height) * f.height - f.oy };
  };
  // 마우스 시점 (def.mouseLook): 잠근 마우스·끄는 손가락이 민 거리를 모았다가 틱마다 정수 토큰으로 내보낸다 (남은 소수는 다음 틱에)
  const look = { x: 0, y: 0 };
  const touchMoves = touchLook();
  const drags = new Map<number, { x: number; y: number; at: number; last: number; moved: boolean }>(); // 시점을 끄는 손가락 (브라우저 층 상태)
  let lockJump = false; // 잠근 직후·잠근 채 누르고 뗀 직후의 첫 movement 는 버린다 (Chromium 은 그때 잠기기 전 자리와의 차이를 보내기도 한다: 시점이 홱 돈다)
  const locked = () => document.pointerLockElement === canvas;
  document.addEventListener("pointerlockchange", () => (lockJump = locked()));
  canvas.addEventListener("pointermove", (e) => {
    const drag = drags.get(e.pointerId);
    if (drag) {
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.moved && len(dx, dy) <= LOOK_DRAG_PX) return;
      // 탭과 끌기를 가르는 처음 LOOK_DRAG_PX 는 돌리지 않는다 (넘는 순간 시점이 홱 튀지 않게): 넘은 자리부터 센다
      if (drag.moved) {
        const r = canvas.getBoundingClientRect();
        touchMoves.move(dx, dy, e.timeStamp - drag.last, Math.max(1, Math.min(r.width, r.height)));
      }
      [drag.moved, drag.x, drag.y, drag.last] = [true, e.clientX, e.clientY, e.timeStamp];
      return;
    }
    if (mode().mouseLook && document.pointerLockElement === canvas) {
      if (lockJump) return void (lockJump = false);
      return void ((look.x += e.movementX), (look.y += e.movementY));
    }
    pointer = toCanvas(e);
    mouse = e.pointerType !== "touch"; // 마우스·펜 (펜은 띄워 든 채로도 움직임이 온다)
  });
  // 마우스가 캔버스를 떠나면 커서 그림도 없다 (포인터 값은 시뮬레이션 입력이라 그대로 둔다)
  canvas.addEventListener("pointerleave", (e) => e.pointerType !== "touch" && (mouse = false));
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
    mouse = e.pointerType !== "touch"; // 손가락으로 누르면 커서 그림을 감춘다
    if (locked()) lockJump = true;
    if (document.pointerLockElement !== canvas) canvas.setPointerCapture?.(e.pointerId); // 마우스를 잠근 동안 잡기(capture)는 오류를 던져 누른 것이 사라진다
    if (mode().mouseLook && e.pointerType !== "mouse") {
      // 터치는 끌면 시점, 짧게 탭하면 마우스 left (떼는 때 정한다)
      onUserGesture();
      if (!drags.size) touchMoves.start();
      drags.set(e.pointerId, { x: e.clientX, y: e.clientY, at: e.timeStamp, last: e.timeStamp, moved: false });
      return void e.preventDefault();
    }
    if (mode().mouseLook && document.pointerLockElement !== canvas) canvas.requestPointerLock?.({ unadjustedMovement: true })?.catch?.(() => canvas.requestPointerLock?.()?.catch?.(() => {})); // OS 가속 없는 movement 로 잠그고, 안 되면 그냥 잠근다. 잠그지 못해도 (권한·지원 없음) 누른 것은 그대로
    pressAt(e, e.pointerType === "mouse" ? MOUSE_BUTTON[e.button] : "left");
    if (mouseToAction.size || mode().pointer) e.preventDefault();
  });
  const up = (e: PointerEvent) => {
    if (locked()) lockJump = true;
    const drag = drags.get(e.pointerId);
    if (drag) {
      drags.delete(e.pointerId);
      if (!drag.moved && e.type === "pointerup" && e.timeStamp - drag.at < LOOK_TAP_MS) (pressAt(e, "left"), lift("left", true));
      return;
    }
    lift(e.pointerType === "mouse" ? MOUSE_BUTTON[e.button] : "left", e.pointerType !== "mouse");
  };
  canvas.addEventListener("pointerup", up);
  canvas.addEventListener("pointercancel", up);
  // 휠 한 칸(80px, 줄 단위면 2줄) = 한 번 누른 액션 (wheelUp·wheelDown 에 매핑한 것만, 그때만 페이지 스크롤을 막는다)
  canvas.addEventListener(
    "wheel",
    (e) => {
      const acts = e.deltaY ? mouseToAction.get(e.deltaY < 0 ? "wheelUp" : "wheelDown") : undefined;
      if (!acts) return;
      e.preventDefault();
      onUserGesture();
      wheel.scroll(acts, e.deltaY * (e.deltaMode === 1 ? WHEEL_LINE_PX : e.deltaMode === 2 ? WHEEL_PAGE_PX : 1));
    },
    { passive: false },
  );
  canvas.addEventListener("contextmenu", (e) => mouseToAction.has("right") && e.preventDefault());

  return {
    /** 커서 그림을 그릴 화면 자리 (view 좌표): 마우스가 캔버스 위에 있고 잠그지 않았을 때만 */
    cursorAt: () => (mouse && !locked() ? pointer : undefined),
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
    /** 이번 틱 액션 + 토큰 (포인터는 화면 좌표 "@x,y": sim 이 state.camera 로 월드 좌표를 만든다, 스틱은 "~x,y").
     *  seats = 이 기기에서 함께 하는 플레이어 수 (기본: game.json players.count): 2번부터의 것은 앞에 번호가 붙는다 ("2:left"). 온라인은 기기마다 한 명이라 1 이고, 그때는 모든 패드가 1번의 것이며 2번부터의 키는 듣지 않는다 */
    read(seats = def.players?.count ?? 1): string[] {
      const out = new Set([...held, ...mouseHeld, ...touchHeld, ...tapped].filter((a) => seats > 1 || !/^\d:/.test(a)));
      tapped.clear();
      for (const a of wheel.next()) out.add(a);
      const pads = (navigator.getGamepads?.() ?? []).filter((gp): gp is Gamepad => !!gp);
      const seat = (i: number) => (i < seats ? i + 1 : 1); // 패드는 꽂힌 순서대로 1번·2번…, 남는 패드는 1번
      pads.forEach((gp, i) => {
        for (const [name, a] of Object.entries(def.actions)) {
          const buttons = a.pad ?? DEFAULT_PAD[name] ?? [];
          if (buttons.some((b) => padPressed(gp, b))) out.add(tokenOf(seat(i), name));
        }
      });
      // 스틱은 플레이어마다 하나: 터치 조이스틱(1번) → 그 플레이어의 게임패드 왼쪽 스틱. 다른 장치(키보드·터치 방향키·패드 D-패드)로 방향을 누르는 중이면 패드 스틱은 듣지 않는다 (쏠린 스틱이 그 이동을 흐리지 않게)
      const otherDir = Array.from({ length: seats }, (_, n) => DIR_ACTIONS.some((d) => out.has(tokenOf(n + 1, d))));
      // 방향 액션에 pad 를 직접 정한 게임은 패드 스틱을 이동에 쓰지 않는다 (토큰도 방향 액션도 없음)
      const padOwnsDirs = DIR_ACTIONS.some((d) => def.actions[d]?.pad);
      const sticks: (string | undefined)[] = [touchStick];
      pads.forEach((gp, i) => {
        const n = seat(i);
        const x = gp.axes[0] ?? 0, y = gp.axes[1] ?? 0;
        const token = sticks[n - 1] || otherDir[n - 1] || padOwnsDirs ? undefined : stickToken(x, y);
        if (!token) return;
        sticks[n - 1] = token;
        // 방향 액션도 같은 데드존·8방향으로 (터치 조이스틱과 같은 규칙)
        for (const d of stickDirs(x, y, 1, (name) => Object.hasOwn(def.actions, name), STICK_DEAD)) out.add(tokenOf(n, d));
      });
      const list = [...out].sort(); // 순서 고정 (리플레이 비교가 쉬움)
      const at = tapPoint ?? pointer; // 방금 눌렀으면 누른 자리 (그 뒤로 움직였어도)
      tapPoint = undefined;
      const now = mode();
      // 마우스 시점이 꺼진 씬(메뉴)에 들어오면 잠근 마우스를 풀어 커서로 버튼을 누르게 한다
      if (!now.mouseLook && document.pointerLockElement === canvas) document.exitPointerLock?.();
      if (now.pointer && at) list.push(`@${Math.round(at.x)},${Math.round(at.y)}`);
      sticks.forEach((t, n) => t && list.push(tokenOf(n + 1, t)));
      const t = touchMoves.next();
      [look.x, look.y] = [look.x + t.x, look.y + t.y];
      const lx = Math.trunc(look.x), ly = Math.trunc(look.y);
      if (now.mouseLook && (lx || ly)) (list.push(`^${lx},${ly}`), (look.x -= lx), (look.y -= ly));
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
      wheel.clear();
      mouseHeld.clear();
      tapPoint = undefined;
      [look.x, look.y] = [0, 0];
      touchMoves.clear();
      drags.clear();
    },
  };
}
