// Pollen Run 시스템 목록: 빌트인 + 쓰는 기능 모듈 + 게임 규칙 (꽃가루 모으기·꿀 나르기·쏘임·승패).
import { builtinSystems } from "../../engine/sim/systems.ts";
import { has } from "../../engine/sim/components.ts";
import { core, numCol } from "../../engine/sim/ecs.ts";
import { emits, num, ref, system } from "../../engine/sim/params.ts";
import type { SystemRegistry } from "../../engine/sim/types.ts";
import * as hurt from "../../modules/hurt/index.ts";
import * as inputMove from "../../modules/input-move/index.ts";
import * as motionState from "../../modules/motion-state/index.ts";
import * as patrol from "../../modules/patrol/index.ts";
import * as shoot from "../../modules/shoot/index.ts";
import { F, V, vars } from "./components.gen.ts";

/** 꽃에 닿으면 꽃가루를 하나 들고(최대 cap) 꽃은 시들어 regrowTicks 뒤에 다시 핀다 */
const sipNectar = system(
  { on: ref("event"), regrowTicks: num(), bare: ref("picture"), event: emits() },
  "꽃(b)에 닿은 꿀벌이 꽃가루 칸이 남았고 꽃이 피어 있으면 carry+1·event(a=꿀벌, b=꽃), 꽃은 bare 그림으로 regrowTicks 동안 시든다",
  (ctx, p) => {
    for (const ev of ctx.events(p.on)) {
      if (ev.b === undefined || vars(ctx.game)[V.carry] >= vars(ctx.game)[V.cap]) continue;
      const l = ctx.locate(ev.b);
      const regrow = l && numCol(l.t, F.flower.regrow);
      if (!l || !regrow || regrow[l.row] > 0) continue;
      regrow[l.row] = p.regrowTicks;
      core(l.t).sprite[l.row] = p.bare;
      vars(ctx.game)[V.carry] += 1;
      ctx.emit(p.event, ev.a, ev.b);
    }
  },
);

/** 다시 핀 꽃의 그림을 되돌린다 */
const rebloom = system({ on: ref("event"), picture: ref("picture") }, "on 이벤트(a=꽃)의 그림을 picture 로 되돌린다", (ctx, p) => {
  for (const ev of ctx.events(p.on)) {
    const l = ev.a === undefined ? undefined : ctx.locate(ev.a);
    if (l) core(l.t).sprite[l.row] = p.picture;
  }
});

/** 벌집에 닿으면 들고 있던 꽃가루가 모두 꿀이 된다 */
const deliverHoney = system({ on: ref("event"), event: emits() }, "벌집에 닿았을 때 carry 를 honey 에 더하고 event(a=꿀벌)", (ctx, p) => {
  const ev = ctx.events(p.on)[0];
  if (!ev || vars(ctx.game)[V.carry] <= 0) return;
  vars(ctx.game)[V.honey] += vars(ctx.game)[V.carry];
  vars(ctx.game)[V.carry] = 0;
  ctx.emit(p.event, ev.a);
});

/** 쏘이면 목숨 하나와 들고 있던 꽃가루를 잃고, 맞힌 것이 침이면 사라진다 */
const stung = system({ on: ref("event"), shot: ref("component") }, "on 이벤트마다 lives-1·carry=0, b 가 shot 컴포넌트를 가지면 삭제", (ctx, p) => {
  for (const ev of ctx.events(p.on)) {
    vars(ctx.game)[V.lives] -= 1;
    vars(ctx.game)[V.carry] = 0;
    if (ev.b === undefined) continue;
    const b = ctx.get(ev.b);
    if (b && has(b, p.shot)) ctx.destroy(ev.b);
  }
});

/** 꿀이 목표에 닿으면 승리, 목숨이 0 이면 패배 */
const judge = system({}, "honey >= goal 이면 won, lives <= 0 이면 lost", (ctx) => {
  if (vars(ctx.game)[V.honey] >= vars(ctx.game)[V.goal]) ctx.game.status = "won";
  else if (vars(ctx.game)[V.lives] <= 0) ctx.game.status = "lost";
});

export const systems: SystemRegistry = {
  ...builtinSystems,
  ...inputMove.systems,
  ...motionState.systems,
  ...patrol.systems,
  ...shoot.systems,
  ...hurt.systems,
  sipNectar,
  rebloom,
  deliverHoney,
  stung,
  judge,
};
