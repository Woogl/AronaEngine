// 게임 계약 테스트: 공통 계약 + Coral Break 규칙 (다섯 스테이지, 단단한·폭탄·강철 벽돌, 아이템, 콤보, 조작).
import assert from "node:assert/strict";
import { test } from "node:test";
import { runHeadless } from "../../../engine/sim/headless.ts";
import { gameContract } from "../../../engine/test/contract.ts";
import { scenario } from "../../../engine/test/scenario.ts";
import { has } from "../../../engine/sim/components.ts";
import { C, vars } from "./components.gen.ts";
import { entities } from "../../../engine/sim/ecs.ts";
import type { GameDef } from "../../../engine/sim/types.ts";
import * as game from "./index.ts";

const { bots, def, systems } = game;

const FULL = 60 * 600; // 10분

gameContract(game, { bot: "sweeper" });

/** stage1 의 벽돌 배치만 바꾼 정의 (나머지 줄은 비움) */
function withStage1(rows: Record<number, string>): GameDef {
  const s1 = def.scenes!.stage1;
  const all = s1.tilemap!.rows.map((row, i) => rows[i] ?? ".".repeat(row.length));
  return { ...def, scenes: { ...def.scenes, stage1: { ...s1, tilemap: { ...s1.tilemap!, rows: all }, onWin: "victory" } } };
}

test("가만히 있으면 공을 세 번 놓쳐 게임 오버", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: 60 * 180, policy: bots.idle });
  assert.equal(r.status, "lost");
  assert.equal(r.final.scene, "gameover");
  assert.equal(r.events.filter((e) => e.type === "miss").length, 3);
});

for (const seed of [1, 2]) {
  test(`숙련 봇 (seed ${seed}): 다섯 스테이지를 모두 깨고, 아이템 네 가지·폭탄·단단한 벽돌·콤보가 실제로 나온다`, () => {
    let stages = new Set<string>(), peakBalls = 0, peakCombo = 0;
    const seen = { wide: false, laser: false, slow: false };
    const r = runHeadless(def, systems, {
      seed,
      maxTicks: FULL,
      policy: (s, d) => {
        stages.add(s.scene);
        peakBalls = Math.max(peakBalls, entities(s).filter((e) => has(e, C.ball)).length);
        const v = vars(s);
        peakCombo = Math.max(peakCombo, v.combo);
        seen.wide ||= v.wideT > 0;
        seen.laser ||= v.laserT > 0;
        seen.slow ||= v.slowT > 0;
        return bots.sweeper(s, d);
      },
    });
    assert.equal(r.status, "won", `결과 ${r.status} (${r.final.scene})`);
    assert.equal(r.final.scene, "victory");
    assert.ok(vars(r.final).score > 0, "점수가 오른다");
    stages = new Set([...stages].filter((x) => x.startsWith("stage")));
    assert.equal(stages.size, 5, [...stages].join(","));
    const types = new Set(r.events.map((e) => e.type));
    for (const t of ["wall", "paddle", "brick", "crack", "boom", "clang", "power", "laser"]) assert.ok(types.has(t), `${t} 이벤트가 없다`);
    assert.ok(peakBalls >= 3, `멀티볼 최대 ${peakBalls}개`);
    assert.ok(peakCombo >= 5, `최대 콤보 ${peakCombo}`);
    assert.deepEqual(seen, { wide: true, laser: true, slow: true });
  });
}

test("단단한 벽돌은 두 번 맞아야 깨지고, 강철 벽돌은 깨지지 않아도 스테이지가 끝난다", () => {
  const one = withStage1({ 5: "......T........", 3: "SSSSS.....SSSSS" });
  const r = runHeadless(one, systems, { seed: 1, maxTicks: 60 * 120, policy: bots.sweeper });
  assert.equal(r.status, "won");
  const crack = r.events.findIndex((e) => e.type === "crack"), brk = r.events.findIndex((e) => e.type === "brick");
  assert.ok(crack >= 0 && brk > crack, "금 간 뒤에 깨진다");
});

test("폭탄 벽돌은 둘레 벽돌을 한꺼번에 깬다 (단단한 벽돌도 금 가지 않은 채 한 번에)", () => {
  const one = withStage1({ 4: "......rrr......", 5: "......TBT......" });
  const r = runHeadless(one, systems, { seed: 1, maxTicks: 60 * 120, policy: bots.sweeper });
  assert.equal(r.status, "won");
  const boom = r.events.find((e) => e.type === "boom");
  assert.ok(boom, "폭발이 없다");
  const bricks = r.events.filter((e) => e.type === "brick");
  const blown = bricks.filter((e) => e.tick === boom.tick);
  assert.ok(blown.length >= 3, `폭발한 틱에 깨진 벽돌 ${blown.length}개`);
  assert.equal(bricks.at(-1)!.tick, boom.tick, "남은 벽돌은 폭발로 모두 깨졌다");
  const cracked = new Set(r.events.filter((e) => e.type === "crack").map((e) => e.a));
  assert.ok(blown.some((e) => e.a !== boom.a && !cracked.has(e.a)), "금 가지 않은 벽돌도 함께");
});

test("좌우 키로 패들이 움직이고 화면 밖으로 나가지 않는다", () => {
  const s = scenario(game).hold("start", 25).hold("left", 120).state;
  const p = entities(s).find((e) => has(e, C.player))!;
  assert.equal(p.pos.x, p.collider.w / 2);
  assert.equal(p.pos.y, 600);
});

test("마우스를 움직이면 패들이 그 x 로 따라간다 (세로는 그대로)", () => {
  const s = scenario(game).hold("start", 25).hold("@100,300", 20).state;
  const p = entities(s).find((e) => has(e, C.player))!;
  assert.equal(p.pos.x, 100);
  assert.equal(p.pos.y, 600);
});
