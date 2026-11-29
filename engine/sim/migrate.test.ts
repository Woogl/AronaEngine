// game.json 형식 버전: 옛 버전을 한 버전씩 올리고, 올릴 수 없는 정의는 이유와 함께 거부한다.
import assert from "node:assert/strict";
import { test } from "node:test";
import { MIGRATIONS, migrateDef, SCHEMA_VERSION } from "./migrate.ts";

test("지금 버전의 정의는 그대로 돌려준다", () => {
  const def = { schemaVersion: SCHEMA_VERSION, id: "t" };
  const r = migrateDef(def);
  assert.deepEqual(r.errors, []);
  assert.equal(r.def, def);
  assert.equal(r.from, SCHEMA_VERSION);
});

test("옛 버전은 한 버전씩 차례로 올리고 schemaVersion 을 지금 버전으로 적는다", () => {
  const steps = {
    0: (d: Record<string, unknown>) => ({ ...d, a: 1 }),
    1: (d: Record<string, unknown>) => ({ ...d, b: Number(d.a) + 1 }),
  };
  const r = migrateDef({ schemaVersion: 0, id: "t" }, steps, 2);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.def, { schemaVersion: 2, id: "t", a: 1, b: 2 });
  assert.equal(r.from, 0);
  assert.deepEqual(migrateDef({ schemaVersion: 1, id: "t", a: 5 }, steps, 2).def, { schemaVersion: 2, id: "t", a: 5, b: 6 });
});

test("버전이 없거나 엔진보다 새것이거나 올릴 길이 없으면 거부한다", () => {
  assert.match(migrateDef({ id: "t" }).errors[0], /schemaVersion: 정수 필요/);
  assert.match(migrateDef({ schemaVersion: "1" }).errors[0], /정수 필요/);
  assert.match(migrateDef({ schemaVersion: 1.5 }).errors[0], /정수 필요/);
  assert.match(migrateDef({ schemaVersion: SCHEMA_VERSION + 1 }).errors[0], /까지만 읽는다/);
  assert.match(migrateDef({ schemaVersion: 0 }, {}, 1).errors[0], /0 → 1 마이그레이션이 없다/);
});

test("MIGRATIONS 는 버전 1 부터 지금 버전 바로 전까지 빠짐없이 있다 (1.0 이후의 모든 옛 버전을 올릴 수 있다)", () => {
  assert.deepEqual(Object.keys(MIGRATIONS).map(Number).sort((a, b) => a - b), Array.from({ length: SCHEMA_VERSION - 1 }, (_, i) => i + 1));
});
