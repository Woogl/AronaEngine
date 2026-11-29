// followPointer 모듈 테스트: 포인터 쪽으로 speed 만큼, action 을 누를 때만, pointer 설정 필요.
import assert from "node:assert/strict";
import { test } from "node:test";
import { entities } from "../../engine/sim/ecs.ts";
import { builtinSystems } from "../../engine/sim/systems.ts";
import type { GameDef } from "../../engine/sim/types.ts";
import { validateDef } from "../../engine/sim/validate.ts";
import { createState, step } from "../../engine/sim/world.ts";
import { systems as mod } from "./index.ts";

const systems = { ...builtinSystems, ...mod };
const def: GameDef = {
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

test("followPointer: 정의가 유효하고, pointer 설정이 없으면 거부한다", () => {
  assert.deepEqual(validateDef(def, systems), []);
  assert.match(validateDef({ ...def, pointer: undefined }, systems).join("\n"), /followPointer 는 game.json 에 "pointer": true 필요/);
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
