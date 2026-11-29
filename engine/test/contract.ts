// 모든 게임이 공통으로 지켜야 하는 계약 테스트. 각 게임 테스트 파일에서 gameContract(game) 한 줄로 등록한다.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { unusedComponents } from "../sim/components.ts";
import { runHeadless, type Policy } from "../sim/headless.ts";
import { thumbnailErrors, thumbnailPlan } from "../sim/thumbnail.ts";
import { uiProblems } from "../sim/ui.ts";
import { createState, sceneDef, step } from "../sim/world.ts";
import { validateDef } from "../sim/validate.ts";
import type { GameDef, SystemRegistry } from "../sim/types.ts";

export interface GameModule {
  def: GameDef;
  systems: SystemRegistry;
  bots: Record<string, Policy>;
}

/**
 * 저장소 루트 baseline.json 의 게임별 테스트 기준치(한계값). 테스트에 숫자를 직접 쓰지 않고 여기서 읽는다.
 * 이 파일의 기존 값이 PR 에서 바뀌면 CI 가 사람의 확인(`baseline-change` 라벨)을 요구한다 (tools/baseline.ts).
 */
export function baseline(id: string) {
  const all: unknown = JSON.parse(readFileSync(new URL("../../baseline.json", import.meta.url), "utf8"));
  const mine: unknown = typeof all === "object" && all !== null ? (all as Record<string, unknown>)[id] : undefined;
  if (typeof mine !== "object" || mine === null) throw new Error(`baseline.json 에 "${id}" 가 없다`);
  const get = (key: string): unknown => {
    if (!Object.hasOwn(mine, key)) throw new Error(`baseline.json "${id}.${key}" 가 없다`);
    return (mine as Record<string, unknown>)[key];
  };
  return {
    num(key: string): number {
      const v = get(key);
      if (typeof v !== "number" || !Number.isFinite(v)) throw new Error(`baseline.json "${id}.${key}" 는 숫자여야 한다`);
      return v;
    },
  };
}

export function gameContract(game: GameModule, opts: { bot: string; ticks?: number }) {
  const { def, systems } = game;
  const policy = game.bots[opts.bot];
  const maxTicks = opts.ticks ?? 1200;
  test(`[${def.id}] 게임 정의가 유효하다`, () => assert.deepEqual(validateDef(def, systems), []));
  test(`[${def.id}] 안 쓰이는 컴포넌트가 없다`, () => {
    // 공개 게임(games/) 또는 로컬 전용 게임(games-local/, 저장소에 없음) 폴더. 목록은 tools/game-roots.ts 의 GAME_ROOTS 와 같게 (엔진은 tools 를 import 하지 않는다)
    const dirs = ["games", "games-local"].map((root) => new URL(`../../${root}/${def.id}/`, import.meta.url));
    const dir = dirs.find((d) => existsSync(d)) ?? dirs[0];
    const code = readdirSync(dir).filter((f) => f.endsWith(".ts") && !f.endsWith(".gen.ts")).map((f) => readFileSync(new URL(f, dir), "utf8"));
    assert.deepEqual(unusedComponents(def, systems, code.join("\n")), []);
  });
  test(`[${def.id}] 썸네일: 정의가 유효하고 봇 캡처는 플레이 중 프레임을 찍는다`, () => {
    assert.deepEqual(thumbnailErrors(def, game.bots), []);
    if (def.thumbnail?.image) return;
    const plan = thumbnailPlan(def, systems, game.bots);
    if (!plan.bot) return assert.equal(plan.inputs.length, 0); // 첫 화면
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
  test(`[${def.id}] UI 감사: 씬마다 첫 화면과 봇 플레이 중 버튼이 화면 안에 있고, 겹치지 않고, 방향 키로 모두 닿는다`, () => {
    const found = new Set<string>();
    const audit = (s: ReturnType<typeof createState>) => uiProblems(s, def).forEach((p) => found.add(p));
    for (const scene of Object.keys(def.scenes ?? {})) {
      const d = { ...def, startScene: scene };
      audit(step(d, systems, createState(d, 1), [])); // 첫 틱이 끝나야 카메라·첫 포커스가 자리를 잡는다
    }
    let s = createState(def, 1);
    for (let t = 0; t < maxTicks && s.status === "playing"; t++) audit((s = step(def, systems, s, policy(s, sceneDef(def, s.scene)))));
    assert.deepEqual([...found], []);
  });
}
