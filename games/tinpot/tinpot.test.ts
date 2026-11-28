// 게임 계약 테스트: 공통 계약 + 런앤건 동작 (사격으로 처치·밟기·보스·가만히 있으면 패배)
import assert from "node:assert/strict";
import { test } from "node:test";
import { runHeadless } from "../../engine/sim/headless.ts";
import { gameContract } from "../../engine/test/contract.ts";
import * as game from "./index.ts";

const { bots, def, systems } = game;
const MAX = 60 * 240;

gameContract(game, { bot: "commando" });

test("타이틀: 시작을 누르지 않으면 출격하지 않는다", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: 600, policy: () => [] });
  assert.equal(r.status, "playing");
  assert.equal(r.final.scene, "title");
});

test("임무: 쏘며 끝까지 달려 기어헐크를 부수면 승리 화면 (헤비·구급상자·최고 기록)", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: MAX, policy: bots.commando });
  assert.equal(r.status, "won", `상태 ${r.status}, ${r.ticks}틱, 씬 ${r.final.scene}, 보스 피해 ${r.vars.bossDmg}`);
  assert.equal(r.final.scene, "victory");
  const boss = def.prefabs.boss.components?.health?.hp;
  assert.equal(r.vars.bossDmg, boss, "보스 피해 = 보스 hp");
  assert.ok(r.events.filter((e) => e.type === "kill").length >= 10, "적을 쓰러뜨린다");
  assert.equal(r.events.filter((e) => e.type === "mode").length, 2, "보스 단계가 phase2·phase3 로 바뀐다");
  for (const type of ["powerup", "heal", "fire"]) assert.ok(r.events.some((e) => e.type === type), `${type} 이벤트`);
  assert.equal(r.vars.best, r.vars.score, "최고 기록 갱신");
});

test("밟기: 제자리에서 뛰기만 해도 다가오는 볼트봇을 밟아 쓰러뜨린다", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: 60 * 20, policy: () => ["jump"] });
  const stomp = r.events.find((e) => e.type === "stomp");
  assert.ok(stomp, "밟기");
  assert.ok(r.events.some((e) => e.type === "kill" && e.a === stomp.b), "밟힌 볼트봇이 쓰러진다");
});

test("가만히 있으면 맞기만 하고 이기지 못한다 (무적 시간 동안은 다시 맞지 않는다)", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: MAX, policy: bots.idle });
  assert.notEqual(r.status, "won");
  const hurts = r.events.filter((e) => e.type === "hurt").map((e) => e.tick);
  assert.ok(hurts.length >= 2 && r.vars.lives < 3, `피격 ${hurts.length}번, 목숨 ${r.vars.lives}`);
  const blink = Number(def.systems.find((x) => x.use === "hurt")?.with?.blinkTicks);
  for (let i = 1; i < hurts.length; i++) assert.ok(hurts[i] - hurts[i - 1] >= blink, `연속 피격 간격 ${hurts[i] - hurts[i - 1]}틱`);
});
