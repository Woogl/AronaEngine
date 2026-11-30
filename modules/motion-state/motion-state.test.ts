// motionState 모듈 테스트: 속도·onGround 에 따라 motion.state 와 facing 이 정해지고 animate 가 그림으로 잇는다
import assert from "node:assert/strict";
import { test } from "node:test";
import { core, entities } from "../../engine/sim/ecs.ts";
import { num, system } from "../../engine/sim/params.ts";
import { builtinSystems } from "../../engine/sim/systems.ts";
import type { GameDef } from "../../engine/sim/types.ts";
import { validateDef } from "../../engine/sim/validate.ts";
import { withSystemComponents } from "../../engine/sim/components.ts";
import { createState, step } from "../../engine/sim/world.ts";
import { systems as mod } from "./index.ts";

const systems = {
  ...builtinSystems,
  ...mod,
  push: system({ vx: num(), vy: num() }, "테스트: hero 속도를 정한다", (ctx, p) => {
    for (const t of ctx.tables("hero")) for (let r = 0; r < t.ids.length; r++) [core(t).vx[r], core(t).vy[r]] = [p.vx, p.vy];
  }),
};
const px = { pixels: ["a"], palette: { a: "#f00" } };
const def = (vx: number, vy: number, extra: Record<string, unknown> = {}): GameDef => ({
  id: "g",
  title: "g",
  description: "g",
  tickRate: 60,
  world: { width: 320, height: 96, background: "#000" },
  actions: {},
  vars: {},
  sprites: { stand: px, walk: px, down: px },
  animations: { up: { frames: ["stand", "down"], frameMs: 100 } }, // 애니메이션만 바뀐 틱부터 다시 돈다 (animStart)
  components: { hero: {} },
  prefabs: { hero: { components: { hero: {}, fsm: { state: "boss" } }, collider: { w: 20, h: 28 }, sprite: "stand", facing: 1 } },
  initial: [{ prefab: "hero", pos: { x: 160, y: 50 } }],
  tilemap: { tileSize: 32, legend: { "#": { solid: true } }, rows: ["..........", "..........", "##########"] },
  systems: [
    { use: "push", with: { vx, vy } },
    { use: "moveAndCollide", with: { tag: "hero" } },
    { use: "motionState", with: { tag: "hero", minSpeed: 20, ...extra } },
    { use: "animate", with: { tag: "hero", state: "motion.state", pictures: { idle: "stand", run: "walk", jump: "up", fall: "down" } } },
  ],
});
const after = (raw: GameDef, ticks = 1) => {
  const d = withSystemComponents(raw, systems).def;
  assert.deepEqual(validateDef(d, systems), []);
  let s = createState(d, 1);
  for (let i = 0; i < ticks; i++) s = step(d, systems, s, []);
  const e = entities(s)[0];
  return { state: e.components.motion.state, sprite: e.sprite, facing: e.facing, animStart: e.animStart, events: s.events.map((x) => x.type), fsm: e.components.fsm.state };
};

test("motionState: 땅에서는 가로 속도로 idle·run, 느리면 facing 을 바꾸지 않는다", () => {
  // y 50 → 바닥(윗면 64)에 서려면 아래로 눌러 착지시킨다
  assert.deepEqual(after(def(0, 60), 30), { state: "idle", sprite: "stand", facing: 1, animStart: undefined, events: [], fsm: "boss" });
  const left = after(def(-60, 60), 30);
  assert.deepEqual([left.state, left.sprite, left.facing], ["run", "walk", -1]);
  assert.equal(after(def(-10, 60), 30).facing, 1, "minSpeed 보다 느리면 보는 방향 그대로");
});

test("motionState: 공중에서는 올라가면 jump, 내려가면 fall. 상태가 바뀐 틱에 새 그림, 게임의 fsm 은 건드리지 않는다", () => {
  const up = after(def(60, -30));
  assert.deepEqual(up, { state: "jump", sprite: "up", facing: 1, animStart: 0, events: [], fsm: "boss" });
  assert.equal(after(def(60, -30), 2).animStart, 0, "같은 상태면 그림을 처음부터 다시 돌리지 않는다");
  const high = def(0, 30);
  high.initial[0].pos = { x: 160, y: 20 }; // 바닥에서 떨어진 높이에서
  assert.equal(after(high).state, "fall");
});

test("motionState air: false 면 공중이어도 idle·run 만 (중력 없는 게임)", () => {
  assert.equal(after(def(60, -30, { air: false })).state, "run");
  assert.equal(after(def(0, -30, { air: false })).state, "idle");
});

test("animate: pictures 에 없는 값이면 그림을 그대로 둔다", () => {
  const d = def(60, -30);
  d.systems[3] = { use: "animate", with: { tag: "hero", state: "motion.state", pictures: { run: "walk" } } };
  assert.deepEqual([after(d).state, after(d).sprite], ["jump", "stand"]);
});
