// 게임 계약 테스트. AI는 게임을 수정할 때마다 이 테스트가 통과하는지 확인한다.
import assert from "node:assert/strict";
import { test } from "node:test";
import { runHeadless } from "../../src/engine/headless.ts";
import { gameContract } from "../../src/engine/contract.ts";
import { has } from "../../src/engine/components.ts";
import { entities } from "../../src/engine/ecs.ts";
import * as game from "./index.ts";

const { bots, def, systems } = game;

const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8];
const MAX = 60 * 180; // 3분

gameContract(game, { bot: "greedy" });

test("밸런스: 가만히 있으면 50초 안에 진다", () => {
  for (const seed of SEEDS) {
    const r = runHeadless(def, systems, { seed, maxTicks: MAX, policy: bots.idle });
    assert.equal(r.status, "lost", `seed ${seed}`);
    assert.equal(r.final.scene, "gameover");
    assert.ok(r.ticks < 60 * 50, `seed ${seed}: idle 이 ${r.ticks}틱 생존`);
  }
});

test("밸런스: 숙련 봇은 대부분 이긴다 (75% 이상)", () => {
  const wins = SEEDS.filter((seed) => runHeadless(def, systems, { seed, maxTicks: MAX, policy: bots.greedy }).status === "won");
  assert.ok(wins.length / SEEDS.length >= 0.75, `승률 ${wins.length}/${SEEDS.length}`);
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
  const p = entities(r.final).find((e) => has(e, "player"))!;
  assert.ok(p.pos.x < 120 && p.pos.y < 380, `위치 ${p.pos.x},${p.pos.y}`);
});
