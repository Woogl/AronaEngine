// 게임 계약 테스트: 공통 계약 + Soft Landing 의 규칙 목록 (문장 하나에 테스트 하나)
import assert from "node:assert/strict";
import { test } from "node:test";
import { entities } from "../../engine/sim/ecs.ts";
import { runHeadless } from "../../engine/sim/headless.ts";
import type { State } from "../../engine/sim/types.ts";
import { gameContract } from "../../engine/test/contract.ts";
import { scenario } from "../../engine/test/scenario.ts";
import { solver } from "./bots.ts";
import { V } from "./components.gen.ts";
import * as game from "./index.ts";

const { def, systems } = game;

gameContract(game, { bot: "solver" });

/** 그 씬에서 시작한 판 (물리가 자리 잡을 때까지 기다린 뒤) */
const at = (scene: string) => scenario({ def: { ...def, startScene: scene }, systems }).wait(40);
const count = (s: State, prefab: string) => entities(s).filter((e) => e.prefab === prefab).length;
const where = (s: State, prefab: string, nth = 0) => entities(s).filter((e) => e.prefab === prefab)[nth];
/** 그 프리팹의 nth 번째 엔티티 자리를 누르는 입력 */
const poke = (s: State, prefab: string, nth = 0) => ["tap", `@${Math.round(where(s, prefab, nth).pos.x)},${Math.round(where(s, prefab, nth).pos.y)}`];

test("나무 블록을 누르면 사라지고 누른 횟수가 는다", () => {
  const sc = at("level1");
  sc.hold(poke(sc.state, "wood_sq"), 1);
  assert.equal(count(sc.state, "wood_sq"), 2);
  assert.equal(sc.state.vars[V.taps], 1);
  assert.ok(sc.events.some((e) => e.type === "pop"));
});

test("방향키로 조준 고리를 옮기고 select 로 그 자리의 블록을 누른다 (마우스 없이)", () => {
  const sc = at("level1");
  const ring = () => where(sc.state, "cursor").pos, box = where(sc.state, "wood_sq").pos;
  sc.within(300, () => ring().y >= box.y, "고리를 상자 높이까지 내린다", "down");
  sc.hold("left", 30).within(300, () => ring().x >= box.x, "왼쪽으로 뺐다가 다시 상자 위로 옮긴다", "right");
  sc.tap("select");
  assert.equal(sc.state.vars[V.taps], 1);
  assert.equal(count(sc.state, "wood_sq"), 2);
});

test("돌·쇠·유리·외계인은 눌러도 그대로다", () => {
  const sc = at("level5");
  for (const prefab of ["stone_sq", "glass_plank", "metal_tall", "alien_beige", "pad"]) sc.hold(poke(sc.state, prefab), 1).wait(1);
  assert.equal(sc.state.vars[V.taps], 0);
  for (const prefab of ["stone_sq", "glass_plank", "alien_beige"]) assert.equal(count(sc.state, prefab), 1, prefab);
});

test("폭약을 누르면 터져 사라지고 둘레의 것을 밀어낸다", () => {
  const sc = at("level4");
  const before = where(sc.state, "alien_yellow").pos.x;
  sc.hold(poke(sc.state, "tnt_sq"), 1).wait(20);
  assert.equal(count(sc.state, "tnt_sq"), 0);
  assert.ok(sc.events.some((e) => e.type === "boom"));
  assert.ok(where(sc.state, "alien_yellow").pos.x > before + 60, `외계인 x ${where(sc.state, "alien_yellow").pos.x}`);
});

test("유리는 세게 부딪히면 깨진다", () => {
  const sc = at("level5");
  sc.hold(poke(sc.state, "wood_post"), 1).within(90, (s) => count(s, "glass_plank") === 0, "돌이 떨어져 유리가 깨진다");
  assert.ok(sc.events.some((e) => e.type === "shatter"));
});

test("외계인이 초록 발판에 가만히 서면 착륙하고 다음 스테이지로 간다", () => {
  const sc = at("level2");
  sc.hold(poke(sc.state, "wood_plank"), 1)
    .within(200, (_s, ev) => ev.some((e) => e.type === "landed"), "발판에 내려앉아 착륙")
    .within(200, (s) => s.scene === "level3", "다음 스테이지로");
});

test("외계인이 땅에 닿으면 실패하고 그 스테이지를 다시 한다", () => {
  const sc = at("level2");
  sc.hold(poke(sc.state, "wood_post"), 1)
    .within(300, (_s, ev) => ev.some((e) => e.type === "fell"), "기둥을 빼면 굴러떨어져 실패")
    .within(200, (s) => s.scene === "level2" && s.vars[V.phase] === 0 && s.vars[V.taps] === 0 && count(s, "wood_post") === 2, "같은 스테이지를 처음부터");
});

test("목표 횟수 안에 풀면 별 셋, 더 누를 때마다 하나씩 줄어든다 (적어도 하나)", () => {
  const sc = at("level1");
  sc.hold(poke(sc.state, "wood_sq", 2), 1).wait(10); // 옆에 놓인 상관없는 상자: 한 번 낭비
  sc.hold(poke(sc.state, "wood_sq"), 1).wait(60);
  sc.hold(poke(sc.state, "wood_sq"), 1).within(200, (_s, ev) => ev.some((e) => e.type === "landed"), "착륙");
  assert.equal(sc.state.vars[V.taps], 3);
  assert.equal(sc.state.vars[V.stars], 2);
});

test("retry 를 누르면 그 스테이지를 처음부터 다시 한다", () => {
  const sc = at("level1");
  sc.hold(poke(sc.state, "wood_sq"), 1).wait(5);
  assert.equal(count(sc.state, "wood_sq"), 2);
  sc.tap("retry");
  assert.ok(sc.state.scene === "level1" && sc.state.vars[V.taps] === 0 && count(sc.state, "wood_sq") === 3);
});

test("착륙한 뒤에는 retry 가 듣지 않는다 (별을 두 번 세지 않는다)", () => {
  const sc = at("level1");
  sc.hold(poke(sc.state, "wood_sq"), 1).wait(60);
  sc.hold(poke(sc.state, "wood_sq"), 1).within(200, (_s, ev) => ev.some((e) => e.type === "landed"), "착륙");
  const total = Number(sc.state.vars[V.total]);
  sc.tap("retry");
  assert.ok(sc.state.scene === "level1" && sc.state.vars[V.total] === total && count(sc.state, "wood_sq") === 1);
});

test("풀이 봇이 다섯 스테이지를 모두 별 셋으로 깬다", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: 60 * 90, policy: solver });
  assert.equal(r.status, "won");
  assert.equal(r.final.vars[V.total], 15);
});
