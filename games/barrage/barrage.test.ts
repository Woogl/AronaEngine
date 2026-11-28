// 게임 계약 테스트: 공통 계약 + 탄막 쇼케이스 동작.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fieldOf } from "../../engine/sim/components.ts";
import { entitiesWith } from "../../engine/sim/ecs.ts";
import { runHeadless } from "../../engine/sim/headless.ts";
import { baseline, gameContract } from "../../engine/test/contract.ts";
import { C, F, V } from "./components.gen.ts";
import * as game from "./index.ts";
import type { State } from "../../engine/sim/types.ts";

const { bots, def, systems } = game;

const B = baseline("barrage"); // 기준치는 baseline.json (바꾸면 CI 가 사람 확인을 요구)
const MIN_PEAK = B.num("minPeakBullets");
const MAX = 60 * 180; // 3분
const BLINK = Number(def.systems.find((x) => x.use === "hurt")?.with?.invulnTicks); // 피격 뒤 무적 틱
/** 화면의 적 탄 수 (엔티티 객체를 만들지 않고 테이블 길이만 센다) */
const bulletCount = (s: State) => s.ecs.tables.reduce((n, t) => n + (t.components.includes(C.bullet) ? t.ids.length : 0), 0);

gameContract(game, { bot: "dodger" });

test(`쇼케이스: 숙련 봇 한 판 동안 화면의 적 탄이 ${MIN_PEAK}발 이상까지 쌓인다`, () => {
  let peak = 0;
  const policy: typeof bots.dodger = (s, d) => {
    peak = Math.max(peak, bulletCount(s));
    return bots.dodger(s, d);
  };
  runHeadless(def, systems, { seed: 1, maxTicks: MAX, policy });
  assert.ok(peak >= MIN_PEAK, `최대 탄 ${peak}발`);
});

test("피격: 맞으면 화면의 적 탄이 모두 사라지고, 무적 시간 동안은 다시 맞지 않는다", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: MAX, policy: bots.idle });
  const hits = r.events.filter((e) => e.type === "hurt").map((e) => e.tick);
  assert.ok(hits.length >= 2);
  for (let i = 1; i < hits.length; i++) assert.ok(hits[i] - hits[i - 1] >= BLINK, `연속 피격 간격 ${hits[i] - hits[i - 1]}틱`);
  const at = runHeadless(def, systems, { seed: 1, maxTicks: hits[0] + 1, policy: bots.idle });
  assert.equal(bulletCount(at.final), 0, "피격 틱에 탄 전부 삭제");
});

test("보스 단계: 피해가 쌓일수록 패턴이 늘어 탄이 많아진다", () => {
  // 단계 = 보스의 mode.name (bossPhase 가 피해에 따라 바꾼다)
  const phases = ["phase1", "phase2", "phase3"];
  const counts: number[] = phases.map(() => 0);
  const policy: typeof bots.dodger = (s, d) => {
    const boss = entitiesWith(s, C.boss)[0];
    const phase = boss ? phases.indexOf(String(fieldOf(boss.components, F.mode.name))) : -1;
    if (phase >= 0) counts[phase] = Math.max(counts[phase], bulletCount(s));
    return bots.dodger(s, d);
  };
  const r = runHeadless(def, systems, { seed: 1, maxTicks: MAX, policy });
  assert.equal(r.events.filter((e) => e.type === "mode").length, 2, "단계는 두 번 바뀐다");
  for (let i = 1; i < counts.length; i++) assert.ok(counts[i - 1] < counts[i], `단계별 최대 탄 ${counts.join(" / ")}`);
});
