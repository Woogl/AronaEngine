// 게임 계약 테스트: 공통 계약 + 방 탈출 한 판 (숙련 봇이 쿠션 → 열쇠 → 서랍 → 드라이버 → 액자 → 쪽지 맞추기 → 키패드 → 문 순서로 나간다, 가만히 있으면 못 나간다, 열쇠 없이는 서랍이 안 열린다, 틀린 번호로는 문이 안 열린다, 한 단계마다 저장한다).
import assert from "node:assert/strict";
import { test } from "node:test";
import { fieldCol } from "../../engine/sim/ecs.ts";
import { runHeadless, type Policy } from "../../engine/sim/headless.ts";
import type { State } from "../../engine/sim/types.ts";
import { gameContract } from "../../engine/test/contract.ts";
import { paramsOf, tap, visit } from "./bots.ts";
import { C, V, vars } from "./components.gen.ts";
import * as game from "./index.ts";

const { bots, def, systems } = game;
const MAX = 60 * 60;

/** 살아 있는 spot 들의 id */
const spotIds = (s: State) => s.ecs.tables.filter((t) => t.components.includes(C.spot)).flatMap((t) => t.ids.map((_, r) => String(fieldCol(t as never, "spot.id")?.[r])));

gameContract(game, { bot: "solver" });

for (const seed of [1, 2]) {
  test(`숙련 봇 (seed ${seed}): 단서를 차례로 풀어 키패드 암호를 넣고 열린 문으로 나간다`, () => {
    const r = runHeadless(def, systems, { seed, maxTicks: MAX, policy: bots.solver });
    assert.equal(r.status, "won", `결과 ${r.status}, 단계 ${vars(r.final)[V.stage]}`);
    const types = new Set(r.events.map((e) => e.type));
    for (const t of ["lifted", "pickup", "opened", "joined", "seen", "beep", "unlocked"]) assert.ok(types.has(t), `${t} 이벤트 없음`);
    // 힌트가 기다리는 단계를 모두 끝내고, 깬 판으로 저장해 타이틀이 이어하기를 내놓지 않는다
    const done = String(vars(r.final)[V.done]).split(",");
    for (const h of paramsOf(def, "play", "clock").hints as { until: string[] }[]) for (const x of h.until) assert.ok(done.includes(x), `${x} 단계를 끝내지 않음`);
    assert.equal(r.final.saves?.[0]?.[V.escaped], true);
  });
}

test("암호: 판마다(seed) 네 자리 숫자가 새로 정해진다", () => {
  const code = (seed: number) => String(vars(runHeadless(def, systems, { seed, maxTicks: 30, policy: bots.idle }).final)[V.code]);
  assert.match(code(1), /^[1-9]\d{3}$/);
  assert.notEqual(code(1), code(2));
});

test("가만히: 아무것도 조사하지 않으면 문이 잠긴 채 끝나지 않는다", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: 60 * 30, policy: bots.idle });
  assert.equal(r.status, "playing");
  assert.equal(vars(r.final)[V.doorOpen], false);
});

test("잠긴 서랍: 열쇠 없이 서랍을 조사하면 잠겼다고만 하고 열리지 않는다", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: 60 * 8, policy: visit("drawer") });
  assert.ok(r.events.some((e) => e.type === "locked"), "locked 이벤트 없음");
  assert.ok(!r.events.some((e) => e.type === "opened"));
  assert.ok(spotIds(r.final).includes("drawer"), "서랍이 열렸다");
  assert.equal(vars(r.final)[V.inv], "");
});

test("쿠션: 들추면 그 밑의 열쇠가 보이고, 주우면 가방에 들어가며 진행이 저장된다", () => {
  const policy: Policy = (s, d) => (vars(s)[V.inv] ? [] : visit(spotIds(s).includes("pillow") ? "pillow" : "key")(s, d));
  const r = runHeadless(def, systems, { seed: 1, maxTicks: 60 * 10, policy });
  assert.equal(vars(r.final)[V.inv], "key");
  assert.ok(!spotIds(r.final).includes("key"), "주운 열쇠가 방에 남았다");
  assert.equal(r.final.saves[0]?.[V.inv], "key", "저장 슬롯에 열쇠가 없다");
});

test("키패드: 틀린 번호를 넣으면 지워지고 문은 잠긴 채다", () => {
  const policy: Policy = (s, d) => {
    if (s.scene !== "keypad") return visit("keypad")(s, d);
    const code = String(vars(s)[V.code]), wrong = `${code.slice(0, 3)}${(Number(code[3]) + 1) % 10}`;
    const typed = String(vars(s)[V.typed]), next = typed.length < 4 ? wrong[typed.length] : String(paramsOf(d, "keypad", "keypad").enter);
    return s.tick % 2 ? tap(s, "label.text", next) : [];
  };
  const r = runHeadless(def, systems, { seed: 1, maxTicks: 60 * 10, policy });
  // 틀릴 때마다 지워지므로 같은 틀린 번호를 몇 번이고 다시 넣게 된다
  assert.ok(r.events.filter((e) => e.type === "wrong").length >= 2, "틀린 번호가 지워지지 않음");
  assert.equal(vars(r.final)[V.doorOpen], false);
});

test("키패드: 맞는 번호를 넣어도 확인을 누르기 전에는 문이 열리지 않는다", () => {
  const policy: Policy = (s, d) => {
    if (s.scene !== "keypad") return visit("keypad")(s, d);
    const code = String(vars(s)[V.code]), typed = String(vars(s)[V.typed]);
    return s.tick % 2 && typed.length < code.length ? tap(s, "label.text", code[typed.length]) : [];
  };
  const r = runHeadless(def, systems, { seed: 1, maxTicks: 60 * 10, policy });
  assert.equal(vars(r.final)[V.typed], vars(r.final)[V.code]);
  assert.equal(vars(r.final)[V.doorOpen], false);
});

test("살펴보기: 맞춘 쪽지를 앞면만 보면 뒷면 보기 단계가 끝나지 않는다", () => {
  let looked = false;
  const policy: Policy = (s, d) => {
    if (s.scene !== "inspect") return bots.solver(s, d);
    looked ||= vars(s)[V.pick] === "note";
    return [];
  };
  const r = runHeadless(def, systems, { seed: 1, maxTicks: MAX, policy });
  assert.ok(looked, "맞춘 쪽지를 살펴보지 못함");
  assert.ok(!r.events.some((e) => e.type === "seen"), "앞면만 봤는데 seen");
  assert.equal(vars(r.final)[V.doorOpen], false);
});

test("저장: 가방·살펴보기에서 끝낸 단계(합치기·뒷면 보기)도 방으로 돌아오면 저장된다", () => {
  let atKeypad = false;
  const policy: Policy = (s, d) => ((atKeypad ||= s.scene === "keypad") ? [] : bots.solver(s, d));
  const r = runHeadless(def, systems, { seed: 1, maxTicks: MAX, policy });
  assert.ok(atKeypad, "키패드까지 가지 못함");
  const saved = String(r.final.saves?.[0]?.[V.done] ?? "").split(",");
  for (const x of ["note", "seen"]) assert.ok(saved.includes(x), `저장에 ${x} 단계 없음`);
});
