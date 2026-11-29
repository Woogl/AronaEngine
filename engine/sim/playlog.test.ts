// 플레이 기록: 입력 줄이기·풀기, 오래된 판 버리기, 파일 꼴 확인, 기록한 판의 재현
import assert from "node:assert/strict";
import { test } from "node:test";
import { runHeadless } from "./headless.ts";
import { addRound, asPlayLog, packInputs, replayRound, unpackRuns, type PlayRound } from "./playlog.ts";
import { system } from "./params.ts";
import { builtinSystems } from "./systems.ts";
import { hashState } from "./world.ts";
import type { GameDef } from "./types.ts";

test("packInputs: 같은 입력이 이어지는 틱을 한 묶음으로, unpackRuns 가 그대로 되돌린다", () => {
  const inputs = [[], [], ["right"], ["right"], ["right", "jump"], ["right"], [], ["@10,20"]];
  const runs = packInputs(inputs);
  assert.deepEqual(runs, [[2], [2, "right"], [1, "right", "jump"], [1, "right"], [1], [1, "@10,20"]]);
  assert.deepEqual(unpackRuns(runs), inputs);
  assert.deepEqual(packInputs([]), []);
});

const round = (seed: number, ticks = 1): PlayRound => ({ build: "b", seed, runs: [[ticks, "right"]], hash: "h" });

test("addRound: 상한을 넘으면 오래된 판부터 버리고 새 판은 남긴다", () => {
  const one = JSON.stringify([round(1)]).length;
  let log = { game: "g", rounds: [] as PlayRound[] };
  for (const seed of [1, 2, 3]) log = addRound(log, round(seed), one * 2 + 1);
  assert.deepEqual(log.rounds.map((r) => r.seed), [2, 3]);
  assert.deepEqual(addRound(log, round(4), 1).rounds.map((r) => r.seed), [4]);
});

test("asPlayLog: PlayLog 꼴만 받는다", () => {
  assert.deepEqual(asPlayLog({ game: "g", rounds: [round(1)] }), { game: "g", rounds: [round(1)] });
  for (const bad of [null, [], { game: "g" }, { game: "g", rounds: [{ seed: 1, inputs: [] }] }, { game: "g", rounds: [{ ...round(1), runs: [[0, "a"]] }] }, { game: "g", rounds: [{ ...round(1), runs: [["a"]] }] }])
    assert.equal(asPlayLog(bad), undefined);
});

test("replayRound: 기록한 판을 다시 돌리면 같은 해시, 판이 끝난 뒤 입력은 버린다", () => {
  const def: GameDef = {
    id: "g",
    title: "g",
    description: "g",
    tickRate: 60,
    world: { width: 100, height: 100, background: "#000" },
    actions: { right: { keys: ["d"] } },
    vars: { best: 0 },
    save: { vars: ["best"] },
    components: {},
    prefabs: {},
    initial: [],
    systems: [{ use: "rule" }],
  };
  const systems = {
    ...builtinSystems,
    rule: system({}, "테스트: 5틱에 지고, 그때까지 난수를 더한다", (ctx) => {
      ctx.game.vars.best = Number(ctx.game.vars.best) + ctx.rng.int(0, 1000);
      if (ctx.game.tick >= 4) ctx.game.status = "lost";
    }),
  };
  const run = runHeadless(def, systems, { seed: 3, maxTicks: 100, inputs: [], saved: { best: 7 } });
  assert.equal(run.status, "lost");
  const rec: PlayRound = { build: "b", seed: 3, saved: { best: 7 }, runs: [[run.ticks + 50]], hash: run.hash };
  const again = replayRound(def, systems, rec);
  assert.equal(again.tick, run.ticks);
  assert.equal(hashState(again), run.hash);
  assert.notEqual(hashState(replayRound(def, systems, { ...rec, seed: 4 })), run.hash);
  // 값을 고친 판: 고친 State 에서 시작해 그 뒤 입력만 돌린다 (seed 는 쓰지 않는다)
  const mid = replayRound(def, systems, { ...rec, runs: [[2]] });
  const edited = { ...mid, vars: { ...mid.vars, best: 1000 } };
  const tail = replayRound(def, systems, { ...rec, seed: 99, start: edited, runs: [[50]] });
  assert.equal(tail.tick, run.ticks);
  assert.equal(tail.status, "lost");
  assert.ok(Number(tail.vars.best) >= 1000);
  assert.equal(hashState(replayRound(def, systems, { ...rec, seed: 1, start: edited, runs: [[50]] })), hashState(tail));
  assert.equal(asPlayLog({ game: "g", rounds: [{ ...rec, start: edited }] })?.rounds[0].start, edited);
  assert.equal(asPlayLog({ game: "g", rounds: [{ ...rec, start: 3 }] }), undefined);
  assert.equal(asPlayLog({ game: "g", rounds: [{ ...rec, start: { tick: 1 } }] }), undefined);
  // 큰 시작 상태를 가진 판이 그 앞의 판을 밀어내지 않는다. 그런 판은 최근 둘만 남긴다
  let log = { game: "g", rounds: [round(1)] };
  const limit = JSON.stringify([round(1), round(2), round(3), round(4)]).length;
  for (const seed of [2, 3, 4]) log = addRound(log, { ...round(seed), start: edited }, limit);
  assert.deepEqual(log.rounds.map((r) => r.seed), [1, 3, 4]);
});
