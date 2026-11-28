// 게임 계약 테스트. AI는 게임을 수정할 때마다 이 테스트가 통과하는지 확인한다.
import assert from "node:assert/strict";
import { test } from "node:test";
import { runHeadless } from "../../src/engine/headless.ts";
import { gameContract } from "../../src/engine/contract.ts";
import * as game from "./index.ts";

const { bots, def, systems } = game;

const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8];
const MAX = 60 * 120; // 2분

gameContract(game, { bot: "greedy" });

test("밸런스: 가만히 있으면 40초 안에 진다", () => {
  for (const seed of SEEDS) {
    const r = runHeadless(def, systems, { seed, maxTicks: MAX, policy: bots.idle });
    assert.equal(r.status, "lost", `seed ${seed}`);
    assert.ok(r.ticks < 60 * 40, `seed ${seed}: idle 이 ${r.ticks}틱 생존`);
  }
});

test("밸런스: 숙련 봇은 대부분 이긴다 (75% 이상)", () => {
  const wins = SEEDS.filter((seed) => runHeadless(def, systems, { seed, maxTicks: MAX, policy: bots.greedy }).status === "won");
  assert.ok(wins.length / SEEDS.length >= 0.75, `승률 ${wins.length}/${SEEDS.length}`);
});
