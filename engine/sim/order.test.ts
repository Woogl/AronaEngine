// 시스템 실행 단계(조종 → 이동 → 자리 잡기 → 감지) 순서 검증 테스트
import assert from "node:assert/strict";
import { test } from "node:test";
import { system } from "./params.ts";
import { builtinSystems } from "./systems.ts";
import { validateDef } from "./validate.ts";
import type { GameDef, SystemRef } from "./types.ts";

const systems = { ...builtinSystems, rule: system({}, "테스트: 단계 없는 게임 규칙", () => {}) };
const def = (list: SystemRef[]): GameDef => ({
  id: "g",
  title: "g",
  description: "g",
  tickRate: 60,
  world: { width: 320, height: 96, background: "#000" },
  actions: {},
  vars: {},
  components: { hero: {}, coin: {}, lift: {}, rock: {} },
  prefabs: {
    hero: { components: { hero: {} }, collider: { w: 20, h: 28 }, children: [{ prefab: "hat" }] },
    hat: { components: {}, collider: { w: 4, h: 4 } },
    coin: { components: { coin: {} }, collider: { w: 8, h: 8 } },
    lift: { components: { lift: {} }, collider: { w: 64, h: 8 } },
    rock: { components: { rock: {} }, collider: { w: 8, h: 8 } },
  },
  initial: ["hero", "coin", "lift", "rock"].map((prefab) => ({ prefab, pos: { x: 50, y: 50 } })),
  systems: list,
});
const errors = (list: SystemRef[]) => validateDef(def(list), systems).join("\n");
const physics: SystemRef[] = [
  { use: "move", with: { tag: "lift" } },
  { use: "gravity", with: { tag: "hero", g: 1500 } },
  { use: "moveAndCollide", with: { tag: "hero", platforms: "lift" } },
  { use: "move", with: { tag: "rock" } },
  { use: "clampToWorld", with: { tag: "hero" } },
  { use: "followParent" },
  { use: "overlap", with: { a: "hero", b: "coin", event: "pickup" } },
  { use: "rule" },
];

test("단계 순서: 조종 → 이동 → 자리 잡기 → 감지 이면 통과, 단계 없는 시스템은 어디든", () => {
  assert.equal(errors(physics), "");
  assert.equal(errors([{ use: "rule" }, ...physics.slice(0, 3), { use: "rule" }, ...physics.slice(3)]), "");
});

test("단계 순서: 같은 프리팹을 다루는 시스템이 거꾸로면 거부 (흔한 실수들)", () => {
  // 겹침을 이동 앞에서 보면 이번 틱 이동을 놓친다
  assert.match(errors([physics[6], ...physics.slice(0, 6)]), /systems\[3\]: moveAndCollide 는 systems\[0\] overlap 앞에 둔다\. 프리팹 hero 를 moveAndCollide 는 move\(위치를 옮긴다\), overlap 는 sense\(.*\) 단계에서 다룬다/);
  // 중력을 이동 뒤에 두면 한 틱 늦게 떨어진다
  assert.match(errors([physics[0], physics[2], physics[1]]), /systems\[2\]: gravity 는 systems\[1\] moveAndCollide 앞에 둔다\. 프리팹 hero 를 gravity 는 steer/);
  // 자식은 부모가 다 움직이고 자리 잡은 뒤에 따라간다
  assert.match(errors([physics[5], ...physics.slice(0, 5)]), /systems\[3\]: moveAndCollide 는 systems\[0\] followParent 앞에 둔다\. 프리팹 hero 를 moveAndCollide 는 move\(.*\), followParent 는 sense/);
  assert.match(errors([...physics.slice(0, 4), physics[5], physics[4]]), /systems\[5\]: clampToWorld 는 systems\[4\] followParent 앞에 둔다\. 프리팹 hero 를 clampToWorld 는 place/);
  // 움직이는 발판은 그 위에 탄 엔티티를 옮기기 전에 움직인다
  assert.match(errors([physics[2], physics[0]]), /systems\[1\]: move 는 systems\[0\] moveAndCollide 앞에 둔다\. 프리팹 lift 를 move 는 move\(.*\), moveAndCollide 는 sense/);
});

test("단계 순서: 한 시스템이 여럿과 어긋나도 오류는 하나", () => {
  // overlap 을 맨 앞에 두면 move·gravity 뒤 시스템 여럿과 어긋나지만 늦게 적힌 쪽마다 하나씩만
  const errs = validateDef(def([physics[6], ...physics.slice(0, 6)]), systems).filter((e) => e.includes("앞에 둔다"));
  assert.equal(new Set(errs.map((e) => e.slice(0, e.indexOf(":")))).size, errs.length);
});

test("단계 순서: 다른 엔티티끼리는 순서가 자유", () => {
  // rock 은 lift·hero 와 다른 프리팹이라 move(rock) 이 감지 뒤에 와도 된다
  assert.equal(errors([...physics, { use: "move", with: { tag: "rock" } }].filter((_, i) => i !== 3)), "");
});
