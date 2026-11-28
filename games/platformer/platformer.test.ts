import assert from "node:assert/strict";
import { test } from "node:test";
import { gameContract } from "../../src/engine/contract.ts";
import { runHeadless } from "../../src/engine/headless.ts";
import * as game from "./index.ts";

const { bots, def, systems } = game;
const MAX = 60 * 150; // 타이틀 + 스테이지 2개 (각 60초)

gameContract(game, { bot: "jumper" });

test("레벨: 점프 봇이 두 스테이지를 지나 깃발에 도달한다", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: MAX, policy: bots.jumper });
  assert.equal(r.status, "won", `상태 ${r.status}, ${r.ticks}틱`);
  assert.equal(r.final.scene, "level2");
  assert.ok(r.vars.coins >= 6, `코인 ${r.vars.coins}`);
  assert.equal(r.vars.best, r.vars.coins, "최고 기록 갱신");
  assert.deepEqual(r.events.filter((e) => e.type === "scene").length, 2, "title→level1→level2");
});

test("레벨: 점프 없이 달리기만 하면 진다", () => {
  assert.equal(runHeadless(def, systems, { seed: 1, maxTicks: MAX, policy: bots.runner }).status, "lost");
});

test("레벨: 가만히 있으면 시간 초과로 진다", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: MAX, policy: bots.idle });
  assert.equal(r.status, "lost");
  assert.equal(r.final.scene, "level1");
  assert.equal(r.vars.time, 0);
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
