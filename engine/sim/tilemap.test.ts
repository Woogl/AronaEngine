// 타일맵 조회: raycast 가 지나는 칸 순서대로 첫 solid 를 찾는지. (타일 벽을 돌아가는 길 찾기는 nav.test.ts)
import assert from "node:assert/strict";
import { test } from "node:test";
import { raycast } from "./tilemap.ts";
import type { GameDef } from "./types.ts";

const TS = 10;
const map = (rows: string[]) => ({ tilemap: { tileSize: TS, legend: { "#": { solid: true }, "^": { hazard: true } }, rows } }) as unknown as GameDef;

test("raycast: 가로·세로·대각선으로 처음 만나는 solid 칸과 들어간 점", () => {
  const m = map(["..........", "....#.....", "..........", "..........", "....#....."]);
  assert.deepEqual(raycast(m, { x: 5, y: 15 }, { x: 95, y: 15 }), { x: 40, y: 15, tx: 4, ty: 1 }, "오른쪽으로");
  assert.deepEqual(raycast(m, { x: 95, y: 15 }, { x: 5, y: 15 }), { x: 50, y: 15, tx: 4, ty: 1 }, "왼쪽으로는 반대 면에서 들어간다");
  assert.deepEqual(raycast(m, { x: 45, y: 35 }, { x: 45, y: 5 }), { x: 45, y: 20, tx: 4, ty: 1 }, "위로");
  assert.equal(raycast(m, { x: 5, y: 25 }, { x: 95, y: 25 }), undefined, "빈 줄은 막히지 않는다");
  assert.equal(raycast(m, { x: 5, y: 15 }, { x: 35, y: 15 }), undefined, "벽 앞에서 끝나면 막히지 않는다");
  assert.deepEqual(raycast(m, { x: 5, y: 5 }, { x: 45, y: 5 }), undefined, "칸 경계를 여러 번 건너도");
  assert.equal(raycast(map(["....#"]), { x: 3, y: 5 }, { x: 49, y: 5 })?.x, 40, "들어간 점은 칸 경계 그대로 (건넌 칸 수만큼 오차가 쌓이지 않는다)");
  const hit = raycast(m, { x: 5, y: 5 }, { x: 95, y: 25 }); // x 40 에서 y 12.8: 칸 (4, 1) 왼쪽 면
  assert.ok(hit && hit.tx === 4 && hit.ty === 1 && hit.x === 40 && Math.abs(hit.y - (5 + (35 * 20) / 90)) < 1e-9, `비스듬히 (${JSON.stringify(hit)})`);
  assert.equal(raycast(m, { x: 5, y: 5 }, { x: 95, y: 45 }), undefined, "칸 (4, 1) 아래·칸 (4, 4) 위로 지나가면 막히지 않는다");
});

test("raycast: 대각선으로 붙은 두 칸 사이 틈으로 새지 않고, 시작 칸이 solid 면 시작점", () => {
  const m = map(["#.", ".#"]);
  assert.ok(raycast(m, { x: 15, y: 5 }, { x: 5, y: 15 }), "모서리를 정확히 지나도 막힌다");
  assert.deepEqual(raycast(m, { x: 3, y: 3 }, { x: 5, y: 5 }), { x: 3, y: 3, tx: 0, ty: 0 });
  assert.equal(raycast(map(["^^", "^^"]), { x: 1, y: 1 }, { x: 19, y: 19 }), undefined, "hazard 는 가리지 않는다");
});

test("raycast: 타일맵이 없거나 좌표가 유한하지 않으면 undefined (멈추지 않는다)", () => {
  assert.equal(raycast({} as GameDef, { x: 0, y: 0 }, { x: 10, y: 10 }), undefined);
  const m = map(["..", ".."]);
  for (const bad of [Number.NaN, Infinity, -Infinity]) {
    assert.equal(raycast(m, { x: bad, y: 0 }, { x: 10, y: 10 }), undefined);
    assert.equal(raycast(m, { x: 0, y: 0 }, { x: 10, y: bad }), undefined);
  }
  assert.equal(raycast(m, { x: 5, y: 5 }, { x: 5, y: 5 }), undefined, "길이 0");
  assert.equal(raycast(m, { x: -500, y: 5 }, { x: 500, y: 5 }), undefined, "맵 밖에서 맵 밖으로 (빈 칸으로 본다)");
});
