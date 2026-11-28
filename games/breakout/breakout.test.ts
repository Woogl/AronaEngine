// 게임 계약 테스트. AI는 게임을 수정할 때마다 이 테스트가 통과하는지 확인한다.
import assert from "node:assert/strict";
import { test } from "node:test";
import { runHeadless } from "../../engine/sim/headless.ts";
import { gameContract } from "../../engine/test/contract.ts";
import { has } from "../../engine/sim/components.ts";
import { C } from "./components.gen.ts";
import { entities } from "../../engine/sim/ecs.ts";
import * as game from "./index.ts";

const { bots, def, systems } = game;

const MAX = 60 * 180; // 3분

gameContract(game, { bot: "tracker" });

test("가만히 있으면 공을 세 번 놓쳐 게임 오버", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: MAX, policy: bots.idle });
  assert.equal(r.status, "lost");
  assert.equal(r.final.scene, "gameover");
  assert.equal(r.events.filter((e) => e.type === "miss").length, 3);
});

test("공은 벽과 패들에 튕기고 벽돌을 깨면 점수가 오른다", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: 60 * 20, policy: bots.tracker });
  const types = new Set(r.events.map((e) => e.type));
  for (const t of ["wall", "paddle", "brick"]) assert.ok(types.has(t), `${t} 이벤트가 없다`);
  assert.ok(r.final.vars.score > 0, `점수 ${r.final.vars.score}`);
});

test("벽돌을 모두 깨면 승리 화면으로 간다", () => {
  // 플레이 씬에 들어간 뒤 벽돌만 남기지 않은 상태를 만들기 어려우므로, 서브 직전 벽돌을 지우는 대신 정의에서 한 줄만 남긴다
  const rows = def.scenes!.play.tilemap!.rows.map((row, i) => (i === 7 ? row.slice(0, 1) + ".".repeat(row.length - 1) : ".".repeat(row.length)));
  const one = { ...def, scenes: { ...def.scenes, play: { ...def.scenes!.play, tilemap: { ...def.scenes!.play.tilemap!, rows } } } };
  const r = runHeadless(one, systems, { seed: 1, maxTicks: MAX, policy: bots.tracker });
  assert.equal(r.status, "won");
  assert.equal(r.final.scene, "victory");
});

test("좌우 키로 패들이 움직이고 화면 밖으로 나가지 않는다", () => {
  const inputs = [...Array(25).fill(["start"]), ...Array(120).fill(["left"])];
  const r = runHeadless(def, systems, { seed: 1, maxTicks: inputs.length, inputs });
  const p = entities(r.final).find((e) => has(e, C.player))!;
  assert.equal(p.pos.x, p.size.x / 2);
  assert.equal(p.pos.y, 600);
});
