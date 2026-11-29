// healthBar 모듈 테스트: 막대 너비 = 부모 체력 비율 (max 필드 또는 프리팹 처음 값), 왼쪽 끝 고정
import assert from "node:assert/strict";
import { test } from "node:test";
import { withSystemComponents } from "../../engine/sim/components.ts";
import { entities, numCol } from "../../engine/sim/ecs.ts";
import { builtinSystems } from "../../engine/sim/systems.ts";
import type { GameDef, State } from "../../engine/sim/types.ts";
import { validateDef } from "../../engine/sim/validate.ts";
import { createState, step } from "../../engine/sim/world.ts";
import { systems as mod } from "./index.ts";

const raw = (max: boolean): GameDef => ({
  id: "g",
  title: "g",
  description: "g",
  tickRate: 60,
  world: { width: 400, height: 200, background: "#000" },
  actions: {},
  vars: {},
  components: { mob: { hp: 0, top: 0 } },
  prefabs: {
    mob: { components: { mob: { hp: 40, top: 40 } }, collider: { w: 20, h: 20 }, children: [{ prefab: "fill", offset: { x: 0, y: -20 } }] },
    fill: { components: { meter: { w: 30 } }, collider: { w: 30, h: 4 } },
  },
  initial: [{ prefab: "mob", pos: { x: 100, y: 100 } }],
  systems: [{ use: "healthBar", with: { of: "mob.hp", ...(max ? { max: "mob.top" } : {}) } }, { use: "followParent" }],
});
const systems = { ...builtinSystems, ...mod };
const def = (max: boolean) => withSystemComponents(raw(max), systems).def;
const bar = (s: State) => entities(s).find((e) => "meter" in e.components)!;
const mob = (s: State) => entities(s).find((e) => "mob" in e.components)!;
const setMob = (s: State, field: string, v: number) => {
  const e = mob(s);
  const t = s.ecs.tables.find((t) => t.ids.includes(e.id))!;
  numCol(t, `mob.${field}`)![t.ids.indexOf(e.id)] = v;
};

test("정의가 유효하다", () => {
  assert.deepEqual(validateDef(def(false), systems), []);
  assert.deepEqual(validateDef(def(true), systems), []);
});

test("max 가 없으면 프리팹에 적힌 처음 체력이 최대: 반이면 반 너비, 왼쪽 끝은 그대로", () => {
  let s = step(def(false), systems, createState(def(false), 1), []);
  assert.equal(bar(s).collider.w, 30);
  const left = bar(s).pos.x - 15;
  setMob(s, "hp", 20);
  s = step(def(false), systems, s, []);
  assert.equal(bar(s).collider.w, 15);
  assert.ok(Math.abs(bar(s).pos.x - 7.5 - left) < 1e-9, "왼쪽 끝 고정");
  setMob(s, "hp", -5);
  s = step(def(false), systems, s, []);
  assert.equal(bar(s).collider.w, 0, "0 아래는 0");
});

test("max 필드를 주면 그 값이 최대다 (프리팹보다 커진 체력)", () => {
  let s = createState(def(true), 1);
  setMob(s, "top", 80);
  s = step(def(true), systems, s, []);
  assert.equal(bar(s).collider.w, 15, "40/80");
  setMob(s, "top", 20);
  s = step(def(true), systems, s, []);
  assert.equal(bar(s).collider.w, 30, "최대보다 많아도 가득 찬 너비에서 멈춘다");
  setMob(s, "top", 0);
  s = step(def(true), systems, s, []);
  assert.equal(bar(s).collider.w, 30, "최대가 0 이면 가득 찬 너비");
});
