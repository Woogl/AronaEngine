// 렌더 벤치 정의(2D·3D)가 검증기를 통과하고 n 개를 만드는지, State 형식 측정이 도는지 (CI 는 벤치 자체를 돌리지 않으므로 정의가 엔진 변경에 뒤처지지 않게).
import assert from "node:assert/strict";
import { test } from "node:test";
import { entities } from "../engine/sim/ecs.ts";
import { builtinSystems } from "../engine/sim/systems.ts";
import { validateDef } from "../engine/sim/validate.ts";
import { createState, step } from "../engine/sim/world.ts";
import { performance } from "node:perf_hooks";
import { buildFrame } from "../engine/sim/draw.ts";
import { renderBench3dDef, renderBenchDef } from "./bench-render-def.ts";
import { benchState, type Host } from "./bench-state-core.ts";

test("렌더 벤치 정의: 검증 통과, 스프라이트 n 개가 월드 안에서 움직인다", () => {
  const def = renderBenchDef(200);
  assert.deepEqual(validateDef(def, builtinSystems), []);
  let s = createState(def, 1);
  const before = entities(s).map((e) => e.pos.x);
  for (let i = 0; i < 120; i++) s = step(def, builtinSystems, s, []);
  const es = entities(s);
  assert.equal(es.length, 200);
  assert.ok(es.every((e) => e.sprite && def.sprites?.[e.sprite]));
  assert.ok(es.every((e) => e.pos.x >= 0 && e.pos.x <= def.world.width && e.pos.y >= 0 && e.pos.y <= def.world.height));
  assert.ok(es.some((e, i) => e.pos.x !== before[i]));
});

test("3D 렌더 벤치 정의: 검증 통과, 입체 n 개 + 바닥 판이 mesh 명령으로 그려진다", () => {
  const def = renderBench3dDef(200);
  assert.deepEqual(validateDef(def, builtinSystems), []);
  let s = createState(def, 1);
  const before = entities(s).map((e) => e.pos.x);
  for (let i = 0; i < 120; i++) s = step(def, builtinSystems, s, []);
  const es = entities(s);
  assert.equal(es.length, 201);
  assert.ok(es.every((e) => e.pos.x >= 0 && e.pos.x <= def.world.width && e.pos.y >= 0 && e.pos.y <= def.world.height));
  assert.ok(es.some((e, i) => e.pos.x !== before[i]));
  assert.equal(buildFrame(def, s).cmds.filter((c) => c.k === "mesh").length, 201);
});

test("State 형식 측정: 작은 크기로 모든 줄이 숫자를 낸다 (워커 대신 같은 스레드에서 구조 복제)", async () => {
  const host: Host = {
    now: () => performance.now(),
    echo: () => ({
      send: async (v, transfer, parse) => {
        const got: unknown = structuredClone(v, { transfer: transfer ?? [] });
        if (parse) JSON.parse(got as string);
      },
      close: () => {},
    }),
  };
  const r = await benchState(50, host, 1);
  assert.equal(r.entities, 51);
  assert.ok(r.rows.length >= 10);
  for (const row of r.rows) {
    assert.ok([row.plain, row.numeric, row.typed].some((v) => v !== null), row.name);
    for (const v of [row.plain, row.numeric, row.typed]) assert.ok(v === null || (Number.isFinite(v) && v >= 0), row.name);
  }
});
