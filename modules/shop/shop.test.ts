// shop 모듈 테스트: 가게 대사의 선택지로 사기·돈 모자람·한 번만 파는 물건·그만두기, 다른 대사의 선택지는 무시.
import assert from "node:assert/strict";
import { test } from "node:test";
import { entities } from "../../engine/sim/ecs.ts";
import { emits, system } from "../../engine/sim/params.ts";
import { builtinSystems } from "../../engine/sim/systems.ts";
import type { GameDef, State, SystemRegistry, Vars } from "../../engine/sim/types.ts";
import { createState, step } from "../../engine/sim/world.ts";
import { systems as mod } from "./index.ts";

const systems: SystemRegistry = {
  ...builtinSystems,
  ...mod,
  // dialogue 모듈 대신: c<i> 를 누르면 대화창을 처음 대사(home)로 되돌리고 choice 를 i 로 해서 chose(대화창) 를 낸다
  pick: system({ chose: emits() }, "테스트: c<i> 로 i 번째 선택지를 고른다", (ctx, p) => {
    for (const { t, row } of ctx.rows("dialogue")) {
      const id = t.ids[row], home = String(ctx.get(id)?.components.dialogue.home);
      for (let i = 0; i < 4; i++)
        if (ctx.pressed.has(`c${i}`)) {
          ctx.setField(id, "dialogue.id", home);
          ctx.setField(id, "dialogue.choice", i);
          ctx.emit(p.chose, id);
        }
    }
  }),
};

const def = (id = "shop"): GameDef => ({
  id: "t",
  title: "t",
  description: "t",
  tickRate: 10,
  world: { width: 400, height: 300, background: "#000" },
  actions: { c0: { keys: [] }, c1: { keys: [] }, c2: { keys: [] }, c3: { keys: [] } },
  vars: { coins: 50, salves: 0, maxHp: 3, bought: 0 },
  components: { dialogue: { id: "", line: 0, choice: -1, home: "" } },
  prefabs: { box: { collider: { w: 300, h: 80 }, color: "#111", components: { dialogue: { id, home: id } } } },
  initial: [{ prefab: "box", pos: { x: 200, y: 240 } }],
  systems: [
    { use: "pick", with: { chose: "chose" } },
    {
      use: "shop",
      with: {
        shop: "shop",
        money: "coins",
        wares: [{ price: 12, gives: "salves", amount: 2 }, { price: 30, gives: "maxHp", amount: 1, once: "bought" }, { price: 99, gives: "salves", amount: 1 }],
        thanks: "thanks",
        poor: "poor",
        sold: "sold",
        bye: "bye",
        choice: "chose",
        buyEvent: "buy",
      },
    },
  ],
});

/** 차례로 고른다. 결과: 각 고름 뒤의 대사와 buy 이벤트 수, 마지막 변수 */
function run(picks: number[], d = def()): { said: string[]; buys: number; vars: Vars } {
  let s: State = createState(d, 1);
  const said: string[] = [];
  let buys = 0;
  for (const i of picks) {
    s = step(d, systems, s, [`c${i}`]);
    buys += s.events.filter((e) => e.type === "buy").length;
    s = step(d, systems, s, []); // 다음 고름이 새로 누르기가 되게 뗀다
    said.push(String(entities(s).find((e) => e.prefab === "box")?.components.dialogue.id));
  }
  return { said, buys, vars: s.vars };
}

test("shop: 돈으로 사면 gives 가 amount 만큼, 모자라면 poor, 한 번만 파는 것은 두 번째에 sold, 마지막 다음은 bye", () => {
  const r = run([0, 1, 1, 2, 3]);
  assert.deepEqual(r.said, ["thanks", "thanks", "sold", "poor", "bye"]);
  assert.equal(r.buys, 2);
  assert.deepEqual([r.vars.coins, r.vars.salves, r.vars.maxHp, r.vars.bought], [8, 2, 4, 1]);
});

test("shop: 돈이 모자라면 아무것도 바뀌지 않는다", () => {
  const d = def();
  d.vars.coins = 5;
  const r = run([0], d);
  assert.deepEqual(r.said, ["poor"]);
  assert.deepEqual([r.vars.coins, r.vars.salves, r.buys], [5, 0, 0]);
});

test("shop: 가게가 아닌 대사의 선택지는 건드리지 않는다", () => {
  const r = run([0], def("elder"));
  assert.deepEqual(r.said, ["elder"]);
  assert.deepEqual([r.vars.coins, r.vars.salves], [50, 0]);
});
