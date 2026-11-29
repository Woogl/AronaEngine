// State 형식 측정(bench-state-core.ts)이 작은 크기로 끝까지 도는지 (CI 는 벤치 자체를 돌리지 않으므로 엔진 변경에 뒤처지지 않게).
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import { test } from "node:test";
import { benchState, type Host } from "./bench-state-core.ts";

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
