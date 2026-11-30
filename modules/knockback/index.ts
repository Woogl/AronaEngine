// 기능 모듈 knockback: 맞은 엔티티가 밀려나며 잠깐 경직된다.
import { usedSystems } from "../../engine/sim/components.ts";
import { core, numCol } from "../../engine/sim/ecs.ts";
import { len } from "../../engine/sim/math.ts";
import { num, oneOf, opt, ref, stageOf, system, tags } from "../../engine/sim/params.ts";
import type { ComponentDecl, SystemRegistry } from "../../engine/sim/types.ts";

/** 이 모듈 전용 컴포넌트 (조립이 이 시스템을 쓰는 게임에 넣는다) */
const KNOCK: ComponentDecl = {
  fields: { ticks: 0, max: 0, vx: 0, vy: 0 },
  doc: "knockback 상태 (맞으면 붙음): ticks > 0 이면 경직 중, max·vx·vy 는 처음 틱 수·밀린 속도",
};

const knockback = system(
  {
    tag: tags(),
    on: ref("event"),
    speed: num(),
    ticks: num(),
    lift: opt(num()),
    axes: opt(oneOf(["xy", "x"] as const), "xy"),
    resist: opt(ref("numberField")),
    power: opt(ref("numberField")),
    push: opt(oneOf(["away", "facing", "travel"] as const), "away"),
  },
  "on 이벤트(a=맞은 tag, b=맞힌 것)마다 a 를 밀고 ticks 틱 경직 (knock). 쪽은 push: b 반대(away)·b 가 보는 쪽(facing)·b 가 나는 쪽(travel), 세기 speed × a 의 resist × b 의 power (0 이하거나 ticks 0 이면 밀지 않는다). axes x 면 가로만, lift 면 위로 (세기와 따로, axes xy 면 경직 동안 위로 줄며). 맞힘을 내는 시스템 뒤에",
  (ctx, p) => {
    const x = p.axes === "x", tagged = Array.isArray(p.tag) ? p.tag : [p.tag];
    const done: number[] = [];
    for (const ev of ctx.events(p.on)) {
      if (done.includes(ev.a)) continue;
      const l = ctx.locate(ev.a);
      if (!l || !l.t.components.some((n) => tagged.includes(n))) continue;
      done.push(ev.a);
      const c = core(l.t), r = l.row, from = ev.b ? ctx.locate(ev.b) : undefined;
      const push = p.speed * (p.resist ? (numCol(l.t, p.resist)?.[r] ?? 1) : 1) * (p.power && from ? (numCol(from.t, p.power)?.[from.row] ?? 1) : 1);
      if (p.lift !== undefined) (c.vy[r] = -p.lift), (c.onGround[r] = false);
      if (!(push > 0) || !(p.ticks > 0)) continue;
      const b = from && core(from.t), br = from?.row ?? 0;
      const moving = !!b && p.push === "travel" && (b.vx[br] !== 0 || b.vy[br] !== 0);
      let dx = !b ? 0 : p.push === "facing" ? (b.facing[br] ?? 1) : moving ? b.vx[br] : c.x[r] - b.x[br];
      const dy = !b || x || p.push === "facing" ? 0 : moving ? b.vy[br] : c.y[r] - b.y[br];
      if (x) dx = Math.sign(dx);
      if (!dx && !dy) dx = -(c.facing[r] ?? 1) || -1;
      const d = len(dx, dy);
      const knock = { ticks: p.ticks, max: p.ticks, vx: (dx / d) * push, vy: x ? 0 : p.lift !== undefined ? -p.lift : (dy / d) * push };
      c.vx[r] = knock.vx;
      if (!x) c.vy[r] = knock.vy;
      if (numCol(l.t, "knock.ticks")) for (const [f, v] of Object.entries(knock)) numCol(l.t, `knock.${f}`)![r] = v;
      else ctx.addComponent(ev.a, "knock", knock);
    }
  },
  { components: { knock: KNOCK }, check: (p, def) => (!(typeof p.ticks === "number" && p.ticks > 0) || usedSystems(def).includes("knocked") ? undefined : "knockback 은 밀리는 동안의 속도를 정할 knocked 와 함께 쓴다 (조종·AI 뒤·이동 앞)") },
);

const knocked = system(
  { tag: tags(), axes: opt(oneOf(["xy", "x"] as const), "xy") },
  "경직 중(knock.ticks > 0)인 tag 의 속도를 밀린 속도로 덮어쓰며 0 으로 고르게 준다 (axes x 면 가로만). 조종·AI 뒤·이동 앞에 둔다 (공격을 막으려면 skipIf: knock.ticks)",
  (ctx, p) => {
    const x = p.axes === "x";
    for (const t of ctx.tables(p.tag)) {
      const c = core(t), left = numCol(t, "knock.ticks"), max = numCol(t, "knock.max"), kx = numCol(t, "knock.vx"), ky = numCol(t, "knock.vy");
      if (!left || !max || !kx || !ky) continue;
      for (let r = 0; r < t.ids.length; r++) {
        if (left[r] <= 0) continue;
        const k = max[r] > 0 ? left[r] / max[r] : 0;
        left[r] -= 1;
        c.vx[r] = kx[r] * k;
        if (!x) c.vy[r] = ky[r] * k;
      }
    }
  },
  { stages: stageOf("steer") },
);

export const systems: SystemRegistry = { knockback, knocked };
