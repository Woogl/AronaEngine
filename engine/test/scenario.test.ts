// 시나리오 도우미 테스트: 입력이 틱 순서대로 들어가고, within 은 조건이 참이 되는 틱에서 멈추며, 안 되면 이유와 함께 실패한다.
import assert from "node:assert/strict";
import { test } from "node:test";
import { runHeadless } from "../sim/headless.ts";
import { system } from "../sim/params.ts";
import { builtinSystems } from "../sim/systems.ts";
import { validateDef } from "../sim/validate.ts";
import { scenario } from "./scenario.ts";
import type { GameDef, SystemRegistry } from "../sim/types.ts";

// go 를 누르고 있는 틱마다 n 이 1 오르고, n 이 3 이 되면 "three" 이벤트, win 을 누르면 승리
const systems: SystemRegistry = {
  ...builtinSystems,
  rule: system({}, "테스트 규칙", (ctx) => {
    if (ctx.input.has("go")) ctx.game.vars.n = Number(ctx.game.vars.n) + 1;
    if (ctx.game.vars.n === 3 && ctx.input.has("go")) ctx.emit("three");
    if (ctx.pressed.has("win")) ctx.game.status = "won";
  }),
};
const def: GameDef = {
  id: "t",
  title: "t",
  description: "t",
  tickRate: 10,
  world: { width: 100, height: 100, background: "#123" },
  view: { width: 100, height: 100 },
  actions: { go: { keys: ["g"] }, win: { keys: ["w"] } },
  vars: { n: 0 },
  components: {},
  prefabs: {},
  initial: [],
  systems: [{ use: "rule" }],
  hud: [],
};
const game = { def, systems };

test("시나리오 테스트용 정의가 유효하다", () => assert.deepEqual(validateDef(def, systems), []));

test("hold·tap·wait 는 runHeadless 에 같은 입력을 준 것과 같은 State 를 낸다", () => {
  const s = scenario(game).hold("go", 2).wait(3).tap("go");
  assert.equal(s.state.tick, 7);
  assert.equal(s.state.vars.n, 3);
  assert.deepEqual(s.replay.inputs, [["go"], ["go"], [], [], [], ["go"], []]);
  const r = runHeadless(def, systems, { seed: 1, maxTicks: 7, inputs: s.replay.inputs });
  assert.equal(r.vars.n, 3);
  assert.deepEqual(s.events.map((e) => e.type), ["three"]);
});

test("within 은 조건이 참이 된 틱에서 멈추고, 안 되면 무엇이 안 됐는지와 상태를 알린다", () => {
  const s = scenario(game).within(10, (_, ev) => ev.some((e) => e.type === "three"), "go 를 누르고 있으면 3틱째에 three", "go");
  assert.equal(s.state.tick, 3);
  assert.throws(() => s.fork().within(5, (st) => Number(st.vars.n) > 3, "아무것도 안 누르면 n 이 오르지 않는다"), /시나리오 실패: 아무것도 안 누르면 .*틱 3~8, 5틱 안에 안 됨/);
  assert.equal(s.state.tick, 3, "fork 로 갈라 시험해도 원래 시나리오는 그대로");
  assert.throws(() => s.fork().within(5, (st) => st.vars.n === 3, "이미 참인 조건"), /이미 참이라/);
});

test("판이 끝난 뒤에는 틱이 멈추고 지난 이벤트를 다시 세지 않는다", () => {
  const s = scenario(game).hold("go", 3).tap("win").wait(5);
  assert.equal(s.state.status, "won");
  assert.deepEqual(s.events.map((e) => e.type), ["three"]);
});
