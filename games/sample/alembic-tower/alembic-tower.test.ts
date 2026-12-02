// 게임 계약 테스트: 공통 계약 + 탑 탈출 한 판. 규칙 목록(PR 본문과 같다)의 문장마다 테스트 하나.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fieldCol, numCol } from "../../../engine/sim/ecs.ts";
import { runHeadless, type Policy } from "../../../engine/sim/headless.ts";
import type { State } from "../../../engine/sim/types.ts";
import { gameContract } from "../../../engine/test/contract.ts";
import { paramsOf, spots, visit } from "./bots.ts";
import { C, V, vars } from "./components.gen.ts";
import * as game from "./index.ts";

const { bots, def, systems } = game;
const MAX = 60 * 60 * 4;
const csv = (x: unknown) => String(x).split(",").filter(Boolean);
const cap = (word: string) => `${word[0].toUpperCase()}${word.slice(1)}`;
const types = (r: { events: { type: string }[] }) => new Set(r.events.map((e) => e.type));
/** 차례로 조사할 물건 목록을 따라가는 봇: step(s) 이 다음에 조사할 물건 (없으면 가만히) */
const walk = (step: (s: State) => string | undefined): Policy => (s, d) => {
  const want = step(s);
  return want ? visit(want)(s, d) : visit("none")(s, d);
};
/** 끝낸 단계 수만큼 목록을 따라간다 */
const chain = (...ids: string[]) => walk((s) => ids[Number(vars(s)[V.stage])]);
/** 불이 켜져 보이는 색초(flame.of 가 seal…) 이름들 */
function litSeals(s: State): string[] {
  const out: string[] = [];
  for (const t of s.ecs.tables.filter((x) => x.components.includes(C.flame))) {
    const of = fieldCol(t as never, "flame.of"), alpha = numCol(t as never, "look.alpha");
    t.ids.forEach((_, r) => String(of?.[r]).startsWith("seal") && (alpha?.[r] ?? 0) > 0 && out.push(String(of?.[r])));
  }
  return out;
}
/** 숨은 점 가운데 보이는 것 (깃발 색 → 수) */
function dots(s: State): Record<string, number> {
  const out: Record<string, number> = {};
  for (const t of s.ecs.tables.filter((x) => x.components.includes(C.mark))) {
    const color = fieldCol(t as never, "mark.color"), alpha = numCol(t as never, "look.alpha");
    t.ids.forEach((_, r) => (alpha?.[r] ?? 0) > 0 && (out[String(color?.[r])] = (out[String(color?.[r])] ?? 0) + 1));
  }
  return out;
}

gameContract(game, { bot: "solver" });

for (const seed of [1, 2, 3]) {
  test(`숙련 봇 (seed ${seed}): 쇠창살 → 궤짝 → 솥 → 차가운 불 → 색초 순서로 풀고 열린 문으로 나가면 이긴다`, () => {
    const r = runHeadless(def, systems, { seed, maxTicks: MAX, policy: bots.solver });
    assert.equal(r.status, "won", `결과 ${r.status}, 단계 ${vars(r.final)[V.done]}`);
    for (const t of ["pickup", "pried", "opened", "ignite", "hold", "pour", "brewed", "dipped", "sealed", "unsealed", "swing"]) assert.ok(types(r).has(t), `${t} 이벤트 없음`);
    // 힌트가 기다리는 단계를 모두 끝내고, 깬 판으로 저장해 타이틀이 이어하기를 내놓지 않는다
    const done = csv(vars(r.final)[V.done]);
    for (const h of paramsOf(def, "play", "clock").hints as { until: string[] }[]) for (const x of h.until) assert.ok(done.includes(x), `${x} 단계를 끝내지 않음`);
    assert.equal(r.final.saves?.[0]?.[V.escaped], true);
  });
}

