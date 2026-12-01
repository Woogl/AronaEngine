// invite 모듈 테스트: action 을 새로 누른 틱에만 event 를 낸다
import assert from "node:assert/strict";
import { test } from "node:test";
import { builtinSystems } from "../../engine/sim/systems.ts";
import type { GameDef } from "../../engine/sim/types.ts";
import { validateDef } from "../../engine/sim/validate.ts";
import { createState, step } from "../../engine/sim/world.ts";
import { systems as mod } from "./index.ts";

const def: GameDef = {
  id: "g",
  title: "g",
  description: "g",
  tickRate: 10,
  world: { width: 100, height: 100, background: "#000" },
  actions: { online: { keys: ["o"] } },
  vars: {},
  components: {},
  prefabs: {},
  initial: [],
  systems: [{ use: "invite", with: { action: "online", event: "online" } }],
};
const systems = { ...builtinSystems, ...mod };

test("invite: action 을 새로 누른 틱에만 event", () => {
  assert.deepEqual(validateDef(def, systems), []);
  let s = createState(def, 1);
  const events: string[][] = [];
  for (const input of [["online"], ["online"], [], ["online"]]) {
    s = step(def, systems, s, input);
    events.push(s.events.map((e) => e.type));
  }
  assert.deepEqual(events, [["online"], [], [], ["online"]]);
});
