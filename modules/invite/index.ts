// 기능 모듈 invite: 온라인 방 열기. action 을 새로 누르면 event 를 낸다 (game.json online 이 그 이벤트로 방 화면을 띄운다).
import { emits, ref, system } from "../../engine/sim/params.ts";
import type { SystemRegistry } from "../../engine/sim/types.ts";

const invite = system({ action: ref("action"), event: emits() }, "action 을 새로 누르면 event 를 낸다 (온라인 방 열기: game.json online 에 같은 이벤트를 적는다)", (ctx, p) => {
  if (ctx.pressed.has(p.action)) ctx.emit(p.event);
});

export const systems: SystemRegistry = { invite };
