// 이벤트 반응 빌트인 시스템 (destroyOn·spawnOn·addVarOn·setFieldOn·setStatusOn·gotoOn·addVarEvery·keepMax). game.json 에 명령 목록 없이 한 줄에 반응 하나.
import { num, oneOf, opt, ref, scalar, system } from "./params.ts";
import type { Ctx, SystemRegistry } from "./types.ts";

const target = oneOf(["a", "b"] as const);
/** 이번 틱의 이벤트 중 type 인 것 (반응 시스템 공용). a/b 는 이벤트의 두 엔티티 */
const eventsOf = (ctx: Ctx, type: string) => ctx.state.events.filter((ev) => ev.type === type);
const pick = (ev: { a?: number; b?: number }, t: "a" | "b") => (t === "a" ? ev.a : ev.b);

export const reactionSystems: SystemRegistry = {
  // 이벤트 반응: 이벤트 하나에 여러 반응이면 시스템을 여러 줄 적는다. 생성·삭제는 시스템이 끝난 뒤 반영되므로
  // 사라지는 엔티티 자리에 무언가를 만들려면 spawnOn 을 destroyOn 보다 앞에 둔다.
  destroyOn: system({ event: ref("event"), target }, "event 마다 그 이벤트의 a 또는 b 엔티티 삭제", (ctx, p) => {
    for (const ev of eventsOf(ctx, p.event)) {
      const id = pick(ev, p.target);
      if (id !== undefined) ctx.destroy(id);
    }
  }),

  spawnOn: system(
    { event: ref("event"), prefab: ref("prefab"), at: opt(target) },
    "event 마다 prefab 생성 (at 이 있으면 그 엔티티 위치·방향에, 그 엔티티를 지우는 destroyOn 보다 앞에 둔다)",
    (ctx, p) => {
      for (const ev of eventsOf(ctx, p.event)) {
        const id = p.at ? pick(ev, p.at) : undefined;
        const src = id !== undefined ? ctx.get(id) : undefined;
        ctx.spawn(p.prefab, src ? { pos: { ...src.pos }, facing: src.facing ?? 1 } : {});
      }
    },
  ),

  addVarOn: system({ event: ref("event"), var: ref("var"), value: num() }, "event 마다 vars[var] += value", (ctx, p) => {
    for (let n = eventsOf(ctx, p.event).length; n > 0; n--) ctx.state.vars[p.var] = (ctx.state.vars[p.var] ?? 0) + p.value;
  }),

  setFieldOn: system(
    { event: ref("event"), target, field: ref("field"), value: scalar() },
    "event 마다 a 또는 b 엔티티의 field 에 value (컴포넌트가 없으면 기본값으로 붙인다)",
    (ctx, p) => {
      for (const ev of eventsOf(ctx, p.event)) {
        const id = pick(ev, p.target);
        if (id !== undefined) ctx.setField(id, p.field, p.value);
      }
    },
  ),

  setStatusOn: system({ event: ref("event"), status: oneOf(["won", "lost"] as const) }, "event 가 있으면 판 결과를 status 로", (ctx, p) => {
    if (eventsOf(ctx, p.event).length) ctx.state.status = p.status;
  }),

  gotoOn: system({ event: ref("event"), scene: opt(ref("scene")) }, "event 가 있으면 scene 으로 전환 (scene 이 없으면 지금 씬을 처음부터)", (ctx, p) => {
    if (eventsOf(ctx, p.event).length) ctx.goto(p.scene ?? ctx.state.scene);
  }),

  addVarEvery: system({ every: num(), var: ref("var"), value: num() }, "every 틱마다 vars[var] += value", (ctx, p) => {
    if (ctx.state.tick % p.every === p.every - 1) ctx.state.vars[p.var] = (ctx.state.vars[p.var] ?? 0) + p.value;
  }),

  keepMax: system(
    { var: ref("var"), from: ref("var"), event: opt(ref("event")) },
    "vars[var] = max(vars[var], vars[from]) (최고 기록. event 가 있으면 그 이벤트 때만, 없으면 매 틱)",
    (ctx, p) => {
      if (p.event && !eventsOf(ctx, p.event).length) return;
      ctx.state.vars[p.var] = Math.max(ctx.state.vars[p.var] ?? 0, ctx.state.vars[p.from] ?? 0);
    },
  ),
};
