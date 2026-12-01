// 월드 QA 지켜보기: 못 움직이면 stuck 을 한 번, 월드 밖으로 나가면 outside 를 한 번 내고, 지나간 칸 지도를 만든다.
import assert from "node:assert/strict";
import { test } from "node:test";
import { withSystemComponents } from "../engine/sim/components.ts";
import { runHeadless } from "../engine/sim/headless.ts";
import { builtinSystems } from "../engine/sim/systems.ts";
import type { GameDef } from "../engine/sim/types.ts";
import { validateDef } from "../engine/sim/validate.ts";
import { qaWatch } from "./qa.ts";

const CELL = 100, RATE = 60;
/** 400×200 월드에 player 하나 (vx 초당 px) */
const game = (vx: number): GameDef =>
  withSystemComponents(
    {
      id: "g",
      title: "g",
      description: "g",
      tickRate: RATE,
      world: { width: 400, height: 200, background: "#000" },
      actions: {},
      vars: {},
      components: { player: {} },
      prefabs: { hero: { components: { player: {} }, collider: { w: 10, h: 10 } } },
      initial: [{ prefab: "hero", pos: { x: 50, y: 50 }, vel: { x: vx } }],
      systems: [{ use: "move", with: { tag: "player" } }],
    },
    builtinSystems,
  ).def;
const qa = (vx: number, seconds: number) => {
  const def = game(vx);
  assert.deepEqual(validateDef(def, builtinSystems), []);
  const watch = qaWatch(def, { cell: CELL, stuckSeconds: 1, budgetMs: 1000 });
  runHeadless(def, builtinSystems, { seed: 1, maxTicks: seconds * RATE, onTick: watch.onTick });
  return watch.report();
};

test("월드 QA: stuckSeconds 넘게 한 칸도 못 움직이면 그 자리를 stuck 으로 한 번만 낸다", () => {
  const r = qa(0, 3);
  assert.deepEqual(r.findings.map((f) => [f.kind, f.x, f.y]), [["stuck", 50, 50]]);
  assert.deepEqual(r.map, ["#...", "...."]);
  assert.equal(r.coverage, 1 / 8);
});

test("월드 QA: 계속 움직이면 stuck 이 없고, 지나간 칸을 지도에 남기며, 월드 밖으로 나가면 outside 를 한 번 낸다", () => {
  const r = qa(120, 5);
  assert.deepEqual(r.findings.map((f) => f.kind), ["outside"]);
  assert.ok(r.findings[0].x > 400 + CELL, "월드 오른쪽 끝에서 한 칸 넘게 나간 자리");
  assert.deepEqual(r.map, ["####", "...."]);
  assert.equal(r.coverage, 4 / 8);
  assert.ok(r.msPerTick >= 0 && r.worstMs >= r.msPerTick);
});
