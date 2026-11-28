// Dusk Dash 계약: 공통 계약 + 이 게임의 규칙 (끝까지 달려 도착, 뛰지 않으면 패배, 가져온 PNG·Aseprite 그림을 쓴다).
import assert from "node:assert/strict";
import { test } from "node:test";
import { runHeadless } from "../../engine/sim/headless.ts";
import { gameContract } from "../../engine/test/contract.ts";
import * as game from "./index.ts";

const { bots, def, systems } = game;
const MAX = 60 * 90;

gameContract(game, { bot: "hopper" });

test("코스: 숙련 봇이 등대까지 달려 클리어하고 불씨를 모아 최고 기록을 남긴다", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: MAX, policy: bots.hopper });
  assert.equal(r.status, "won", `상태 ${r.status}, ${r.ticks}틱, dist ${r.vars.dist}/${r.vars.goal}`);
  assert.equal(r.final.scene, "clear");
  assert.ok(r.vars.embers >= 20, `불씨 ${r.vars.embers}`);
  assert.equal(r.vars.best, r.vars.embers);
});

test("코스: 뛰지 않으면 첫 구덩이에 빠져 진다", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: MAX, policy: bots.idle });
  assert.equal(r.status, "lost");
  assert.equal(r.final.scene, "over");
  assert.ok(r.events.some((e) => e.type === "fell"));
});

test("코스: 가시덤불에 닿으면 진다 (첫 구덩이만 넘고 더 뛰지 않는다)", () => {
  let jumps = 0;
  const r = runHeadless(def, systems, {
    seed: 1,
    maxTicks: MAX,
    policy: (s, d) => {
      const a = jumps < 1 ? bots.hopper(s, d) : s.scene === "run" ? [] : ["jump"];
      if (s.scene === "run" && s.events.some((e) => e.type === "land")) jumps++;
      return a;
    },
  });
  assert.equal(r.status, "lost");
  assert.ok(r.events.some((e) => e.type === "spiked"), `이벤트 ${[...new Set(r.events.map((e) => e.type))].join(",")}`);
});

test("저장: 이전 최고 기록보다 낮으면 유지된다", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: MAX, policy: bots.hopper, saved: { best: 999 } });
  assert.equal(r.status, "won");
  assert.equal(r.vars.best, 999);
});

test("타이틀: 누르지 않으면 시작하지 않는다", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: 300, policy: () => [] });
  assert.equal(r.final.scene, "title");
});

test("카메라 줌: 땅에서는 가깝게, 뛰어오르면 넓게 본다", () => {
  const inputs = [...Array(25).fill(["jump"]), ...Array(60).fill([]), ...Array(12).fill(["jump"])];
  const ground = runHeadless(def, systems, { seed: 1, maxTicks: 80, inputs });
  assert.equal(ground.vars.camZoom, 1.1);
  const air = runHeadless(def, systems, { seed: 1, maxTicks: inputs.length, inputs });
  assert.equal(air.vars.camZoom, 1);
  assert.ok(air.final.camera.zoom < ground.final.camera.zoom, "카메라가 따라 넓어진다");
});

test("그림: 주인공은 Aseprite 에서 가져온 애니메이션, 먼 배경은 가져온 PNG 다", () => {
  assert.deepEqual(def.animations?.hero_run?.frameMs, [70, 90, 70, 70, 90, 70]);
  assert.deepEqual(def.animations?.hero_big_run?.frameMs, [70, 90, 70, 70, 90, 70]);
  assert.deepEqual(def.sprites?.hero_0, { image: "hero", frame: [0, 0, 48, 48] }); // 게임 안 크기 (2배로 그린 시트)
  assert.deepEqual(def.sprites?.hero_big_0, { image: "hero_big", frame: [0, 0, 96, 96] }); // 타이틀 화면 크기
  assert.deepEqual(def.sprites?.mesa, { image: "mesa", frame: [0, 0, 256, 96] });
  assert.deepEqual(Object.keys(def.images ?? {}).sort(), ["dunes", "hero", "hero_big", "mesa"]);
});
