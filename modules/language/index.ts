// 기능 모듈 language: 이벤트가 올 때마다 화면 글을 다음 언어로 바꾼다.
import { ref, system } from "../../engine/sim/params.ts";
import type { SystemRegistry } from "../../engine/sim/types.ts";

const language = system(
  { on: ref("event") },
  "on 이벤트마다 지금 언어(locale.var 변수)를 locale.langs 의 다음 언어로 바꾼다 (마지막 다음은 처음). 언어 버튼의 emit 을 on 에 적는다. save.vars 에 그 변수를 넣으면 다음에도 남는다. focus 뒤에 둔다",
  (ctx, p) => {
    const locale = ctx.def.locale;
    if (!locale) return;
    for (let n = ctx.events(p.on).length; n > 0; n--) ctx.game.vars[locale.var] = locale.langs[(locale.langs.indexOf(String(ctx.game.vars[locale.var])) + 1) % locale.langs.length];
  },
  { check: (_w, def) => (def.locale ? undefined : "locale 이 있는 게임에서만 쓴다") },
);

export const systems: SystemRegistry = { language };
