// 게임 계약 + 요청 규칙 (문장마다 test 하나)
import assert from "node:assert/strict";
import { test } from "node:test";
import { runHeadless } from "../../engine/sim/headless.ts";
import { gameContract } from "../../engine/test/contract.ts";
import { scenario } from "../../engine/test/scenario.ts";
import { fieldOf } from "../../engine/sim/components.ts";
import { entitiesWith } from "../../engine/sim/ecs.ts";
import type { Entity, GameDef, State } from "../../engine/sim/types.ts";
import { C, F, V } from "./components.gen.ts";
import * as game from "./index.ts";

const { def, systems, bots } = game;

gameContract(game, { bot: "brawler" });

const hero = (s: State) => entitiesWith(s, C.hero)[0];
const foes = (s: State) => entitiesWith(s, C.foe);
const st = (e: Entity | undefined) => (e ? String(fieldOf(e.components, F.fsm.state)) : "");
const hp = (e: Entity | undefined) => Number(e ? fieldOf(e.components, F.fighter.hp) : NaN);

/** 시험장: stage1 에 주인공(x 300)과 적들을 바로 세운 정의. 구역 잠금 없이 싸움만 본다 */
function arena(extra: { prefab: string; x: number; y?: number; facing?: number }[], zones: { x: number; waves: string[] }[] = []): GameDef {
  const stage1 = def.scenes?.stage1;
  assert.ok(stage1);
  const initial = [
    { prefab: "camrig", pos: { x: 480, y: 270 } },
    { prefab: "hero", pos: { x: 300, y: 450 }, facing: 1 },
    ...extra.map((e) => ({ prefab: e.prefab, pos: { x: e.x, y: e.y ?? 450 }, facing: e.facing ?? -1 })),
  ];
  const systemsWith = (def.systems ?? []).map((s) => (s.use === "stage" ? { ...s, with: { ...s.with, zones: { stage1: zones } } } : s));
  return { ...def, startScene: "stage1", systems: systemsWith, scenes: { ...def.scenes, stage1: { ...stage1, initial } } };
}
const start = (d: GameDef) => scenario({ def: d, systems }).wait(2);

test("시작 화면에서 start 를 누르면 1스테이지에서 주인공이 오른쪽으로 걷는다", () => {
  const s = scenario(game).wait(25).hold("start", 2).wait(5);
  assert.equal(s.state.scene, "stage1");
  const x0 = hero(s.state).pos.x;
  s.hold("right", 40);
  assert.ok(hero(s.state).pos.x > x0 + 60, `x ${x0} → ${hero(s.state).pos.x}`);
});

test("펀치를 이어 누르면 잽·잽·어퍼 3연타가 되고 마지막 어퍼가 적을 쓰러뜨린다", () => {
  const s = start(arena([{ prefab: "goblin", x: 370 }]));
  const seen: string[] = [];
  for (let i = 0; i < 60; i++) {
    s.hold(i % 6 === 0 ? "attack" : [], 1);
    const now = st(hero(s.state));
    if (seen[seen.length - 1] !== now) seen.push(now);
  }
  assert.deepEqual(seen.filter((x) => ["jab1", "jab2", "upper"].includes(x)).slice(0, 3), ["jab1", "jab2", "upper"]);
  assert.ok(s.events.some((e) => e.type === "smash"), "어퍼로 쓰러뜨림");
});

test("점프킥은 적을 쓰러뜨리고, 뛰어 있는 동안 적의 공격을 맞지 않는다", () => {
  const s = start(arena([{ prefab: "goblin", x: 380 }]));
  s.hold("kick", 1).wait(30);
  assert.ok(s.events.some((e) => e.type === "smash"), "킥으로 쓰러뜨림");
  // 고블린이 치는 틱에 주인공이 킥 중이면 맞지 않는다
  const t = start(arena([{ prefab: "goblin", x: 360 }]));
  t.within(200, (state) => st(foes(state)[0]) === "windup", "고블린이 예비동작을 한다");
  t.hold("kick", 1).wait(30);
  assert.equal(hp(hero(t.state)), 100);
});

