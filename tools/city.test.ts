// 도시 생성기 테스트: 같은 seed 는 같은 도시, 길 문자는 이어진 쪽대로, 합친 블록 뒤에도 길이 모두 이어지고 막다른 길이 없다, 구역·배치, 잘못된 레시피는 까닭을 알린다.
import assert from "node:assert/strict";
import { test } from "node:test";
import { cityToTilemap } from "./city.ts";

const ROADS: Record<string, string> = { ew: "-", ns: "|", nesw: "+", esw: "T", nsw: "(", new: "^", nes: ")", es: "[", sw: "]", ne: "{", nw: "}" };
const legend = Object.fromEntries([..."-|+T(^)[]{}=:abcxyz"].map((ch) => [ch, { prefab: `p${ch.charCodeAt(0)}` }]));
const recipe = (more: Record<string, unknown> = {}) => ({
  tileSize: 100,
  legend,
  seed: 7,
  blocks: [6, 5],
  lot: [3, 2],
  roads: ROADS,
  zebra: { ew: "=", ns: ":", chance: 1 },
  zones: [
    { within: 0.4, north: "a", south: "b", inner: "c" },
    { north: "x", south: "y", inner: "z" },
  ],
  ...more,
});
const ok = (r: ReturnType<typeof cityToTilemap>) => {
  assert.deepEqual(r.errors, []);
  return r.tilemap!.rows;
};
const roadChars = new Set([...Object.values(ROADS), "=", ":"]);
/** 칸 (x, y) 가 길인가 */
const isRoad = (rows: string[], x: number, y: number) => roadChars.has(rows[y]?.[x] ?? " ");

test("도시: 크기는 블록 × (lot + 1) + 1, 같은 seed 는 같은 도시이고 seed 가 다르면 다르다", () => {
  const rows = ok(cityToTilemap(recipe()));
  assert.equal(rows.length, 5 * 3 + 1);
  assert.ok(rows.every((r) => r.length === 6 * 4 + 1));
  assert.deepEqual(ok(cityToTilemap(recipe())), rows);
  assert.notDeepEqual(ok(cityToTilemap(recipe({ seed: 8, merge: 0.5 }))), ok(cityToTilemap(recipe({ seed: 9, merge: 0.5 }))));
});

test("도시: 길 문자는 이어진 쪽대로 (곧은 길·굽은 길·세 갈래·네거리), 횡단보도는 블록 한 변의 가운데 곧은 길에", () => {
  const rows = ok(cityToTilemap(recipe()));
  assert.equal(rows[0][0], "[", "북서 모서리: 동·남으로 이어진 굽은 길");
  assert.equal(rows[0][rows[0].length - 1], "]");
  assert.equal(rows[rows.length - 1][0], "{");
  assert.equal(rows[0][4], "T", "북쪽 둘레의 갈림길: 북쪽이 막힌 세 갈래");
  assert.equal(rows[3][4], "+", "안쪽 갈림길: 네거리");
  assert.equal(rows[0][2], "=", "블록 한 변(3칸)의 가운데 = 둘째 칸");
  assert.equal(rows[0][1], "-");
  assert.equal(rows[1][0], ":", "블록 한 변(2칸)의 가운데 = 첫째 칸");
  for (let y = 0; y < rows.length; y++)
    for (let x = 0; x < rows[y].length; x++) {
      const ch = rows[y][x];
      if (!roadChars.has(ch) || ch === "=" || ch === ":") continue;
      const key = [[0, -1, "n"], [1, 0, "e"], [0, 1, "s"], [-1, 0, "w"]].filter(([dx, dy]) => isRoad(rows, x + Number(dx), y + Number(dy))).map((s) => s[2]).join("");
      assert.equal(ch, ROADS[key], `(${x}, ${y}) 이어진 쪽 ${key}`);
    }
});

