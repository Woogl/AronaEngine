// 기능 모듈 shop: 대화창의 가게 선택지로 돈 변수를 치르고 물건 변수를 늘린다.
import { arr, emits, entry, num, obj, opt, ref, system } from "../../engine/sim/params.ts";
import type { SystemRegistry } from "../../engine/sim/types.ts";
import { numVar } from "../../engine/sim/vars.ts";

const shop = system(
  {
    shop: entry("dialogues"),
    money: ref("numberVar"),
    wares: arr(obj({ price: num(), gives: ref("numberVar"), amount: num(), once: opt(ref("numberVar")) })),
    thanks: entry("dialogues"),
    poor: entry("dialogues"),
    sold: opt(entry("dialogues")),
    bye: entry("dialogues"),
    choice: ref("event"),
    buyEvent: emits(),
  },
  "shop 대사의 i 번째 선택지면 wares[i]: once 가 참이면 sold, 돈이 모자라면 poor, 아니면 사고(once=1) buyEvent·thanks. 그 밖은 bye",
  (ctx, p) => {
    const g = ctx.game.vars;
    const say = (box: number, id: string) => (ctx.setField(box, "dialogue.id", id), ctx.setField(box, "dialogue.line", 0));
    for (const { a } of ctx.events(p.choice)) {
      const box = ctx.get(a);
      if (!box || box.components.dialogue?.id !== p.shop) continue;
      const w = p.wares[Number(box.components.dialogue.choice)];
      if (!w) say(a, p.bye);
      else if (w.once && g[w.once]) say(a, p.sold ?? p.bye);
      else if (numVar(g, p.money) < w.price) say(a, p.poor);
      else {
        g[p.money] = numVar(g, p.money) - w.price;
        g[w.gives] = numVar(g, w.gives) + w.amount;
        if (w.once) g[w.once] = 1;
        ctx.emit(p.buyEvent, a);
        say(a, p.thanks);
      }
    }
  },
);

export const systems: SystemRegistry = { shop };