test("구르는 동안은 맞지 않는다", () => {
  const s = start(arena([{ prefab: "goblin", x: 360 }]));
  s.within(200, (state) => st(foes(state)[0]) === "windup", "고블린이 예비동작을 한다");
  s.hold("roll", 1).wait(25);
  assert.equal(hp(hero(s.state)), 100);
});

test("회전 공격은 체력을 조금 쓰고 양옆의 적을 모두 쓰러뜨린다", () => {
  const s = start(arena([{ prefab: "goblin", x: 360 }, { prefab: "goblin", x: 240, facing: 1 }]));
  s.hold("special", 1).wait(40);
  assert.ok(hp(hero(s.state)) < 100, "체력을 쓴다");
  const smashed = new Set(s.events.filter((e) => e.type === "smash").map((e) => e.a));
  assert.equal(smashed.size, 2);
});

test("구역에 들어가면 화면이 잠기고 웨이브를 모두 쓰러뜨리면 풀리며 GO 가 뜬다", () => {
  const s = start(arena([], [{ x: 500, waves: ["goblin"] }]));
  s.within(200, (state) => state.vars[V.locked] === true, "구역에서 잠근다", "right");
  assert.equal(foes(s.state).length, 1);
  for (let i = 0; i < 300 && s.state.vars[V.locked]; i++) {
    const f = foes(s.state)[0], h = hero(s.state);
    const toward = f && f.pos.x < h.pos.x ? "left" : "right";
    s.hold(f && Math.abs(f.pos.x - h.pos.x) > 90 ? toward : i % 2 ? "attack" : toward, 1).wait(4);
  }
  assert.equal(s.state.vars[V.locked], false, "고블린을 쓰러뜨리면 풀린다");
  assert.equal(s.state.vars[V.go], "GO ▶");
});

test("적은 동시에 두 명까지만 공격한다", () => {
  const s = start(arena([{ prefab: "goblin", x: 370 }, { prefab: "goblin", x: 230, facing: 1 }, { prefab: "goblin", x: 380, y: 470 }, { prefab: "goblin", x: 220, y: 430, facing: 1 }]));
  let most = 0;
  for (let i = 0; i < 400; i++) {
    s.wait(1);
    most = Math.max(most, foes(s.state).filter((f) => ["windup", "strike"].includes(st(f))).length);
  }
  assert.ok(most >= 1 && most <= 2, `동시에 공격한 적 ${most}`);
});

test("체력이 0 이 되면 목숨을 하나 써서 일어나고, 목숨이 없으면 게임 오버다", () => {
  const weak = (lives: number): GameDef => {
    const d = arena([{ prefab: "brute", x: 380 }]);
    return { ...d, vars: { ...d.vars, lives }, prefabs: { ...d.prefabs, hero: { ...d.prefabs.hero, components: { ...d.prefabs.hero.components, fighter: { hp: 1, maxHp: 100, kind: "hero" } } } } };
  };
  const a = start(weak(2));
  a.within(600, (state) => state.vars[V.lives] === 1, "목숨을 하나 쓴다");
  assert.equal(hp(hero(a.state)), 100, "체력을 채운다");
  a.within(60, (state) => st(hero(state)) === "idle", "다시 일어난다");
  const b = start(weak(1));
  b.within(600, (state) => state.scene === "gameover", "게임 오버");
  assert.equal(def.scenes?.gameover?.result, "lost");
});

test("세 스테이지를 지나 성문의 악마 군주를 쓰러뜨리면 이긴다", () => {
  const wins = [1, 2, 4].filter((seed) => runHeadless(def, systems, { seed, maxTicks: 30000, policy: bots.brawler }).status === "won");
  assert.ok(wins.length >= 1, "숙련 봇이 끝까지 깬다");
});
