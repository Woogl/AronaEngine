// 게임 계약 테스트: 공통 계약 + Soft Landing 의 규칙 목록 (문장 하나에 테스트 하나)
import assert from "node:assert/strict";
import { test } from "node:test";
import { entities } from "../../../engine/sim/ecs.ts";
import { runHeadless } from "../../../engine/sim/headless.ts";
import type { State } from "../../../engine/sim/types.ts";
import { gameContract } from "../../../engine/test/contract.ts";
import { type Scenario, scenario } from "../../../engine/test/scenario.ts";
import { solver, swipeAt } from "./bots.ts";
import { V } from "./components.gen.ts";
import * as game from "./index.ts";

const { def, systems } = game;

gameContract(game, { bot: "solver" });

/** 그 씬에서 시작한 판 (물리가 자리 잡을 때까지 기다린 뒤) */
const at = (scene: string) => scenario({ def: { ...def, startScene: scene }, systems }).wait(40);
const count = (s: State, prefab: string) => entities(s).filter((e) => e.prefab === prefab).length;
const where = (s: State, prefab: string, nth = 0) => entities(s).filter((e) => e.prefab === prefab)[nth];
/** 그 프리팹의 nth 번째 엔티티를 가로로 긋는다 (두 틱) */
const slash = (sc: Scenario, prefab: string, nth = 0) => {
  const { x, y } = where(sc.state, prefab, nth).pos;
  return sc.hold(swipeAt(x, y, 0), 1).hold(swipeAt(x, y, 1), 1);
};

test("나무 블록을 그어 지나가면 베어져 사라지고 벤 횟수가 는다", () => {
  const sc = slash(at("level1"), "wood_sq");
  assert.equal(count(sc.state, "wood_sq"), 2);
  assert.equal(sc.state.vars[V.cuts], 1);
  assert.ok(sc.events.some((e) => e.type === "pop"));
});

test("누르기만 하거나 천천히 끌면 베지 않는다 (빠르게 그어야 벤다)", () => {
  const sc = at("level1");
  const pos = where(sc.state, "wood_sq").pos, x = Math.round(pos.x), y = Math.round(pos.y);
  sc.hold(["tap", `@${x},${y}`], 20).wait(1);
  for (let i = -20; i <= 20; i += 2) sc.hold(["tap", `@${x + i},${y}`], 1); // 한 틱에 2px: 칼날이 지나가도 베지 않는다
  assert.equal(count(sc.state, "wood_sq"), 3);
  assert.equal(sc.state.vars[V.cuts], 0);
});

test("한 번 긋는 선에 걸린 것은 모두 베어지고, 벤 것마다 횟수가 는다", () => {
  const sc = at("level1");
  const low = where(sc.state, "wood_sq", 0).pos, top = where(sc.state, "wood_sq", 1).pos;
  sc.hold(["tap", `@${Math.round(top.x)},${Math.round(top.y - 60)}`], 1).hold(["tap", `@${Math.round(low.x)},${Math.round(low.y + 10)}`], 1).wait(1);
  assert.equal(count(sc.state, "wood_sq"), 1, "세로로 그어 쌓인 두 상자를 함께 벤다");
  assert.equal(sc.state.vars[V.cuts], 2);
});

test("긋는 자리에 칼날 잔상이 잠깐 남는다", () => {
  const sc = at("level1");
  sc.hold(["tap", "@100,200"], 1).hold(["tap", "@300,200"], 1);
  assert.ok(count(sc.state, "slash") >= 10, `잔상 ${count(sc.state, "slash")}`);
  sc.wait(20);
  assert.equal(count(sc.state, "slash"), 0);
});

test("방향키로 조준 고리를 옮기고 select 로 그 자리의 블록을 누른다 (마우스 없이)", () => {
  const sc = at("level1");
  const ring = () => where(sc.state, "cursor").pos, box = where(sc.state, "wood_sq").pos;
  sc.within(300, () => ring().y >= box.y, "고리를 상자 높이까지 내린다", "down");
  sc.hold("left", 30).within(300, () => ring().x >= box.x, "왼쪽으로 뺐다가 다시 상자 위로 옮긴다", "right");
  sc.tap("select");
  assert.equal(sc.state.vars[V.cuts], 1);
  assert.equal(count(sc.state, "wood_sq"), 2);
});

