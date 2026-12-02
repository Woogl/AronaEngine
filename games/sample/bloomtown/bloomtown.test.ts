// 블룸타운 계약 테스트: 공통 계약 + 요청을 고정한 규칙 문장마다 테스트 하나.
import assert from "node:assert/strict";
import { test } from "node:test";
import { entitiesWith } from "../../../engine/sim/ecs.ts";
import { isoProject } from "../../../engine/sim/math.ts";
import type { GameDef, State } from "../../../engine/sim/types.ts";
import { gameContract } from "../../../engine/test/contract.ts";
import { scenario, type Scenario } from "../../../engine/test/scenario.ts";
import { C, E } from "./components.gen.ts";
import * as game from "./index.ts";

const { def, systems } = game;

gameContract(game, { bot: "builder" });

/** 칸 (c, r) 가운데를 누르는 화면 포인터 토큰 (지금 카메라 기준) */
function at(s: State, c: number, r: number): string {
  const iso = def.camera!.iso!, cell = iso.cell, cam = s.camera;
  const p = isoProject(iso, c * cell + cell / 2, r * cell + cell / 2);
  return `@${Math.round((p.x - cam.x) * cam.zoom)},${Math.round((p.y - cam.y) * cam.zoom)}`;
}
/** 도구를 고르고 칸 하나를 누른다 */
const use = (sc: Scenario, tool: string, c: number, r: number) => sc.tap(tool).hold(["use", at(sc.state, c, r)], 1).wait(1);
/** play 씬의 시작 vars 를 바꿔 시작한다 */
function play(vars: Record<string, number | boolean> = {}) {
  const scene = def.scenes!.play;
  const changed: GameDef = { ...def, scenes: { ...def.scenes, play: { ...scene, vars: { ...scene.vars, ...vars } } } };
  return scenario({ def: changed, systems }).wait(25).tap("start").wait(2); // 타이틀은 20틱 뒤부터 시작을 받는다
}
const cell = (s: State, c: number, r: number) => entitiesWith(s, C.cell).find((e) => e.components.cell.col === c && e.components.cell.row === r)?.components.cell;
const month = Number((def.systems.find((x) => x.use === "runCity")?.with as { monthTicks: number }).monthTicks);
const quest = def.systems.find((x) => x.use === "runMissions")?.with as { missions: { reward: number }[]; showTicks: number; every: number };
/** 모든 도구가 열린 마지막 미션 (시청 짓기)부터 시작 */
const open = { mission: quest.missions.length - 1 };
/** 큰길은 10행 0~6열 (지도 왼쪽 끝이 바깥과 이어진다), 시작 카메라는 (8, 10), (4, 14) 는 호수 */

test("숫자 키나 화면 아래 도구 막대를 누르면 그 도구를 고른다", () => {
  const sc = play().tap("shops");
  assert.equal(sc.state.vars.tool, 3);
  assert.equal(sc.fork().hold(["use", "@150,516"], 1).wait(1).state.vars.tool, 2); // 막대 칸 하나는 96px
  assert.equal(sc.hold(["use", "@900,516"], 1).wait(1).state.vars.tool, 10);
});

test("미션은 하나씩 보이고, 마치면 보상을 받고 그 미션이 잠근 도구가 열린다", () => {
  const sc = play();
  assert.equal(sc.state.vars.missionNo, `1/${quest.missions.length}`);
  assert.match(String(sc.state.vars.locked), / homes /);
  const money = Number(sc.state.vars.money);
  sc.tap("road");
  for (let c = 7; c <= 14; c++) sc.hold(["use", at(sc.state, c, 10)], 1); // 큰길 7칸 + 8칸 = 15칸
  sc.within(quest.showTicks + quest.every, (s) => s.vars.mission === 1, "첫 미션(길 15칸)을 마친다");
  assert.equal(sc.state.vars.money, money - 80 + quest.missions[0].reward);
  assert.doesNotMatch(String(sc.state.vars.locked), / homes /);
  assert.ok(sc.events.some((e) => e.type === E.cleared));
  assert.match(String(sc.state.vars.msg), /미션 완료/);
});

test("미션 목록(M)은 미션마다 한 줄을 보여 주고 다시 누르면 닫힌다", () => {
  const sc = play({ mission: 2 }).tap("missions").wait(1);
  assert.equal(sc.state.scene, "missions");
  const rows = entitiesWith(sc.state, C.label).map((e) => String(e.components.label.text));
  assert.equal(rows.length, quest.missions.length);
  assert.match(rows[0], /^완료 1\./);
  assert.match(rows[2], /^▶ 3\./);
  assert.match(rows[3], /^· 4\./);
  sc.wait(25).tap("use").wait(1);
  assert.equal(sc.state.scene, "missions"); // 클릭으로는 닫지 않는다 (닫은 뒤 누른 채로 남아 칸에 도구를 쓰지 않게)
  sc.tap("missions").wait(1);
  assert.equal(sc.state.scene, "play");
});

