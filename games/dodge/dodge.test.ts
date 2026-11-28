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

gameContract(game, { bot: "greedy" });

test("게임 오버·승리: 가만히 있으면 결국 지고, 숙련 봇은 이길 수 있다", () => {
  const lose = runHeadless(def, systems, { seed: 1, maxTicks: MAX, policy: bots.idle });
  assert.equal(lose.status, "lost");
  assert.equal(lose.final.scene, "gameover");
  const win = runHeadless(def, systems, { seed: 1, maxTicks: MAX, policy: bots.greedy });
  assert.equal(win.status, "won");
  assert.equal(win.final.scene, "victory");
});

test("무적 시간: 맞은 직후 90틱 동안은 다시 맞지 않는다", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: MAX, policy: bots.idle });
  const hits = r.events.filter((e) => e.type === "hurt").map((e) => e.tick);
  assert.ok(hits.length >= 2, `피격 ${hits.length}번`);
  for (let i = 1; i < hits.length; i++) assert.ok(hits[i] - hits[i - 1] >= 90, `연속 피격 간격 ${hits[i] - hits[i - 1]}틱`);
});

test("포인터: 클릭으로 끌면 우주선이 따라간다", () => {
  // 타이틀에서 시작 → 플레이 씬에서 화면 왼쪽 위를 누르고 있음
  const inputs = [...Array(25).fill(["start"]), ...Array(60).fill(["steer", "@60,300"])];
  const r = runHeadless(def, systems, { seed: 1, maxTicks: inputs.length, inputs });
  const p = entities(r.final).find((e) => has(e, C.player))!;
  assert.ok(p.pos.x < 120 && p.pos.y < 380, `위치 ${p.pos.x},${p.pos.y}`);
});

test("트윈 연출: 운석은 구르고, 먹은 보석 자리에 커지며 사라지는 잔상이 남았다 없어진다", () => {
  const full = runHeadless(def, systems, { seed: 1, maxTicks: MAX, policy: bots.greedy });
  const pickup = full.events.find((e) => e.type === "pickup")!;
  const at = (tick: number) => entities(runHeadless(def, systems, { seed: 1, maxTicks: tick, inputs: full.replay.inputs }).final);
  const pops = at(pickup.tick + 5).filter((e) => has(e, C.pop));
  assert.equal(pops.length, 1);
  assert.ok(Number(pops[0].components.look.scale) > 1 && Number(pops[0].components.look.alpha) < 1);
  assert.equal(at(pickup.tick + 30).filter((e) => has(e, C.pop)).length, 0, "수명이 끝나면 사라진다");
  const rocks = at(pickup.tick).filter((e) => has(e, C.rock) || has(e, C.boulder));
  assert.ok(rocks.length > 0 && rocks.some((e) => e.components.look.angle !== 0));
});