test("조준 고리는 끄는 동안만 포인터를 따라 보이고, 키보드로 조준하면 다시 보인다", () => {
  const sc = at("level1");
  const alpha = () => Number(where(sc.state, "cursor").components.look?.alpha);
  assert.equal(alpha(), 0);
  sc.hold(["tap", "@120,120"], 10);
  assert.equal(alpha(), 1);
  assert.deepEqual(where(sc.state, "cursor").pos, { x: 120, y: 120 });
  sc.wait(1);
  assert.equal(alpha(), 0);
  sc.hold("right", 1);
  assert.equal(alpha(), 1);
});

test("돌·쇠·유리·외계인은 그어도 그대로다", () => {
  const sc = at("level7");
  for (const prefab of ["stone_sq", "glass_plank", "metal_tall", "alien_beige", "pad"]) slash(sc, prefab).wait(1);
  assert.equal(sc.state.vars[V.cuts], 0);
  for (const prefab of ["stone_sq", "glass_plank", "alien_beige"]) assert.equal(count(sc.state, prefab), 1, prefab);
});

test("폭약을 베면 터져 사라지고 둘레의 것을 밀어낸다", () => {
  const sc = at("level8");
  const before = where(sc.state, "alien_yellow").pos.x;
  slash(sc, "tnt_sq").wait(20);
  assert.equal(count(sc.state, "tnt_sq"), 0);
  assert.ok(sc.events.some((e) => e.type === "boom"));
  assert.ok(where(sc.state, "alien_yellow").pos.x > before + 60, `외계인 x ${where(sc.state, "alien_yellow").pos.x}`);
});

test("유리는 세게 부딪히면 깨진다", () => {
  const sc = at("level7");
  slash(sc, "wood_post").within(90, (s) => count(s, "glass_plank") === 0, "돌이 떨어져 유리가 깨진다");
  assert.ok(sc.events.some((e) => e.type === "shatter"));
});

test("외계인이 초록 발판에 가만히 서면 착륙하고 다음 스테이지로 간다", () => {
  const sc = at("level1");
  slash(sc, "wood_sq").wait(60);
  slash(sc, "wood_sq")
    .within(200, (_s, ev) => ev.some((e) => e.type === "landed"), "발판에 내려앉아 착륙")
    .within(200, (s) => s.scene === "level2", "다음 스테이지로");
});

test("외계인이 땅에 닿으면 실패하고 그 스테이지를 다시 한다", () => {
  const sc = at("level5");
  slash(sc, "link", 3)
    .within(300, (_s, ev) => ev.some((e) => e.type === "fell"), "고무판 위 나무를 안 치우면 튀지 못하고 땅에 떨어진다")
    .within(200, (s) => s.scene === "level5" && s.vars[V.phase] === 0 && s.vars[V.cuts] === 0 && count(s, "link") > 0, "같은 스테이지를 처음부터");
});

test("줄을 가로질러 그으면 그 줄만 통째로 풀리고, 매달린 것이 남은 줄에 매달려 흔들린다", () => {
  const sc = at("level2");
  const links = count(sc.state, "link"), start = where(sc.state, "alien_pink").pos.x;
  slash(sc, "link", 8).wait(1);
  assert.ok(sc.events.some((e) => e.type === "snip"));
  assert.equal(sc.state.vars[V.cuts], 1);
  assert.equal(count(sc.state, "link"), links / 2, "두 줄 가운데 벤 줄의 고리만 모두 사라진다");
  sc.within(120, (s) => where(s, "alien_pink").pos.x > start + 100, "오른쪽 줄에 매달려 오른쪽으로 흔들린다");
  assert.ok(where(sc.state, "alien_pink").pos.y < 700, "아직 매달려 있다");
});

test("줄 가까이만 지나가도 끊기고, 멀리 그으면 아무 일도 없다", () => {
  const sc = at("level4");
  const link = where(sc.state, "link", 3).pos, y = Math.round(link.y);
  sc.hold(["tap", `@${Math.round(link.x + 60)},${y}`], 1).hold(["tap", `@${Math.round(link.x + 120)},${y}`], 1).wait(1);
  assert.equal(sc.state.vars[V.cuts], 0);
  sc.hold(["tap", `@${Math.round(link.x + 20)},${y - 40}`], 1).hold(["tap", `@${Math.round(link.x + 20)},${y + 40}`], 1).wait(1);
  assert.equal(count(sc.state, "link"), 0);
});

test("모든 판에서 외계인·발판·벨 수 있는 것은 화면(view) 안에 다 보인다 (휴대폰 세로·가로 어디서나)", () => {
  const view = def.view ?? def.world;
  for (const scene of Object.keys(def.scenes ?? {}).filter((id) => id.startsWith("level"))) {
    const sc = scenario({ def: { ...def, startScene: scene }, systems });
    for (const e of entities(sc.state)) {
      if (!["alien", "pad", "soft", "tnt", "link"].some((c) => Object.hasOwn(e.components, c))) continue;
      const { x, y } = e.pos, w = e.collider.w / 2, h = e.collider.h / 2;
      assert.ok(x - w >= 0 && x + w <= view.width && y - h >= 0 && y + h <= view.height, `${scene} ${e.prefab} (${x}, ${y})`);
    }
  }
});

