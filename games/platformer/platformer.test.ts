import assert from "node:assert/strict";
import { test } from "node:test";
import { baseline, gameContract } from "../../src/engine/contract.ts";
import { runHeadless } from "../../src/engine/headless.ts";
import * as game from "./index.ts";

const { bots, def, systems } = game;
const B = baseline("platformer"); // 기준치는 baseline.json (바꾸면 CI 가 사람 확인을 요구)
const MAX = 60 * 200; // 타이틀 + 스테이지 2개 (각 90초) + 재시작 여유

gameContract(game, { bot: "jumper" });

test("레벨: 점프 봇이 두 스테이지를 지나 클리어 화면에 도착한다 (목숨을 잃지 않고)", () => {
  for (const seed of B.seeds("jumperSeeds")) {
    const r = runHeadless(def, systems, { seed, maxTicks: MAX, policy: bots.jumper });
    assert.equal(r.status, "won", `seed ${seed}: 상태 ${r.status}, ${r.ticks}틱, 씬 ${r.final.scene}`);
    assert.equal(r.final.scene, "clear");
    assert.equal(r.vars.lives, 3, "점프 봇은 죽지 않는다");
    assert.ok(r.vars.coins >= B.num("jumperMinCoins"), `코인 ${r.vars.coins}`);
    assert.equal(r.vars.best, r.vars.coins, "최고 기록 갱신");
    assert.ok(r.events.some((e) => e.type === "stomp"), "슬라임을 밟는다");
  }
});

test("레벨: 점프 없이 달리기만 하면 목숨 3개를 모두 잃고 게임 오버", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: MAX, policy: bots.runner });
  assert.equal(r.status, "lost");
  assert.equal(r.final.scene, "gameover");
  assert.equal(r.vars.lives, 0);
  assert.equal(r.events.filter((e) => e.type === "ghostGone").length, 3, "사망 연출 3번");
});

test("레벨: 가만히 있으면 다가오는 슬라임에게 당해 게임 오버", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: MAX, policy: bots.idle });
  assert.equal(r.status, "lost");
  assert.equal(r.final.scene, "gameover");
  assert.equal(r.events.filter((e) => e.type === "hurt").length, 3);
});

test("타이틀: 시작을 누르지 않으면 게임이 시작되지 않는다", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: 600, policy: () => [] });
  assert.equal(r.status, "playing");
  assert.equal(r.final.scene, "title");
});

test("저장: 이전 최고 기록보다 낮으면 유지된다", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: MAX, policy: bots.jumper, saved: { best: 99 } });
  assert.equal(r.vars.best, 99);
});