test("길은 누른 채 끌면 지나는 칸마다 깔리고 칸마다 값이 든다", () => {
  const sc = play().tap("road");
  const money = Number(sc.state.vars.money);
  for (const c of [7, 8, 9]) sc.hold(["use", at(sc.state, c, 10)], 1);
  sc.wait(1);
  for (const c of [7, 8, 9]) assert.equal(cell(sc.state, c, 10)?.kind, "road");
  assert.equal(sc.state.vars.money, money - 30);
});

test("물에 길을 놓으면 다리가 되고 다리 값이 든다", () => {
  const sc = play();
  const money = Number(sc.state.vars.money);
  use(sc, "road", 4, 14);
  assert.equal(cell(sc.state, 4, 14)?.kind, "bridge");
  assert.equal(sc.state.vars.money, money - 60);
});

test("구역은 바깥 큰길과 이어진 길에 닿고 전기가 들어야 건물이 자란다", () => {
  const sc = play(open);
  use(sc, "homes", 7, 11); // 큰길 끝 (6,10) 과 닿지 않는다 (대각선)
  use(sc, "power", 5, 11); // 큰길 (5,10) 옆
  sc.wait(month * 4);
  assert.equal(cell(sc.state, 7, 11)?.level, 0);
  assert.equal(cell(sc.state, 7, 11)?.linked, false);
  use(sc, "road", 7, 10); // 큰길을 한 칸 늘리면 (7,11) 이 길에 닿는다
  sc.within(month * 6, (s) => Number(cell(s, 7, 11)?.level) > 0, "이어진 주거 구역에 집이 선다");
  assert.equal(cell(sc.state, 7, 11)?.powered, true);
  assert.ok(Number(sc.state.vars.pop) > 0);
  assert.ok(sc.events.some((e) => e.type === E.grew));
});

test("발전소가 없으면 이어진 구역도 자라지 않고 까닭을 알려 준다", () => {
  const sc = play(open);
  use(sc, "homes", 6, 11);
  sc.wait(month * 4);
  assert.equal(cell(sc.state, 6, 11)?.linked, true);
  assert.equal(cell(sc.state, 6, 11)?.level, 0);
  assert.match(String(sc.state.vars.msg), /전기/);
});

test("건물이 자라면 그 칸에 층 그림이 위로 쌓인다", () => {
  const sc = play(open);
  use(sc, "power", 5, 11);
  use(sc, "homes", 6, 11);
  use(sc, "park", 7, 11); // 땅값이 1 이면 1층까지만 오른다
  use(sc, "park", 6, 12);
  sc.within(month * 12, (s) => Number(cell(s, 6, 11)?.level) >= 2, "주거가 2층이 된다");
  sc.wait(2);
  const floors = entitiesWith(sc.state, C.floor).filter((e) => e.components.floor.col === 6 && e.components.floor.row === 11);
  assert.ok(floors.length >= 2);
  const lifts = floors.map((e) => Number(e.components.height.z)).sort((a, b) => a - b);
  assert.ok(lifts[lifts.length - 1] > lifts[0]);
});

test("도구는 그것을 잠근 미션을 마치기 전에는 쓸 수 없다", () => {
  const sc = play();
  const money = Number(sc.state.vars.money);
  use(sc, "homes", 6, 11);
  assert.equal(cell(sc.state, 6, 11)?.kind, "grass");
  assert.equal(sc.state.vars.money, money);
  assert.match(String(sc.state.vars.msg), /잠겨/);
});

test("세율을 올리면 세율이 오르고 수요가 준다", () => {
  const low = play({ tax: 0 }).wait(2);
  const high = play({ tax: 20 }).wait(2);
  high.tap("taxup");
  assert.equal(high.state.vars.tax, 20); // 가장 높은 세율에서 멈춘다
  low.tap("taxup");
  assert.equal(low.state.vars.tax, 1);
  low.wait(month);
  high.wait(month);
  assert.ok(Number(low.state.vars.demandR) > Number(high.state.vars.demandR));
});

test("공공 건물을 허물면 값의 절반을 돌려받는다", () => {
  const sc = use(play(open), "power", 5, 11);
  const money = Number(sc.state.vars.money);
  use(sc, "bulldoze", 5, 11);
  assert.equal(cell(sc.state, 5, 11)?.kind, "grass");
  assert.equal(sc.state.vars.money, money - 1 + 300);
});

test("마지막 미션(시청 짓기)을 마치면 이긴다", () => {
  const sc = play({ ...open, money: 9000 });
  assert.equal(sc.state.status, "playing");
  use(sc, "hall", 5, 11);
  sc.within(quest.showTicks + quest.every + 2, (s) => s.status === "won", "시청을 세고 이긴다");
});

test("빚이 너무 많은 채로 여러 달이 지나면 진다", () => {
  const sc = play({ money: -5000 });
  sc.within(month * 8, (s) => s.status === "lost", "파산한다");
});
