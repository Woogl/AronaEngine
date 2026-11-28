// 게임 계약 테스트. AI는 게임을 수정할 때마다 이 테스트가 통과하는지 확인한다.
import assert from "node:assert/strict";
import { test } from "node:test";
import { runHeadless } from "../../engine/sim/headless.ts";
import { baseline, gameContract } from "../../engine/test/contract.ts";
import { C, V } from "./components.gen.ts";
import * as game from "./index.ts";
import type { State } from "../../engine/sim/types.ts";

const { bots, def, systems } = game;

const B = baseline("barrage"); // 기준치는 baseline.json (바꾸면 CI 가 사람 확인을 요구)
const SEEDS = B.seeds("seeds");
const IDLE_MAX_TICKS = 60 * B.num("idleLosesWithinSeconds");
const MIN_WIN_RATE = B.num("dodgerMinWinRate");
const MIN_PEAK = B.num("minPeakBullets");
const MAX = 60 * 180; // 3분
/** 화면의 적 탄 수 (엔티티 객체를 만들지 않고 테이블 길이만 센다) */
const bulletCount = (s: State) => s.ecs.tables.reduce((n, t) => n + (t.components.includes(C.bullet) ? t.ids.length : 0), 0);

gameContract(game, { bot: "dodger" });

test(`밸런스: 가만히 있으면 ${IDLE_MAX_TICKS / 60}초 안에 진다`, () => {
  for (const seed of SEEDS) {
    const r = runHeadless(def, systems, { seed, maxTicks: MAX, policy: bots.idle });
    assert.equal(r.status, "lost", `seed ${seed}`);
    assert.equal(r.final.scene, "gameover");
    assert.ok(r.ticks < IDLE_MAX_TICKS, `seed ${seed}: idle 이 ${r.ticks}틱 생존`);
  }
});

test(`밸런스·쇼케이스: 숙련 봇이 ${MIN_WIN_RATE * 100}% 이상 이기고, 화면의 적 탄이 ${MIN_PEAK}발 이상까지 쌓인다`, () => {
  let peak = 0;
  const wins = SEEDS.filter((seed) => {
    const policy: typeof bots.dodger = (s, d) => {
      peak = Math.max(peak, bulletCount(s));
      return bots.dodger(s, d);
    };
    return runHeadless(def, systems, { seed, maxTicks: MAX, policy }).status === "won";
  });
  assert.ok(wins.length / SEEDS.length >= MIN_WIN_RATE, `승률 ${wins.length}/${SEEDS.length}`);
  assert.ok(peak >= MIN_PEAK, `최대 탄 ${peak}발`);
});

test("피격: 맞으면 화면의 적 탄이 모두 사라지고, 무적 시간 동안은 다시 맞지 않는다", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: MAX, policy: bots.idle });
  const hits = r.events.filter((e) => e.type === "hit").map((e) => e.tick);
  assert.ok(hits.length >= 2);
  for (let i = 1; i < hits.length; i++) assert.ok(hits[i] - hits[i - 1] >= 120, `연속 피격 간격 ${hits[i] - hits[i - 1]}틱`);
  const at = runHeadless(def, systems, { seed: 1, maxTicks: hits[0] + 1, policy: bots.idle });
  assert.equal(bulletCount(at.final), 0, "피격 틱에 탄 전부 삭제");
});

test("보스 단계: 피해가 쌓일수록 패턴이 늘어 탄이 많아진다", () => {
  // 단계 경계 = bulletPattern 들의 range 시작값 (game.json)
  const starts = [...new Set(def.systems.filter((x) => x.use === "bulletPattern").map((x) => (x.with?.range as number[])[0]))].sort((a, b) => a - b);
  const counts: number[] = starts.map(() => 0);
  const policy: typeof bots.dodger = (s, d) => {
    const n = bulletCount(s);
    const phase = starts.filter((v) => s.vars[V.damage] >= v).length - 1;
    counts[phase] = Math.max(counts[phase], n);
    return bots.dodger(s, d);
  };
  runHeadless(def, systems, { seed: 1, maxTicks: MAX, policy });
  assert.ok(starts.length >= 3, `단계 ${starts.join(", ")}`);
  for (let i = 1; i < counts.length; i++) assert.ok(counts[i - 1] < counts[i], `단계별 최대 탄 ${counts.join(" / ")}`);
});
