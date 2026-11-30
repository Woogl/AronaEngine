// followPointer 모듈 테스트: 포인터 쪽으로 speed 만큼, action 을 누를 때만(없으면 포인터가 움직일 때), pointer 설정 필요.
import assert from "node:assert/strict";
import { test } from "node:test";
import { withSystemComponents } from "../../engine/sim/components.ts";
import { core, entities } from "../../engine/sim/ecs.ts";
import { stageOf, system } from "../../engine/sim/params.ts";
import { builtinSystems } from "../../engine/sim/systems.ts";
import type { GameDef } from "../../engine/sim/types.ts";
import { validateDef } from "../../engine/sim/validate.ts";
import { createState, step } from "../../engine/sim/world.ts";
import { systems as mod } from "./index.ts";

const systems = { ...builtinSystems, ...mod };
const raw: GameDef = {
  id: "t",
  title: "t",
  description: "t",
  tickRate: 10,
  world: { width: 100, height: 100, background: "#000" },
  actions: { steer: { keys: [], mouse: ["left"] } },
  vars: {},
  pointer: true,
  components: { hero: {} },
  prefabs: { hero: { components: { hero: {} } } },
  initial: [{ prefab: "hero", pos: { x: 50, y: 50 } }],
  systems: [{ use: "followPointer", with: { tag: "hero", speed: 100, action: "steer" } }, { use: "move" }],
};
const def = withSystemComponents(raw, systems).def; // 조립처럼 chaser 를 넣는다

test("followPointer: 정의가 유효하고, pointer 설정이 없으면 거부한다", () => {
  assert.deepEqual(validateDef(def, systems), []);
  assert.match(validateDef({ ...def, pointer: undefined }, systems).join("\n"), /followPointer 는 game\.json\(또는 이 씬\)에 "pointer": true 필요/);
});

test("followPointer: action 을 누를 때만 포인터 쪽으로 speed*dt, 가까우면 그 자리에 멈춘다", () => {
  let s = step(def, systems, createState(def, 1), ["@50,10"]); // steer 를 안 누르면 무시
  assert.equal(entities(s)[0].pos.y, 50);
  s = step(def, systems, s, ["steer", "@50,10"]);
  assert.equal(entities(s)[0].pos.y, 40, "speed 100 * dt 0.1 = 10px 위로");
  s = step(def, systems, s, ["steer", "@50,35"]); // 5px 남음: 넘치지 않고 도착
  assert.equal(entities(s)[0].pos.y, 35);
});

test("followPointer: pawn 이 있는 엔티티는 그 플레이어의 포인터만 따라간다", () => {
  const d: GameDef = { ...def, players: { count: 2 }, prefabs: { hero: { components: { hero: {}, pawn: { player: 2 } } } } };
  assert.deepEqual(validateDef(d, systems), []);
  const s = step(d, systems, createState(d, 1), ["steer", "@50,10"]);
  assert.equal(entities(s)[0].pos.y, 50, "1번의 포인터는 듣지 않는다");
  assert.equal(entities(step(d, systems, s, ["2:steer", "2:@50,90"]))[0].pos.y, 60);
});

/** 키보드 이동 흉내: down 을 누르면 아래로 100px/s, 아니면 멈춤 (inputMove 처럼 followPointer 앞에서 속도를 정한다) */
const walk = system({}, "test", (ctx) => {
  for (const t of ctx.tables("hero")) {
    const c = core(t);
    for (let r = 0; r < t.ids.length; r++) (c.vx[r] = 0), (c.vy[r] = ctx.input.has("down") ? 100 : 0);
  }
}, { stages: stageOf("steer") });

test("followPointer: action 이 없으면 누르지 않아도 움직인 포인터를 닿을 때까지 따라가고, 포인터가 멈춰 있으면 다른 이동을 덮지 않는다", () => {
  const all = { ...systems, walk };
  const d = withSystemComponents({ ...raw, actions: { down: { keys: ["ArrowDown"] } }, systems: [{ use: "walk" }, { use: "followPointer", with: { tag: "hero", speed: 100 } }, { use: "move" }] }, all).def;
  assert.deepEqual(validateDef(d, all), []);
  let s = step(d, all, createState(d, 1), ["@50,25"]);
  assert.equal(entities(s)[0].pos.y, 40, "포인터가 나타나면 누르지 않아도 10px 위로");
  s = step(d, all, s, ["@50,25"]);
  assert.equal(entities(s)[0].pos.y, 30, "포인터가 멈춰도 닿을 때까지 따라간다");
  s = step(d, all, s, ["@50,25"]);
  assert.equal(entities(s)[0].pos.y, 25);
  s = step(d, all, s, ["down", "@50,25"]);
  assert.equal(entities(s)[0].pos.y, 35, "닿은 뒤 포인터가 그대로면 키보드로 움직인다");
  s = step(d, all, s, ["@50,26"]);
  assert.equal(entities(s)[0].pos.y, 26, "포인터가 다시 움직이면 따라간다");
});
