// 모든 게임이 공통으로 지켜야 하는 계약 테스트. 각 게임 테스트 파일에서 gameContract(game) 한 줄로 등록한다.
import assert from "node:assert/strict";
import { test } from "node:test";
import { runHeadless, type Policy } from "./headless.ts";
import { thumbnailErrors, thumbnailPlan } from "./thumbnail.ts";
import { validateDef } from "./validate.ts";
import type { GameDef, SystemRegistry } from "./types.ts";

export interface GameModule {
  def: GameDef;
  systems: SystemRegistry;
  bots: Record<string, Policy>;
}

export function gameContract(game: GameModule, opts: { bot: string; ticks?: number }) {
  const { def, systems } = game;
  const policy = game.bots[opts.bot];
  const maxTicks = opts.ticks ?? 1200;
  test(`[${def.id}] 게임 정의가 유효하다`, () => assert.deepEqual(validateDef(def, systems), []));
  test(`[${def.id}] 썸네일: 정의가 유효하고 자동 캡처는 플레이 중 프레임을 찍는다`, () => {
    assert.deepEqual(thumbnailErrors(def, game.bots), []);
    if (def.thumbnail.image) return;
    const plan = thumbnailPlan(def, systems, game.bots);
    const r = runHeadless(def, systems, { seed: plan.seed, maxTicks: plan.inputs.length, inputs: plan.inputs });
    assert.ok(plan.inputs.length > 0, "캡처 프레임이 0틱");
    assert.equal(r.status, "playing"); // 결과 화면이 아니라 플레이 중 장면 (브라우저 해시 대조는 npm run thumbs)
  });
  test(`[${def.id}] 결정론: 같은 시드 + 같은 봇 = 같은 해시`, () => {
    const a = runHeadless(def, systems, { seed: 42, maxTicks, policy });
    const b = runHeadless(def, systems, { seed: 42, maxTicks, policy });
    assert.equal(a.hash, b.hash);
  });
  test(`[${def.id}] 리플레이: 기록된 입력으로 같은 결과 재현`, () => {
    const a = runHeadless(def, systems, { seed: 7, maxTicks, policy });
    const b = runHeadless(def, systems, { seed: 7, maxTicks, inputs: a.replay.inputs });
    assert.equal(a.hash, b.hash);
  });
}
