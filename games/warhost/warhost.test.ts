// Warhost 계약·규칙 테스트: 부대 고르기와 명령, 돌격·화살비, 싸움과 승패.
import assert from "node:assert/strict";
import { test } from "node:test";
import { entitiesWith } from "../../engine/sim/ecs.ts";
import { fieldOf } from "../../engine/sim/components.ts";
import { gameContract } from "../../engine/test/contract.ts";
import { scenario, type Scenario } from "../../engine/test/scenario.ts";
import type { GameDef, State } from "../../engine/sim/types.ts";
import * as game from "./index.ts";

const { def, systems } = game;

gameContract(game, { bot: "commander", ticks: 400 }); // 병사 수백 명의 싸움이라 계약 테스트는 첫 물결과 맞붙기 전까지만 돈다

/** 1막이 열리고 아군이 선 지점 */
const open = (s: Scenario) => s.within(90, (st) => st.scene === "vale" && Number(st.vars.allies) > 0, "start 를 누르면 1막이 열리고 아군이 선다", "start");
const battle = () => open(scenario(game));
/** 월드 자리 → 포인터 토큰 (화면 좌표) */
const at = (s: State, x: number, y: number) => `@${Math.round(x - s.camera.x)},${Math.round(y - s.camera.y)}`;
/** 아군 부대 깃발들 (번호 순) */
const flags = (s: State) =>
  entitiesWith(s, "squad")
    .filter((e) => fieldOf(e.components, "squad.side") === 1)
    .sort((a, b) => Number(fieldOf(a.components, "squad.n")) - Number(fieldOf(b.components, "squad.n")));
const picked = (s: State) => flags(s).filter((e) => fieldOf(e.components, "squad.picked") === true).map((e) => Number(fieldOf(e.components, "squad.n")));
/** n 번 부대 병사들의 가운데 */
const middle = (s: State, n: number) => {
  const us = entitiesWith(s, "unit").filter((e) => fieldOf(e.components, "unit.squad") === n);
  return { x: us.reduce((a, e) => a + e.pos.x, 0) / us.length, y: us.reduce((a, e) => a + e.pos.y, 0) / us.length, count: us.length };
};
/** 그 자리를 한 번 누른다 (누르고 뗀다) */
const click = (s: Scenario, x: number, y: number) => {
  const p = at(s.state, x, y);
  return s.hold(["tap", p], 1).hold([p], 1);
};
/** 1막의 아군·적 편성만 바꾼 게임 (작은 싸움으로 승패 규칙을 본다) */
const skirmish = (host: unknown[], waves: unknown[]) => {
  const d: GameDef = structuredClone(def);
  const muster = d.scenes?.vale.systems?.find((s) => typeof s === "object" && s.use === "muster");
  assert.ok(muster && typeof muster === "object" && muster.with);
  Object.assign(muster.with, { host, waves });
  return open(scenario({ def: d, systems }));
};

test("시작하면 일곱 부대가 서고, 물결 때가 되면 적 부대가 온다", () => {
  const s = battle();
  assert.equal(flags(s.state).length, 7);
  assert.equal(s.state.vars.foes, 0);
  s.within(200, (st) => Number(st.vars.foes) > 0, "2초에 첫 물결이 온다");
  assert.ok(s.events.some((e) => e.type === "wave"));
});

test("번호 키를 누르면 그 부대만 고르고, all 을 누르면 모두 고른다", () => {
  const s = battle();
  assert.deepEqual(picked(s.state), []);
  s.tap("three");
  assert.deepEqual(picked(s.state), [3]);
  s.tap("five");
  assert.deepEqual(picked(s.state), [5]);
  s.tap("all");
  assert.deepEqual(picked(s.state), [1, 2, 3, 4, 5, 6, 7]);
});

test("병사를 누르면 그 부대를 고르고, 끌면 상자 안 부대들을 고른다", () => {
  const s = battle();
  const m1 = middle(s.state, 1);
  click(s, m1.x, m1.y - 8);
  assert.deepEqual(picked(s.state), [1]);
  // 1번(640, 800)과 2번(640, 1000) 기사 부대를 한 상자로
  const a = at(s.state, 600, 770), b = at(s.state, 680, 1030);
  s.hold(["tap", a], 1).hold(["tap", b], 3);
  assert.equal(entitiesWith(s.state, "dragbox").length, 1, "끄는 동안 상자가 보인다");
  s.hold([b], 2);
  assert.deepEqual(picked(s.state), [1, 2]);
  assert.equal(entitiesWith(s.state, "dragbox").length, 0);
});

test("고른 부대는 order 를 누른 자리로 가고, 고르지 않은 부대는 제자리에 있다", () => {
  const s = battle().tap("one");
  const from1 = middle(s.state, 1), from2 = middle(s.state, 2);
  s.hold(["order", at(s.state, 1000, 760)], 1);
  assert.ok(s.events.some((e) => e.type === "order"));
  s.wait(600);
  const to1 = middle(s.state, 1), to2 = middle(s.state, 2);
  assert.ok(Math.abs(to1.x - 1000) < 40 && Math.abs(to1.y - 760) < 40, `1번 부대 ${to1.x}, ${to1.y} (떠난 곳 ${from1.x})`);
  assert.ok(Math.abs(to2.x - from2.x) < 20 && Math.abs(to2.y - from2.y) < 20, `2번 부대 ${to2.x}, ${to2.y}`);
});

