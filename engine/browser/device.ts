// 입력 장치 판별: 사람이 마지막으로 쓴 입력(키보드·마우스 / 터치 / 게임패드)을 기억한다. 조작 안내 글(locale.strings 의 keys·touch·pad)을 고르는 데만 쓰고 State 에는 넣지 않는다.
import type { InputDevice } from "../sim/types.ts";

/** 패드 스틱을 이만큼 넘게 기울이면 패드를 쓰는 것으로 본다 (가만둔 스틱의 떨림은 넘지 않는다) */
const PAD_TILT = 0.5;

/** 게임패드 하나라도 버튼을 누르거나 스틱을 기울였는지 (트리거 축이 쉬는 값 -1 인 패드가 있어 앞의 스틱 두 개의 축만 본다) */
function padActive(): boolean {
  for (const gp of navigator.getGamepads?.() ?? []) {
    if (!gp) continue;
    if (gp.buttons.some((b) => b.pressed) || gp.axes.slice(0, 4).some((a) => Math.abs(a) > PAD_TILT)) return true;
  }
  return false;
}

/**
 * 마지막 입력 장치를 따라간다. 처음 값은 first (터치 화면이면 touch). 키를 누르거나 마우스를 움직이면 keys, 화면을 손가락·펜으로 누르면 touch,
 * 게임패드 버튼·스틱을 쓰면 pad (패드는 이벤트가 없어 current() 를 부를 때 본다). 터치 조작 버튼(DOM)을 눌러도 touch 가 되게 창 전체에서 듣는다
 */
export function trackInputDevice(first: InputDevice) {
  let device = first;
  const opts = { capture: true, passive: true };
  addEventListener("keydown", () => (device = "keys"), opts);
  addEventListener("pointerdown", (e) => (device = e.pointerType === "mouse" ? "keys" : "touch"), opts);
  addEventListener("pointermove", (e) => e.pointerType === "mouse" && (e.movementX || e.movementY) && (device = "keys"), opts);
  addEventListener("wheel", () => (device = "keys"), opts);
  return {
    /** 지금 입력 장치 (그리기 전에 부른다) */
    current(): InputDevice {
      if (padActive()) device = "pad";
      return device;
    },
  };
}
