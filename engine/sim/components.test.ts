// 안 쓰이는 컴포넌트 찾기 (unusedComponents)
import assert from "node:assert/strict";
import { test } from "node:test";
import { unusedComponents } from "./components.ts";
import { num, system } from "./params.ts";
import { builtinSystems } from "./systems.ts";
import type { GameDef } from "./types.ts";

const systems = { ...builtinSystems, own: system({}, "테스트: 전용 컴포넌트를 가진 시스템", () => {}, { components: { memo: { fields: { n: 0 }, doc: "테스트" } } }), rule: system({ n: num() }, "테스트", () => {}) };
const def: GameDef = {
  id: "g",
  title: "g",
  description: "g",
  tickRate: 60,
  world: { width: 100, height: 100, background: "#000" },
  actions: {},
  vars: {},
  components: { hero: {}, coin: {}, health: { hp: 3 }, ghost: {}, idle: {}, late: {}, player: {}, memo: { n: 0 } },
  prefabs: {
    hero: { components: { hero: {}, health: {}, idle: {}, player: {}, memo: {} }, collider: { w: 4, h: 4 } },
    coin: { components: { coin: {} }, collider: { w: 4, h: 4 } },
  },
  initial: [],
  camera: { follow: "hero" },
  systems: [{ use: "move", with: { tag: ["coin", "health"] } }, { use: "own" }],
};

test("unusedComponents: 프리팹에 없거나 아무도 읽지 않는 컴포넌트를 알린다", () => {
  assert.deepEqual(unusedComponents(def, systems, "ctx.addComponent(id, C.late);"), [
    "components.ghost: 어느 프리팹에도 붙지 않고 게임 코드도 쓰지 않는다 (지운다)",
    "components.idle: 프리팹에 붙어 있지만 어느 시스템 파라미터·게임 코드도 읽지 않는다 (지우거나, 읽는 시스템의 with 에 적는다)",
  ]);
});

test("unusedComponents: 시스템 with·다른 정의 값·게임 코드(C·F)·시스템 전용·player 는 쓰이는 것", () => {
  assert.deepEqual(unusedComponents(def, systems, "for (const t of ctx.tables(C.ghost)) numCol(t, F.idle.n); C.late"), []);
});

test("unusedComponents: 문자열로 쓴 이름도 쓰이는 것, 이름이 앞부분만 같은 상수는 아니다", () => {
  assert.deepEqual(unusedComponents(def, systems, 'ctx.addComponent(id, "ghost"); ctx.setField(id, "idle.n", 1); C.late'), []);
  assert.equal(unusedComponents(def, systems, "C.later; C.ghostly; F.idler.n").length, 3);
});
