// Arona Run 그리기 (브라우저 전용, 시뮬레이션·해시와 무관): 줄(빌트인 tether)을 잡은 몸의 손에서 고리까지 밧줄을 그린다.
import type { DrawCmd, GameView } from "../../../engine/sim/draw.ts";
import { core, fieldCol, numCol } from "../../../engine/sim/ecs.ts";
import { F } from "./components.gen.ts";

/** 밧줄 모양: 색, 굵기(px), 손 높이(몸 자리에서 위로 px) */
const ROPE = { color: "#7c4a1e", width: 3, hand: 10 };

export const view: GameView = (s) => {
  const back: DrawCmd[] = [];
  for (const t of s.ecs.tables) {
    const on = fieldCol(t, F.tether.on), ax = numCol(t, F.tether.x), ay = numCol(t, F.tether.y);
    if (!on || !ax || !ay) continue;
    const c = core(t);
    for (let r = 0; r < t.ids.length; r++)
      if (on[r]) back.push({ k: "line", x: c.x[r], y: c.y[r] - ROPE.hand, x2: ax[r], y2: ay[r], width: ROPE.width, color: ROPE.color });
  }
  return { back };
};
