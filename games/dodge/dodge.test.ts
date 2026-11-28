// 게임 계약 테스트. AI는 게임을 수정할 때마다 이 테스트가 통과하는지 확인한다.
import assert from "node:assert/strict";
import { test } from "node:test";
import { runHeadless } from "../../engine/sim/headless.ts";
import { baseline, gameContract } from "../../engine/test/contract.ts";
import { has } from "../../engine/sim/components.ts";
import { C } from "./components.gen.ts";
import { entities } from "../../engine/sim/ecs.ts";
import * as game from "./index.ts";

const { bots, def, systems } = game;

const B = baseline("dodge"); // 기준치는 baseline.json (바꾸면 CI 가 사람 확인을 요구)
const SEEDS = B.seeds("seeds");
const IDLE_MAX_TICKS = 60 * B.num("idleLosesWithinSeconds");
const MIN_WIN_RATE = B.num("greedyMinWinRate");
const MAX = 60 * 180; // 3분

gameContract(game, { bot: "greedy" });

test(`밸런스: 가만히 있으면 ${IDLE_MAX_TICKS / 60}초 안에 진다`, () => {
  for (const seed of SEEDS) {
    const r = runHeadless(def, systems, { seed, maxTicks: MAX, policy: bots.idle });
    assert.equal(r.status, "lost", `seed ${seed}`);
    assert.equal(r.final.scene, "gameover");
    assert.ok(r.ticks < IDLE_MAX_TICKS, `seed ${seed}: idle 이 ${r.ticks}틱 생존`);
  }
});

test(`밸런스: 숙련 봇은 대부분 이긴다 (${MIN_WIN_RATE * 100}% 이상)`, () => {
  const wins = SEEDS.filter((seed) => runHeadless(def, systems, { seed, maxTicks: MAX, policy: bots.greedy }).status === "won");
  assert.ok(wins.length / SEEDS.length >= MIN_WIN_RATE, `승률 ${wins.length}/${SEEDS.length}`);
});

test("무적 시간: 맞은 직후 90틱 동안은 다시 맞지 않는다", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: MAX, policy: bots.idle });
  const hits = r.events.filter((e) => e.type === "hit").map((e) => e.tick);
  for (let i = 1; i < hits.length; i++) assert.ok(hits[i] - hits[i - 1] >= 90, `연속 피격 간격 ${hits[i] - hits[i - 1]}틱`);
});

test("포인터: 클릭으로 끌면 우주선이 따라간다", () => {
  // 타이틀에서 시작 → 플레이 씬에서 화면 왼쪽 위를 누르고 있음
  const inputs = [...Array(25).fill(["start"]), ...Array(60).fill(["steer", "@60,300"])];
  const r = runHeadless(def, systems, { seed: 1, maxTicks: inputs.length, inputs });
  const p = entities(r.final).find((e) => has(e, C.player))!;
  assert.ok(p.pos.x < 120 && p.pos.y < 380, `위치 ${p.pos.x},${p.pos.y}`);
});
