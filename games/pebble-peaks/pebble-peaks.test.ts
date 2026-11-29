// 게임 계약 테스트 + 규칙 테스트 (조각 줍기, 다 모으면 승리).
import assert from "node:assert/strict";
import { test } from "node:test";
import { has } from "../../engine/sim/components.ts";
import { entities } from "../../engine/sim/ecs.ts";
import { runHeadless } from "../../engine/sim/headless.ts";
import { gameContract } from "../../engine/test/contract.ts";
import { scenario } from "../../engine/test/scenario.ts";
import { collector } from "./bots.ts";
import { C, V, vars } from "./components.gen.ts";
import * as game from "./index.ts";

const { def, systems } = game;

gameContract(game, { bot: "collector" });

const started = () => scenario(game).within(120, (s) => s.scene === "play", "start 를 누르면 play 씬으로 간다", "start");

test("조작: right 를 누르면 플레이어가 오른쪽으로 움직인다", () => {
  const s = started();
  const x0 = entities(s.state).find((e) => has(e, C.player))?.pos.x ?? 0;
  s.hold("right", 30);
  const p = entities(s.state).find((e) => has(e, C.player));
  assert.ok(p && p.pos.x > x0 + 50, `위치 ${x0} → ${p?.pos.x}`);
});

test("조각에 닿으면 조각이 사라지고 score 가 1 오른다", () => {
  const s = started();
  const before = entities(s.state).filter((e) => has(e, C.shard)).length;
  s.within(300, (st) => vars(st)[V.score] === 1, "위로 가면 5초 안에 첫 조각을 줍는다", "up");
  assert.equal(entities(s.state).filter((e) => has(e, C.shard)).length, before - 1);
});

test("가만히 있으면 끝나지 않고, 조각을 다 모으면 이긴다", () => {
  const idle = runHeadless(def, systems, { seed: 1, maxTicks: 1200, policy: game.bots.idle });
  assert.equal(idle.final.status, "playing");
  const r = runHeadless(def, systems, { seed: 1, maxTicks: 3600, policy: collector });
  assert.equal(r.final.scene, "clear");
});
