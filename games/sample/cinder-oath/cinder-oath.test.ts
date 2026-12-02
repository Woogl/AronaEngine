// 게임 계약 테스트 + 소울라이크 규칙: 조작은 이동·공격(상호작용 겸)·구르기·회복약. 구르기 무적·처치 회복·회복약·상자·화톳불·골렘을 쓰러뜨리면 끝.
import assert from "node:assert/strict";
import { test } from "node:test";
import { entitiesWith } from "../../../engine/sim/ecs.ts";
import { gameContract } from "../../../engine/test/contract.ts";
import { scenario } from "../../../engine/test/scenario.ts";
import type { Entity, GameDef, State } from "../../../engine/sim/types.ts";
import * as game from "./index.ts";

const { def, systems } = game;

gameContract(game, { bot: "knight", ticks: 2400 });

const at = (prefab: string, x: number, y: number) => ({ prefab, pos: { x, y } });
/** 바닥이 평평한 안뜰 (3000, 1900) 둘레에 몇 개만 놓은 판으로 시작한다 (vars 는 씬 진입 값을 덮어씀) */
function arena(initial: { prefab: string; pos: { x: number; y: number } }[], vars: Record<string, number> = {}, patch: (d: GameDef) => void = () => {}) {
  const d: GameDef = structuredClone(def);
  const play = d.scenes?.play;
  assert.ok(play);
  play.initial = initial;
  play.vars = { ...play.vars, ...vars };
  patch(d);
  return scenario({ def: d, systems }).wait(21).hold("start", 2).wait(30);
}
const knightOf = (s: State) => entitiesWith(s, "player")[0];
const foeOf = (s: State) => entitiesWith(s, "foe")[0];
const field = (e: Entity | undefined, path: string) => {
  const [c, f] = path.split(".");
  return e?.components[c]?.[f];
};
/** 공격을 거듭 눌러(한 번 누르고 20틱) done 이 될 때까지 친다 */
function slashUntil(sc: ReturnType<typeof arena>, done: (s: State) => boolean, tries: number) {
  for (let i = 0; i < tries && !done(sc.state); i++) sc.tap("attack").wait(20);
  return done(sc.state);
}
/** 해골이 휘두르기 시작해 판정 틱 n 틱 전까지 기다린다 */
const beforeStrike = (n: number) => (s: State) => field(foeOf(s), "fsm.state") === "atk" && Number(field(foeOf(s), "fsm.ticks")) === Number(field(foeOf(s), "foe.windup")) - n;

test("맞기: 가만히 서 있으면 해골의 칼에 hp 가 준다", () => {
  const sc = arena([at("player", 3000, 1900), at("minion", 3000, 1820)]);
  sc.within(400, beforeStrike(1), "해골이 휘두르기");
  sc.wait(20);
  assert.ok(Number(sc.state.vars.hp) < 100, `hp ${sc.state.vars.hp}`);
});

test("구르기: 판정 직전에 구르면 무적이라 맞지 않고 스태미나를 쓴다", () => {
  const sc = arena([at("player", 3000, 1900), at("minion", 3000, 1820)]);
  sc.within(400, beforeStrike(6), "해골이 휘두르기");
  sc.tap("roll").wait(20);
  assert.equal(sc.state.vars.hp, 100);
  assert.ok(Number(sc.state.vars.st) < 100, `st ${sc.state.vars.st}`);
});

test("공격: 약공격을 이어 치면 해골이 쓰러진다", () => {
  const sc = arena([at("player", 3000, 1900), at("minion", 3000, 1830)]);
  assert.ok(slashUntil(sc, (s) => field(foeOf(s), "fsm.state") === "dead", 30), "해골이 쓰러지지 않음");
  assert.ok(sc.events.some((e) => e.type === "kill"));
});

test("처치 회복: 해골을 쓰러뜨리면 hp 가 조금 찬다", () => {
  const sc = arena([at("player", 3000, 1900), at("minion", 3000, 1830)], { hp: 40 });
  assert.ok(slashUntil(sc, (s) => field(foeOf(s), "fsm.state") === "dead", 30), "해골이 쓰러지지 않음");
  assert.ok(Number(sc.state.vars.hp) > 40, `hp ${sc.state.vars.hp}`);
});

test("상자: 공격 버튼으로 열면 최대 hp 가 늘고 다 찬다", () => {
  const sc = arena([at("player", 3000, 1960), at("chest", 3000, 1880)], { hp: 40 });
  assert.equal(sc.state.vars.prompt, "{@promptChest}"); // 화면이 장치별 글로 바꾼다
  sc.tap("attack").wait(5);
  assert.equal(sc.state.vars.maxHp, 125);
  assert.equal(sc.state.vars.hp, 125);
  assert.equal(field(entitiesWith(sc.state, "chest")[0], "chest.opened"), true);
  assert.notEqual(field(knightOf(sc.state), "fsm.state"), "atk1", "상자 앞에서는 휘두르지 않는다");
});