test("판마다(seed) 조리법의 병 셋과 색초 순서가 새로 정해진다", () => {
  const round = (seed: number) => vars(runHeadless(def, systems, { seed, maxTicks: 30, policy: bots.idle }).final);
  const all = [1, 2, 3, 4, 5, 6].map(round);
  for (const v of all) {
    assert.equal(new Set(csv(v[V.recipe])).size, 3);
    assert.deepEqual(csv(v[V.sealOrder]).sort(), ["blue", "green", "red", "yellow"]);
  }
  assert.ok(new Set(all.map((v) => v[V.recipe])).size > 1, "조리법이 늘 같다");
  assert.ok(new Set(all.map((v) => v[V.sealOrder])).size > 1, "색초 순서가 늘 같다");
});

test("가만히 있으면 문은 봉인된 채 판이 끝나지 않는다", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: 60 * 30, policy: bots.idle });
  assert.equal(r.status, "playing");
  assert.equal(vars(r.final)[V.doorOpen], false);
});

test("부러진 검 없이 쇠창살을 조사하면 열리지 않고, 그 밑 열쇠는 주울 수 없다", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: 60 * 12, policy: walk((s) => (s.tick < 60 * 6 ? "grate" : "key")) });
  assert.ok(types(r).has("locked"), "locked 이벤트 없음");
  assert.ok(!types(r).has("pried"));
  assert.ok(spots(r.final).has("grate"), "쇠창살이 열렸다");
  assert.equal(vars(r.final)[V.inv], "");
});

test("부러진 검으로 쇠창살을 젖히면 열쇠를 줍고, 열쇠로 궤짝을 열어 조리법을 꺼내며, 단계마다 저장된다", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: 60 * 40, policy: chain("blade", "grate", "key", "chest", "chestOpen") });
  assert.deepEqual(csv(vars(r.final)[V.done]), ["blade", "grate", "key", "chest", "recipe"]);
  assert.equal(vars(r.final)[V.inv], "recipe", "검과 열쇠는 쓰면 사라지고 양피지만 남는다");
  assert.deepEqual(csv(r.final.saves[0]?.[V.done]), ["blade", "grate", "key", "chest", "recipe"], "저장 슬롯의 진행이 다르다");
});

test("열쇠 없이 궤짝을 조사하면 잠겼다고만 하고 열리지 않는다", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: 60 * 10, policy: visit("chest") });
  assert.ok(types(r).has("locked"));
  assert.ok(!types(r).has("opened"));
  assert.ok(spots(r.final).has("chest"));
});

test("횃불은 촛불에 대야 붙고, 불붙은 횃불이 있어야 솥 아래 장작에 불이 붙는다", () => {
  const cold = runHeadless(def, systems, { seed: 1, maxTicks: 60 * 15, policy: chain("torch", "cauldron") });
  assert.equal(vars(cold.final)[V.torch], "unlit");
  assert.equal(vars(cold.final)[V.fire], false, "불 없는 횃불로 장작에 불이 붙었다");
  assert.ok(String(vars(cold.final)[V.msg]).includes("장작"), `솥까지 가지 못했다: ${String(vars(cold.final)[V.msg])}`);
  const warm = runHeadless(def, systems, { seed: 1, maxTicks: 60 * 25, policy: chain("torch", "candle", "cauldron") });
  assert.equal(vars(warm.final)[V.torch], "warm");
  assert.equal(vars(warm.final)[V.fire], true);
});

test("병은 한 번에 하나만 든다: 다른 병을 집으면 들고 있던 병은 제자리로 돌아간다", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: 60 * 20, policy: walk((s) => (vars(s)[V.hand] === "bMoon" ? "bKeg" : vars(s)[V.hand] ? undefined : "bMoon")) });
  assert.equal(vars(r.final)[V.hand], "bKeg");
  assert.ok(spots(r.final).has("bMoon"), "먼저 든 병이 제자리에 없다");
  assert.ok(!spots(r.final).has("bKeg"));
});

