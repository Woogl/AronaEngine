// 렌더 벤치 정의(2D·3D)가 검증기를 통과하고 n 개를 만드는지 (CI 는 벤치 자체를 돌리지 않으므로 정의가 엔진 변경에 뒤처지지 않게).
import assert from "node:assert/strict";
import { test } from "node:test";
import { entities } from "../engine/sim/ecs.ts";
import { builtinSystems } from "../engine/sim/systems.ts";
import { validateDef } from "../engine/sim/validate.ts";
import { createState, step } from "../engine/sim/world.ts";
import { buildFrame, MESH_STRIDE } from "../engine/sim/draw.ts";
import { renderBench3dDef, renderBenchDef } from "./bench-render-def.ts";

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
  const meshes = buildFrame(def, s).cmds.flatMap((c) => (c.k === "mesh" ? [c] : []));
  assert.equal(meshes.length, 5, "그림마다 명령 하나 (네 가지 입체 + 바닥 판)");
  assert.equal(meshes.reduce((n, c) => n + c.at.length / MESH_STRIDE, 0), 201);
});