test("도시: merge 로 블록을 합쳐도 길은 모두 이어지고 막다른 길이 없으며, 둘레 길은 남는다", () => {
  const plain = ok(cityToTilemap(recipe())), rows = ok(cityToTilemap(recipe({ merge: 0.6 })));
  const count = (rs: string[]) => rs.join("").split("").filter((ch) => roadChars.has(ch)).length;
  assert.ok(count(rows) < count(plain), `길 칸 ${count(rows)} < ${count(plain)}`);
  const all: number[] = [];
  for (let y = 0; y < rows.length; y++)
    for (let x = 0; x < rows[y].length; x++) {
      if (!isRoad(rows, x, y)) continue;
      all.push(y * 100 + x);
      const ways = [[0, -1], [1, 0], [0, 1], [-1, 0]].filter(([dx, dy]) => isRoad(rows, x + dx, y + dy)).length;
      assert.ok(ways >= 2, `(${x}, ${y}) 막다른 길`);
    }
  const seen = new Set([all[0]]), todo = [all[0]];
  for (let at = todo.pop(); at !== undefined; at = todo.pop())
    for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) {
      const x = (at % 100) + dx, y = Math.floor(at / 100) + dy;
      if (isRoad(rows, x, y) && !seen.has(y * 100 + x)) seen.add(y * 100 + x), todo.push(y * 100 + x);
    }
  assert.equal(seen.size, all.length, "모든 길이 이어진다");
  for (let x = 0; x < rows[0].length; x++) assert.ok(isRoad(rows, x, 0) && isRoad(rows, x, rows.length - 1), "둘레 길");
});

test("도시: 블록 안 북쪽 줄은 north, 남쪽 줄은 south 문자이고, 가운데 블록과 가장자리 블록의 구역이 다르다", () => {
  const rows = ok(cityToTilemap(recipe({ blocks: [7, 7] })));
  // 가운데 블록 (3, 3): x 13..15, 북쪽 줄 y 10, 남쪽 줄 y 11. 모서리 블록 (0, 0): x 1..3, y 1·2
  assert.equal(rows[10].slice(13, 16), "aaa");
  assert.equal(rows[11].slice(13, 16), "bbb");
  assert.equal(rows[1].slice(1, 4), "xxx");
  assert.equal(rows[2].slice(1, 4), "yyy");
});

test("도시: scatter 는 on 문자 칸마다 칸 가운데 + at 자리에 프리팹을 놓고, chance 만큼만 놓는다", () => {
  const r = cityToTilemap(recipe({ scatter: [{ prefab: "lamp", on: "+", at: [[-40, -40], [40, 40]] }, { prefab: "coin", on: "abc", chance: 0.5 }] }));
  const rows = ok(r), crosses = rows.join("").split("+").length - 1, lots = rows.join("").replace(/[^abc]/g, "").length;
  const lamps = r.initial.filter((e) => e.prefab === "lamp"), coins = r.initial.filter((e) => e.prefab === "coin");
  assert.equal(lamps.length, crosses * 2);
  assert.deepEqual(lamps[0].pos, { x: 4 * 100 + 50 - 40, y: 3 * 100 + 50 - 40 }, "첫 네거리 (4, 3) 의 북서");
  assert.ok(coins.length > lots * 0.25 && coins.length < lots * 0.75, `주울 것 ${coins.length} / ${lots}`);
});

test("도시: 잘못된 레시피는 항목마다 까닭을 알리고 타일맵을 내지 않는다", () => {
  const bad = cityToTilemap(recipe({ blocks: [0, 2], seed: -1, roads: { ...ROADS, ew: "?", up: "-" }, zones: [{ within: 2, north: "a", south: "", inner: "c" }, { within: 0.5, north: "x", south: "y", inner: "z" }], merge: 3, extra: 1 }));
  assert.equal(bad.tilemap, undefined);
  const text = bad.errors.join("\n");
  for (const re of [/blocks: \[가로, 세로\]/, /seed: 0 이상/, /roads\.ew: legend 에 있는 문자/, /roads\.up: 모르는 열쇠/, /zones\[0\]\.within: 0\.\.1/, /zones\[0\]\.south: 문자를 하나 이상/, /zones\[1\]\.within: 마지막 구역은 적지 않는다/, /merge: 0\.\.1/, /extra: 모르는 항목/]) assert.match(text, re);
  assert.match(cityToTilemap(recipe({ blocks: [200, 2] })).errors.join(), /너무 크다/);
  assert.match(cityToTilemap(recipe({ seed: 2 ** 32 })).errors.join(), /seed: 0 이상 4294967295 이하/);
});

test("도시: 한 변 500칸 도시도 1초 안에 만든다 (블록을 모두 합쳐 봐도)", () => {
  const t = performance.now();
  const rows = ok(cityToTilemap(recipe({ blocks: [100, 100], lot: [4, 4], merge: 1, zebra: undefined })));
  assert.equal(rows.length, 501);
  assert.ok(performance.now() - t < 1000, `${Math.round(performance.now() - t)}ms`);
});
