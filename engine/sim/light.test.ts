// light.ts 테스트: 색 섞기와 낮밤 열쇠 섞기 (기본값, 이웃한 열쇠, 하루가 이어지는 자리).
import assert from "node:assert/strict";
import { test } from "node:test";
import { lightNow, mixColor } from "./light.ts";
import type { GameDef } from "./types.ts";

const def = (light: GameDef["light"], sky?: string[]) => ({ light, ...(sky ? { backdrop: { sky } } : {}) }) as GameDef;

test("mixColor: 16진수 두 색을 섞고, 아닌 색이 끼면 앞의 색", () => {
  assert.equal(mixColor("#000", "#ffffff", 0.5), "#808080");
  assert.equal(mixColor("#102030", "#102030", 0.3), "#102030");
  assert.equal(mixColor("red", "#fff", 0.5), "red");
  assert.deepEqual([mixColor("#fff", "#000", 1.2), mixColor("#fff", "#000", Number.NaN)], ["#000000", "#ffffff"]);
});

test("lightNow: cycle 이 없으면 기본값을 채운 light 그대로", () => {
  const l = lightNow(def({ ambient: 0.3, shadow: { range: 900 } }), {});
  assert.deepEqual(l, { from: [-0.4, 0.5, 0.8], color: "#fff", ambient: 0.3, shadow: { range: 900, strength: 0.7 } });
});

test("lightNow: 시계로 이웃한 두 열쇠를 섞고, 마지막 다음은 첫 열쇠로 이어진다", () => {
  const d = def(
    {
      from: [0, 0, 1], ambient: 0.4, fog: { color: "#ffffff", start: 100, end: 200 },
      cycle: { clock: "clock", keys: [{ at: 0.25, color: "#ffffff", sky: ["#0000ff", "#ffffff"] }, { at: 0.75, color: "#000000", ambient: 0.8, from: [1, 0, 1], fog: { color: "#000000", start: 0, end: 100 }, sky: ["#000000", "#000000"] }] },
    },
    ["#0000ff", "#ffffff"],
  );
  const noon = lightNow(d, { clock: 0.25 });
  assert.deepEqual([noon.color, noon.ambient, noon.from, noon.sky], ["#ffffff", 0.4, [0, 0, 1], ["#0000ff", "#ffffff"]]);
  const half = lightNow(d, { clock: 0.5 });
  assert.equal(half.color, "#808080");
  assert.ok(Math.abs(half.ambient - 0.6) < 1e-9);
  assert.deepEqual(half.from, [0.5, 0, 1]);
  assert.deepEqual(half.fog, { color: "#808080", start: 50, end: 150 });
  assert.deepEqual(half.sky, ["#000080", "#808080"]);
  // 0.75 → (1.)25 사이의 한가운데는 시계 0 이다. 한 바퀴를 넘은 시계는 소수부만 본다
  assert.equal(lightNow(d, { clock: 0 }).color, "#808080");
  assert.equal(lightNow(d, { clock: 3.5 }).color, "#808080");
  assert.equal(lightNow(d, { clock: 0.75 }).color, "#000000");
  assert.equal(lightNow(d, { clock: Number.NaN }).color, "#808080");
});