test("고른 채 빈 땅을 누르면 그리로 간다", () => {
  const s = battle().tap("two");
  click(s, 1000, 1000);
  const flag = flags(s.state)[1];
  assert.equal(fieldOf(flag.components, "squad.tx"), 1000);
  assert.equal(fieldOf(flag.components, "squad.ty"), 1000);
});

test("돌격하면 고른 부대가 빨라지고, 다시 쓰려면 기다려야 한다", () => {
  const base = battle().tap("one");
  base.hold(["order", at(base.state, 1100, 800)], 1);
  const walk = base.fork().wait(120), run = base.fork().tap("charge");
  assert.ok(run.events.some((e) => e.type === "charge"));
  assert.ok(Number(run.state.vars.chargeCd) > 0);
  run.wait(118);
  assert.ok(middle(run.state, 1).x > middle(walk.state, 1).x + 30, `돌격 ${middle(run.state, 1).x} · 걷기 ${middle(walk.state, 1).x}`);
  run.tap("charge");
  assert.ok(run.events.some((e) => e.type === "deny"), "기다리는 동안은 못 쓴다");
  assert.equal(run.events.filter((e) => e.type === "charge").length, 1);
});

test("화살비는 가까운 궁수가 있어야 쏘고, 떨어진 자리의 적이 죽는다", () => {
  const s = skirmish([{ prefab: "ranger", count: 70, x: 440, y: 900 }], [{ at: 1, prefab: "minion", count: 60, x: 840, y: 900 }]);
  const far = s.fork().hold(["volley", at(s.state, 1300, 900)], 1); // 궁수(440, 900)에서 460 밖
  assert.ok(far.events.some((e) => e.type === "deny") && far.state.vars.volleyCd === 0);
  s.within(120, (st) => Number(st.vars.foes) === 60, "적 부대가 선다");
  const foe = entitiesWith(s.state, "squad").find((e) => fieldOf(e.components, "squad.side") === 2)!;
  const foes = Number(s.state.vars.foes);
  s.hold(["volley", at(s.state, foe.pos.x - 40, foe.pos.y + 34)], 1); // 다가오는 쪽을 조금 앞질러 겨눈다
  assert.ok(s.events.some((e) => e.type === "volley") && Number(s.state.vars.volleyCd) > 0);
  assert.ok(entitiesWith(s.state, "shot").length >= 60, `닿는 궁수마다 한 발: ${entitiesWith(s.state, "shot").length}`);
  s.within(150, (st) => Number(st.vars.foes) <= foes - 10, "화살비가 떨어지면 적 열 명 넘게 쓰러진다");
});

test("적을 다 쓰러뜨리면 다음 막으로 넘어간다", () => {
  const s = skirmish([{ prefab: "knight", count: 30, x: 640, y: 900 }], [{ at: 1, prefab: "minion", count: 12, x: 900, y: 900 }]);
  s.within(1500, (st) => st.scene === "ford", "기사 서른이 해골 열둘을 이기면 2막이 열린다");
  assert.ok(s.events.some((e) => e.type === "die") && s.events.some((e) => e.type === "won"));
});

test("아군이 다 쓰러지면 패배 화면으로 간다", () => {
  const s = skirmish([{ prefab: "druid", count: 4, x: 640, y: 900 }], [{ at: 1, prefab: "warrior", count: 60, x: 900, y: 900 }]);
  s.within(1500, (st) => st.scene === "defeat", "드루이드 넷은 해골 전사 예순에게 진다");
  assert.ok(s.events.some((e) => e.type === "lost"));
});

test("병사는 바위를 뚫지 않고 돌아서 간다", () => {
  const d: GameDef = structuredClone(def);
  d.scenes!.vale.initial = [...(d.scenes!.vale.initial ?? []).filter((e) => e.prefab === "eye"), ...[840, 880, 920, 960].map((y) => ({ prefab: "rock_a", pos: { x: 900, y } }))];
  const muster = d.scenes!.vale.systems!.find((s) => typeof s === "object" && s.use === "muster");
  assert.ok(muster && typeof muster === "object" && muster.with);
  Object.assign(muster.with, { host: [{ prefab: "knight", count: 40, x: 700, y: 900 }], waves: [{ at: 600, prefab: "minion", count: 1, x: 3000, y: 900 }] });
  const s = open(scenario({ def: d, systems })).tap("one");
  s.hold(["order", at(s.state, 1100, 900)], 1);
  const rocks = entitiesWith(s.state, "rock");
  assert.equal(rocks.length, 4);
  for (let i = 0; i < 600; i++) {
    s.wait(1);
    for (const u of entitiesWith(s.state, "unit")) for (const r of rocks) assert.ok(Math.abs(u.pos.x - r.pos.x) > 4 || Math.abs(u.pos.y - r.pos.y) > 4, `틱 ${s.state.tick}: 병사가 바위 속 (${u.pos.x}, ${u.pos.y})`);
  }
  const m = middle(s.state, 1);
  assert.ok(m.x > 1020, `바위 너머로 갔다 ${m.x}`);
});