test("화톳불: 공격 버튼으로 불을 붙여 쉬면 hp 가 차고 그 자리가 부활 지점이 된다", () => {
  const sc = arena([at("player", 3000, 1960), at("bonfire", 3000, 1900), at("flame", 3000, 1900)], { hp: 30 });
  assert.equal(sc.state.vars.prompt, "{@promptLight}");
  sc.tap("attack").wait(5);
  assert.equal(sc.state.vars.hp, 100);
  assert.equal(field(entitiesWith(sc.state, "bonfire")[0], "bonfire.lit"), true);
  assert.equal(field(knightOf(sc.state), "fsm.state"), "rest");
  assert.equal(Math.round(Number(sc.state.vars.spawnY)), 1960);
});

test("죽음: 쓰러지면 잠시 뒤 부활 지점에서 hp 를 채워 일어난다", () => {
  const sc = arena([at("player", 3000, 1900), at("warrior", 3000, 1820)], { hp: 5 });
  sc.within(600, (s) => field(knightOf(s), "fsm.state") === "dead", "기사가 쓰러짐");
  sc.within(400, (s) => field(knightOf(s), "fsm.state") === "idle", "부활");
  assert.equal(sc.state.vars.hp, 100);
  assert.ok(sc.events.some((e) => e.type === "respawn"));
});

test("골렘: 쓰러뜨리면 승리 글이 뜨고 끝 화면으로 간다", () => {
  const sc = arena([at("player", 3000, 1000), at("golem", 3000, 880)], {}, (d) => {
    const foe = d.prefabs?.golem?.components?.foe;
    if (foe) foe.hp = 40;
  });
  assert.ok(slashUntil(sc, (s) => s.vars.won === true, 40), "골렘이 쓰러지지 않음");
  sc.within(400, (s) => s.scene === "end", "끝 화면");
});

test("다시 하기: 이긴 뒤 타이틀에서 다시 시작하면 판이 처음 값으로 돌아간다", () => {
  const sc = arena([at("player", 3000, 1000), at("golem", 3000, 880)], {}, (d) => {
    const foe = d.prefabs?.golem?.components?.foe;
    if (foe) foe.hp = 40;
  });
  assert.ok(slashUntil(sc, (s) => s.vars.won === true, 40), "골렘이 쓰러지지 않음");
  sc.within(400, (s) => s.scene === "end", "끝 화면");
  sc.within(200, (s) => s.scene === "title", "타이틀", "start");
  sc.wait(30).within(200, (s) => s.scene === "play", "다시 시작", "start");
  sc.wait(60);
  assert.equal(sc.state.scene, "play");
  assert.equal(sc.state.vars.won, false);
});

test("부활 뒤에도 기사를 쓰러뜨린 해골의 칼은 다시 맞는다", () => {
  const sc = arena([at("player", 3000, 1900), at("warrior", 3000, 1820)], { hp: 5 });
  sc.within(600, (s) => field(knightOf(s), "fsm.state") === "dead", "기사가 쓰러짐");
  sc.within(400, (s) => field(knightOf(s), "fsm.state") === "idle", "부활");
  // 되살아난 해골의 첫 휘두르기 한 번이 끝날 때까지 안에 맞아야 한다 (지난 판의 "이미 맞힘" 표시가 남으면 첫 칼이 빗나간다)
  sc.within(600, (s) => field(foeOf(s), "fsm.state") === "atk", "해골이 다시 휘두름");
  sc.within(200, (s) => field(foeOf(s), "fsm.state") !== "atk", "휘두르기 끝");
  assert.ok(Number(sc.state.vars.hp) < 100, `hp ${sc.state.vars.hp}`);
});

test("회복약: 걸으며 마시면 상체만 마시는 동작(layer)이고 다리는 걷는다. hp 가 차고 약이 하나 줄며, 화톳불에서 쉬면 다시 찬다", () => {
  const sc = arena([at("player", 3000, 1900)], { hp: 30 });
  sc.hold("up", 10).hold(["up", "heal"], 1).hold("up", 20);
  const k = knightOf(sc.state);
  assert.equal(field(k, "fsm.state"), "drink");
  assert.equal(field(k, "layer.sprite"), "k_drink");
  assert.equal(field(k, "layer.shown"), "k_drink");
  assert.equal(k.sprite, "k_walk", "다리는 걷는다");
  assert.equal(sc.state.vars.flasks, 2);
  sc.hold("up", 30).wait(40);
  assert.equal(sc.state.vars.hp, 70, "40 이 찼다");
  assert.equal(field(knightOf(sc.state), "fsm.state"), "idle");
  assert.equal(field(knightOf(sc.state), "layer.sprite"), "");
  assert.ok(sc.events.some((e) => e.type === "drink"));
  sc.tap("heal").wait(90).tap("heal").wait(90).tap("heal").wait(30);
  assert.equal(sc.state.vars.flasks, 0, "셋을 다 마시면 더 없다");
  assert.equal(field(knightOf(sc.state), "fsm.state"), "idle");
});

test("회복약: 마시다 맞으면 끊기고 상체 겹치기도 꺼진다", () => {
  const sc = arena([at("player", 3000, 1900), at("minion", 3000, 1820)], { hp: 60 });
  sc.within(400, beforeStrike(20), "해골이 휘두르기");
  sc.tap("heal").wait(25);
  assert.equal(field(knightOf(sc.state), "fsm.state"), "hit");
  assert.equal(field(knightOf(sc.state), "layer.sprite"), "");
  assert.ok(Number(sc.state.vars.hp) < 60, `회복 전에 맞았다: ${sc.state.vars.hp}`);
});
