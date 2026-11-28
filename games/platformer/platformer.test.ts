import assert from "node:assert/strict";
import { test } from "node:test";
import { gameContract } from "../../src/engine/contract.ts";
import { runHeadless } from "../../src/engine/headless.ts";
import * as game from "./index.ts";

const { bots, def, systems } = game;
const MAX = 60 * 70;

gameContract(game, { bot: "jumper" });

test("레벨: 점프 봇이 깃발에 도달한다", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: MAX, policy: bots.jumper });
  assert.equal(r.status, "won", `상태 ${r.status}, ${r.ticks}틱`);
  assert.ok(r.vars.coins >= 3, `코인 ${r.vars.coins}`);
});

test("레벨: 점프 없이 달리기만 하면 진다", () => {
  assert.equal(runHeadless(def, systems, { seed: 1, maxTicks: MAX, policy: bots.runner }).status, "lost");
});

test("레벨: 가만히 있으면 시간 초과로 진다", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: MAX, policy: bots.idle });
  assert.equal(r.status, "lost");
  assert.equal(r.vars.time, 0);
});
