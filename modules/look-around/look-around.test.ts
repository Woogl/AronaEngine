// lookAround 모듈 테스트: 마우스 시점·돌기 액션이 yaw·pitch 변수를 돌리고 pitch 는 한계에서 멈춘다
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
  mouseLook: true,
  actions: { turnl: { keys: ["q"] }, turnr: { keys: ["e"] } },
  vars: { yaw: 350, pitch: 0 },
  components: {},
  prefabs: {},
  initial: [],
  systems: [{ use: "lookAround", with: { yaw: "yaw", pitch: "pitch", sens: 0.5, turn: 100, left: "turnl", right: "turnr", pitchMax: 60 } }],
};
const systems = { ...builtinSystems, ...mod };

test("lookAround: 마우스를 민 px × sens 만큼 yaw·pitch 가 돌고, yaw 는 0~360 으로 감기고, pitch 는 ±pitchMax 에서 멈춘다", () => {
  assert.deepEqual(validateDef(def, systems), []);
  let s = step(def, systems, createState(def, 1), ["^40,20"]);
  assert.deepEqual([s.vars.yaw, s.vars.pitch], [10, 10]);
  s = step(def, systems, s, ["^0,400"]);
  assert.equal(s.vars.pitch, 60);
});

test("lookAround: left·right 액션을 누르고 있으면 초당 turn 도 돈다", () => {
  let s = createState(def, 1);
  for (let i = 0; i < 10; i++) s = step(def, systems, s, ["turnr"]);
  assert.ok(Math.abs(Number(s.vars.yaw) - 90) < 1e-9, `1초에 100도 (${s.vars.yaw})`);
  s = step(def, systems, s, ["turnl"]);
  assert.ok(Math.abs(Number(s.vars.yaw) - 80) < 1e-9);
});
