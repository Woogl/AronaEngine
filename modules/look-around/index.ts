// 기능 모듈 lookAround: 마우스 시점과 돌기 액션으로 시점 각도 변수(yaw·pitch)를 돌린다.
import { num, opt, ref, system } from "../../engine/sim/params.ts";
import type { SystemRegistry } from "../../engine/sim/types.ts";
import { numVar } from "../../engine/sim/vars.ts";

const lookAround = system(
  { yaw: ref("numberVar"), pitch: ref("numberVar"), sens: num(), turn: opt(num(), 0), left: opt(ref("action")), right: opt(ref("action")), pitchMax: num() },
  "마우스 시점(ctx.mouseLook, 화면 px)으로 yaw·pitch 변수(도)를 돌린다: px 당 sens 도, 오른쪽으로 밀면 yaw 가 늘고 아래로 밀면 내려다본다 (pitch 가 는다). left·right 액션을 누르고 있으면 초당 turn 도. yaw 는 0~360, pitch 는 ±pitchMax. 카메라 orbit 의 yaw·pitch 에 같은 변수를 적는다 (game.json mouseLook: true)",
  (ctx, p) => {
    const v = ctx.game.vars, m = ctx.mouseLook;
    let yaw = numVar(v, p.yaw) + (m ? m.x * p.sens : 0);
    if (p.left && ctx.input.has(p.left)) yaw -= p.turn * ctx.dt;
    if (p.right && ctx.input.has(p.right)) yaw += p.turn * ctx.dt;
    v[p.yaw] = ((yaw % 360) + 360) % 360;
    v[p.pitch] = Math.max(-p.pitchMax, Math.min(p.pitchMax, numVar(v, p.pitch) + (m ? m.y * p.sens : 0)));
  },
);

export const systems: SystemRegistry = { lookAround };