test("조리법과 다른 순서로 병 셋을 부으면 솥이 넘치고 병들이 제자리로 돌아간다", () => {
  const wrong = (s: State) => csv(vars(s)[V.recipe]).reverse();
  const policy = walk((s) => {
    const v = vars(s), done = csv(v[V.done]);
    for (const [step, id] of [["torch", "torch"], ["lit", "candle"], ["fire", "cauldron"]]) if (!done.includes(step)) return id;
    if (spilled.yes || s.tick > 60 * 150) return undefined;
    const want = wrong(s)[csv(v[V.brew]).length];
    return v[V.hand] === want ? "cauldron" : want;
  });
  const spilled = { yes: false };
  const r = runHeadless(def, systems, { seed: 1, maxTicks: 60 * 160, policy: (s, d) => ((spilled.yes ||= s.events.some((e) => e.type === "fizzle")), policy(s, d)) });
  assert.ok(types(r).has("fizzle"), "fizzle 이벤트 없음");
  assert.ok(!types(r).has("brewed"));
  assert.equal(vars(r.final)[V.brewed], false);
  assert.equal(vars(r.final)[V.brew], "");
  assert.equal(vars(r.final)[V.hand], "");
  for (const id of ["bBed", "bCoins", "bMoon", "bKeg", "bFeast", "bShield"]) assert.ok(spots(r.final).has(id), `${id} 병이 제자리에 없다`);
});

test("차가운 불을 들기 전에는 숨은 점이 보이지 않고 색초에 불이 붙지 않는다", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: 60 * 25, policy: chain("torch", "candle", "sealRed") });
  assert.equal(vars(r.final)[V.torch], "warm");
  assert.equal(vars(r.final)[V.sealLit], "");
  assert.ok(types(r).has("locked"), "색초까지 가서 조사하지 못했다");
  assert.deepEqual(dots(r.final), {});
});

test("차가운 불을 들면 깃발마다 그 색 초의 차례만큼 점이 떠오른다", () => {
  for (const color of ["red", "green", "blue", "yellow"]) {
    const stop: Policy = (s, d) => (vars(s)[V.torch] === "cold" ? visit(`banner${cap(color)}`)(s, d) : bots.solver(s, d));
    const r = runHeadless(def, systems, { seed: 2, maxTicks: MAX, policy: (s, d) => (vars(s)[V.torch] === "cold" && String(vars(s)[V.msg]).includes("점") ? [] : stop(s, d)) });
    const n = csv(vars(r.final)[V.sealOrder]).indexOf(color) + 1;
    assert.equal(vars(r.final)[V.torch], "cold");
    assert.equal(dots(r.final)[color], n, `${color} 깃발의 점`);
    assert.ok(String(vars(r.final)[V.msg]).includes(`${n}개`), String(vars(r.final)[V.msg]));
  }
});

test("색초 넷을 틀린 순서로 붙이면 한꺼번에 꺼지고 문은 봉인된 채다", () => {
  const policy: Policy = (s, d) => {
    const v = vars(s);
    if (v[V.torch] !== "cold") return bots.solver(s, d);
    if (s.scene !== "play" || r0.failed) return visit("none")(s, d);
    const wrong = csv(v[V.sealOrder]).reverse();
    return visit(`seal${cap(wrong[csv(v[V.sealLit]).length])}`)(s, d);
  };
  const r0 = { failed: false };
  const r = runHeadless(def, systems, { seed: 1, maxTicks: MAX, policy: (s, d) => ((r0.failed ||= s.events.some((e) => e.type === "sealfail")), policy(s, d)) });
  assert.ok(types(r).has("sealfail"), "sealfail 이벤트 없음");
  assert.equal(vars(r.final)[V.sealLit], "");
  assert.deepEqual(litSeals(r.final), [], "색초 불꽃이 남아 있다");
  assert.equal(vars(r.final)[V.doorOpen], false);
  assert.equal(r.status, "playing");
});
