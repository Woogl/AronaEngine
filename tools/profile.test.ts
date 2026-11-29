// 프로파일러가 결과를 바꾸지 않고(해시 같음) 시스템별 시간 표를 내는지.
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { test } from "node:test";
import { builtinSystems } from "../engine/sim/systems.ts";
import { createState, hashState, step } from "../engine/sim/world.ts";
import { renderBench3dDef } from "./bench-render-def.ts";
import { profiled } from "./profile.ts";

const TICKS = 30;
const BUSY_MS = 0.2;

test("프로파일러: 감싼 시스템은 같은 결과를 내고, 표는 돈 시스템·엔진·그리기 목록을 담는다", () => {
  const def = renderBench3dDef(50);
  const prof = profiled(def, builtinSystems);
  let plain = createState(def, 1), timed = createState(def, 1);
  for (let i = 0; i < TICKS; i++) {
    plain = step(def, builtinSystems, plain, []);
    timed = step(def, prof.systems, timed, []);
  }
  assert.equal(hashState(timed), hashState(plain));
  const p = prof.rows(TICKS, 3, timed);
  assert.equal(p.entities, 51);
  assert.equal(p.msPerTick, 0.1);
  const names = p.rows.map((r) => r.name);
  assert.ok(names.includes("(엔진·봇)"));
  assert.equal(names.at(-1), "(그리기 목록)");
  const ran = p.rows.filter((r) => !r.name.startsWith("("));
  assert.deepEqual(ran.map((r) => r.name).sort(), ["clampToWorld", "move"]);
  assert.ok(ran.every((r) => r.calls === TICKS));
});

test("프로파일러: 시간을 쓴 시스템의 ms 가 잡히고, 안 불린 시스템은 표에 없다", () => {
  const def = renderBench3dDef(10);
  let spins = 0;
  const busy = () => {
    const until = performance.now() + BUSY_MS;
    while (performance.now() < until) spins++;
  };
  const prof = profiled(def, { ...builtinSystems, move: { ...builtinSystems.move, run: busy } });
  let state = createState(def, 1);
  const t0 = performance.now();
  for (let i = 0; i < TICKS; i++) state = step(def, prof.systems, state, []);
  const p = prof.rows(TICKS, performance.now() - t0, state);
  assert.ok(spins > 0);
  const move = p.rows.find((r) => r.name === "move");
  assert.ok(move && move.ms >= BUSY_MS && move.calls === TICKS);
  assert.ok(!p.rows.some((r) => r.name === "gravity"));
  const inSystems = p.rows.filter((r) => !r.name.startsWith("(")).reduce((sum, r) => sum + r.ms, 0);
  const engine = p.rows.find((r) => r.name === "(엔진·봇)");
  assert.ok(engine && Math.abs(inSystems + engine.ms - p.msPerTick) < 0.01);
});