test("아무것도 베지 않으면 어느 스테이지도 저절로 끝나지 않는다", () => {
  for (const scene of Object.keys(def.scenes ?? {}).filter((id) => id.startsWith("level"))) {
    const sc = at(scene).wait(900);
    assert.ok(sc.state.scene === scene && sc.state.vars[V.phase] === 0, scene);
    assert.ok(!sc.events.some((e) => e.type === "landed" || e.type === "fell"), scene);
  }
});

test("뚜껑문: 줄 하나만 끊어서는 착륙하지 못한다", () => {
  for (const nth of [3, 12]) {
    const sc = at("level3");
    slash(sc, "link", nth).wait(600);
    assert.ok(sc.state.scene === "level3" && !sc.events.some((e) => e.type === "landed"), `고리 ${nth}`);
  }
});

test("뚜껑문: 줄을 끊으면 경첩 달린 문이 열려 외계인이 아래로 내려간다", () => {
  const sc = at("level3");
  const door = where(sc.state, "beam_m3").components.body.angle, y = where(sc.state, "alien_blue").pos.y;
  slash(sc, "link", 3).wait(90);
  assert.ok(Number(where(sc.state, "beam_m3").components.body.angle) > Number(door) + 20, `문 각도 ${where(sc.state, "beam_m3").components.body.angle}`);
  assert.ok(where(sc.state, "alien_blue").pos.y > y + 150, "외계인이 아랫문으로 내려왔다");
  assert.equal(count(sc.state, "bolt"), 2, "경첩은 그대로다");
});

test("도미노: 공이 비탈을 굴러 기둥을 차례로 넘어뜨리고 외계인을 발판으로 민다", () => {
  const sc = at("level4");
  slash(sc, "link", 3).within(500, (_s, ev) => ev.some((e) => e.type === "landed"), "착륙");
  assert.equal(count(sc.state, "domino"), 4);
  for (let i = 0; i < count(sc.state, "domino"); i++) assert.ok(Math.abs(Number(where(sc.state, "domino", i).components.body.angle)) > 30, `기둥 ${i} 이 넘어졌다`);
});

test("도개교: 다리를 내리기 전에 외계인을 굴리면 틈으로 떨어진다", () => {
  const sc = at("level6");
  const ropes = count(sc.state, "link");
  slash(sc, "link", ropes - 2).within(300, (_s, ev) => ev.some((e) => e.type === "fell"), "다리 없이 굴러 떨어진다");
});

test("목표 횟수 안에 풀면 별 셋, 더 벨 때마다 하나씩 줄어든다 (적어도 하나)", () => {
  const sc = at("level1");
  slash(sc, "wood_sq", 2).wait(10); // 옆에 놓인 상관없는 상자: 한 번 낭비
  slash(sc, "wood_sq").wait(60);
  slash(sc, "wood_sq").within(200, (_s, ev) => ev.some((e) => e.type === "landed"), "착륙");
  assert.equal(sc.state.vars[V.cuts], 3);
  assert.equal(sc.state.vars[V.stars], 2);
});

test("retry 를 누르면 그 스테이지를 처음부터 다시 한다", () => {
  const sc = at("level1");
  slash(sc, "wood_sq").wait(5);
  assert.equal(count(sc.state, "wood_sq"), 2);
  sc.tap("retry");
  assert.ok(sc.state.scene === "level1" && sc.state.vars[V.cuts] === 0 && count(sc.state, "wood_sq") === 3);
});

test("착륙한 뒤에는 retry 가 듣지 않는다 (별을 두 번 세지 않는다)", () => {
  const sc = at("level1");
  slash(sc, "wood_sq").wait(60);
  slash(sc, "wood_sq").within(200, (_s, ev) => ev.some((e) => e.type === "landed"), "착륙");
  const total = Number(sc.state.vars[V.total]);
  sc.tap("retry");
  assert.ok(sc.state.scene === "level1" && sc.state.vars[V.total] === total && count(sc.state, "wood_sq") === 1);
});

test("풀이 봇이 여덟 스테이지를 모두 별 셋으로 깬다", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: 60 * 120, policy: solver });
  assert.equal(r.status, "won");
  assert.equal(r.final.vars[V.total], 24);
});
