// 게임 계약 테스트. 게임 규칙을 만들면 이겨야 하는 조건·져야 하는 조건을 테스트로 더한다.
import assert from "node:assert/strict";
import { test } from "node:test";
import { runHeadless } from "../../engine/sim/headless.ts";
import { gameContract } from "../../engine/test/contract.ts";
import { has } from "../../engine/sim/components.ts";
import { entities } from "../../engine/sim/ecs.ts";
import { C } from "./components.gen.ts";
import * as game from "./index.ts";

const { def, systems } = game;

gameContract(game, { bot: "forager" });

test("조작: 시작 후 right 를 누르면 플레이어가 오른쪽으로 움직인다", () => {
  const inputs = [...Array(25).fill(["start"]), ...Array(30).fill(["right"])];
  const r = runHeadless(def, systems, { seed: 1, maxTicks: inputs.length, inputs });
  const p = entities(r.final).find((e) => has(e, C.player));
  assert.ok(p && p.pos.x > 480, `위치 ${p?.pos.x}`);
});
