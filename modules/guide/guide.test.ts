// guide 모듈 테스트: 화살표는 tag 위 lift 에서 갈 곳 쪽을 보고, 거리·높이 차이 글을 쓰며, 갈 곳이 없으면 숨는다
import assert from "node:assert/strict";
import { test } from "node:test";
import { withSystemComponents } from "../../engine/sim/components.ts";
import { entities } from "../../engine/sim/ecs.ts";
import { builtinSystems } from "../../engine/sim/systems.ts";
import type { GameDef, State } from "../../engine/sim/types.ts";
import { validateDef } from "../../engine/sim/validate.ts";
import { createState, step } from "../../engine/sim/world.ts";
import { systems as mod } from "./index.ts";

const systems = { ...builtinSystems, ...mod };
const game = (goals: GameDef["initial"], more: Record<string, unknown> = {}): GameDef =>
  withSystemComponents(
    {
      id: "g",
      title: "g",
      description: "g",
      tickRate: 60,
      world: { width: 1000, height: 1000, background: "#000" },
      actions: {},
      vars: { meters: 0, rise: "" },
      components: { me: {}, arrow: {}, goal: {} },
      prefabs: {
        me: { components: { me: {}, height: { z: 10 } }, collider: { w: 10, h: 10 } },
        arrow: { components: { arrow: {}, height: {}, look: {} }, collider: { w: 0, h: 0 } },
        goal: { components: { goal: {}, height: { z: 110 } }, collider: { w: 10, h: 10 } },
      },
      initial: [{ prefab: "me", pos: { x: 100, y: 100 } }, { prefab: "arrow", pos: { x: 0, y: 0 } }, ...goals],
      systems: [{ use: "guide", with: { tag: "me", arrow: "arrow", goals: "goal", lift: 50, meter: 10, meters: "meters", rise: "rise", level: 5, above: "위로", below: "아래로", ...more } }],
    },
    systems,
  ).def;
const run = (def: GameDef) => {
  assert.deepEqual(validateDef(def, systems), []);
  return step(def, systems, createState(def, 1), []);
};
const arrow = (s: State) => entities(s).find((e) => "arrow" in e.components)!;

test("화살표는 tag 위 lift 에서 갈 곳 쪽을 보고, meters 는 바닥 거리 ÷ meter, rise 는 높이 차이가 level m 이상일 때만", () => {
  const s = run(game([{ prefab: "goal", pos: { x: 100, y: 400 } }]));
  const a = arrow(s);
  assert.deepEqual([a.pos.x, a.pos.y, a.components.height.z, a.components.look.angle, a.components.look.alpha], [100, 100, 60, 90, 1]);
  assert.equal(s.vars.meters, 30);
  assert.equal(s.vars.rise, "위로 10 m");
  assert.equal(run(game([{ prefab: "goal", pos: { x: 100, y: 400 } }], { level: 20 })).vars.rise, "", "level 미만이면 빈 글");
});

test("갈 곳이 없으면 화살표를 숨기고 거리는 0. rise 를 쓰는데 level 이 없으면 검증 오류", () => {
  const s = run(game([]));
  assert.equal(arrow(s).components.look.alpha, 0);
  assert.equal(s.vars.meters, 0);
  const bad = game([], { level: undefined });
  assert.ok(validateDef(bad, systems).some((e) => e.includes("level")));
});
