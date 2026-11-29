// 리버홀드 계약 테스트: 공통 계약 + 요청을 고정한 규칙 문장마다 테스트 하나.
import assert from "node:assert/strict";
import { test } from "node:test";
import { entitiesWith } from "../../engine/sim/ecs.ts";
import { runHeadless } from "../../engine/sim/headless.ts";
import { isoProject } from "../../engine/sim/math.ts";
import type { GameDef, State } from "../../engine/sim/types.ts";
import { gameContract } from "../../engine/test/contract.ts";
import { scenario, type Scenario } from "../../engine/test/scenario.ts";
import { C, E, F } from "./components.gen.ts";
import * as game from "./index.ts";

const { def, systems, bots } = game;

gameContract(game, { bot: "builder" });

/** 칸 (c, r) 가운데를 누르는 화면 포인터 토큰 (지금 카메라 기준) */
function at(s: State, c: number, r: number): string {
  const iso = def.camera!.iso!, cell = iso.cell, cam = s.camera;
  const p = isoProject(iso, c * cell + cell / 2, r * cell + cell / 2);
  return `@${Math.round((p.x - cam.x) * cam.zoom)},${Math.round((p.y - cam.y) * cam.zoom)}`;
}
/** 도구를 고르고 칸 하나를 누른다 */
const use = (sc: Scenario, tool: string, c: number, r: number) => sc.tap(tool).hold(["use", at(sc.state, c, r)], 1).wait(1);
const play = () => scenario(game).wait(25).tap("start").wait(2); // 타이틀은 20틱 뒤부터 시작을 받는다
/** play 씬의 시작 vars 를 바꿔 시작한다 */
function playWith(vars: Record<string, number>) {
  const scene = def.scenes!.play;
  const changed: GameDef = { ...def, scenes: { ...def.scenes, play: { ...scene, vars: { ...scene.vars, ...vars } } } };
  return scenario({ def: changed, systems }).wait(25).tap("start").wait(2);
}
const ground = (s: State, c: number, r: number) => entitiesWith(s, C.cell).find((e) => e.components.cell.col === c && e.components.cell.row === r);
const thing = (s: State, c: number, r: number) => entitiesWith(s, C.thing).find((e) => e.components.thing.col === c && e.components.thing.row === r);
/** 성은 (7, 8), 시작할 때 길은 (8, 8)·(9, 8), 강은 (11, 8) */

test("숫자 키나 화면 아래 도구 막대를 누르면 그 도구를 고른다", () => {
  const sc = play().tap("field");
  assert.equal(sc.state.vars.tool, 3);
  const after = sc.hold(["use", "@270,512"], 1).wait(1); // 막대 셋째 칸 = 3번, 둘째 칸(160~270) 은 2번
  assert.equal(after.state.vars.tool, 3);
  assert.equal(sc.hold(["use", "@200,512"], 1).wait(1).state.vars.tool, 2);
});

test("누른 화면 자리의 칸에 길을 놓으면 이웃 길과 이어진 모양이 된다", () => {
  const sc = use(play(), "road", 10, 8);
  assert.equal(ground(sc.state, 10, 8)?.components.cell.kind, "road");
  // (9,8) 은 −x 쪽 (8,8) 과 +x 쪽 (10,8) 이 길: 곧은 길 road_2, (10,8) 은 −x 만: 끝 road_15
  assert.equal(ground(sc.state, 9, 8)?.sprite, "road_2");
  assert.equal(ground(sc.state, 10, 8)?.sprite, "road_15");
});

test("강에 길을 놓으면 다리가 되고 목재와 돌이 든다", () => {
  const start = use(play(), "road", 10, 8);
  const { wood, stone } = start.state.vars;
  const sc = use(start, "road", 11, 8);
  assert.equal(ground(sc.state, 11, 8)?.components.cell.kind, "bridge");
  assert.equal(sc.state.vars.wood, Number(wood) - 10);
  assert.equal(sc.state.vars.stone, Number(stone) - 5);
  assert.match(String(ground(sc.state, 11, 8)?.sprite), /^river_1[67]$/);
});

test("길에 닿지 않은 건물은 흐리게 보이고 길을 이으면 또렷해진다", () => {
  const lone = use(play(), "house", 9, 10).wait(2);
  assert.equal(thing(lone.state, 9, 10)?.components.look.alpha, 0.5);
  assert.equal(thing(lone.state, 9, 10)?.components.thing.linked, false);
  const joined = use(lone, "road", 9, 9).wait(2); // (9,9) 는 시작 길 (9,8) 에 닿는다
  assert.equal(thing(joined.state, 9, 10)?.components.thing.linked, true);
  assert.equal(thing(joined.state, 9, 10)?.components.look.alpha, 1);
});

test("거두기로 표시한 나무는 일 없는 사람이 베어 목재가 된다", () => {
  const trees = entitiesWith(play().state, C.thing).filter((e) => e.components.thing.kind === "tree");
  const tree = trees[0].components.thing;
  const sc = use(play(), "harvest", Number(tree.col), Number(tree.row));
  assert.equal(thing(sc.state, Number(tree.col), Number(tree.row))?.components.thing.marked, true);
  const wood = Number(sc.state.vars.wood);
  const done = sc.within(400, (s) => !thing(s, Number(tree.col), Number(tree.row)), "표시한 나무가 베인다");
  assert.ok(Number(done.state.vars.wood) > wood);
  assert.ok(done.events.some((e) => e.type === E.harvested));
});

test("농사철에는 밭에서 식량이 나고, 겨울에는 밭이 쉬고 땅이 눈으로 바뀐다", () => {
  const sc = use(play(), "road", 7, 9).wait(2); // 성 아래 (7,9) 길로 시작 밭 (6,9)·(6,10) 을 잇는다
  const grow = sc.wait(2600);
  assert.equal(grow.state.vars.winter, false);
  assert.ok(Number(grow.state.vars.food) > Number(sc.state.vars.food) - 10, "농사철: 밭이 먹는 만큼 넉넉히 낸다");
  const winter = grow.within(200, (s) => s.vars.winter === true, "2700틱 뒤 겨울");
  const w = winter.wait(2);
  assert.equal(ground(w.state, 6, 9)?.sprite, "dirt", "겨울 밭은 쉰다");
  assert.equal(ground(w.state, 4, 4)?.sprite, "snow", "풀밭은 눈");
  const food = Number(w.state.vars.food);
  assert.ok(Number(w.wait(900).state.vars.food) < food, "겨울에는 먹기만 해서 식량이 준다");
});

test("식량이 떨어지면 사람이 떠나고, 모두 떠나면 진다", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: 6000, policy: bots.idle });
  assert.equal(r.status, "lost");
  assert.equal(r.final.vars.pop, 0);
});

test("성을 4단계까지 올리면 이긴다", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: 6 * 4050, policy: bots.builder });
  assert.equal(r.status, "won");
  assert.equal(r.final.vars.keepLevel, 4);
  assert.equal(entitiesWith(r.final, C.thing).find((e) => e.components.thing.kind === "keep")?.sprite, "tower_blue_9");
});

test("6년이 지나도록 성을 다 짓지 못하면 진다", () => {
  // 식량이 넉넉해 아무도 떠나지 않는 마을: 성을 올리지 않으면 7년째 봄에 진다
  const rich: GameDef = { ...def, scenes: { ...def.scenes, play: { ...def.scenes!.play, vars: { ...def.scenes!.play.vars, food: 100000 } } } };
  const r = runHeadless(rich, systems, { seed: 1, maxTicks: 6 * 4050 + 60, policy: bots.idle });
  assert.equal(r.status, "lost");
  assert.equal(r.final.vars.year, 7);
  assert.ok(Number(r.final.vars.pop) > 0);
});

test("성벽을 길 위에 쌓으면 성문이 되고 길은 그대로 이어진다", () => {
  const sc = use(use(use(playWith({ stone: 100 }), "wall", 9, 7), "wall", 9, 8), "wall", 9, 9).wait(2); // (9,8) 은 시작 길
  assert.equal(thing(sc.state, 9, 8)?.components.thing.kind, "wall");
  assert.equal(ground(sc.state, 9, 8)?.components.cell.kind, "road");
  assert.equal(thing(sc.state, 9, 8)?.sprite, "wall_6", "x 로 지나는 길 위는 성문");
  assert.match(String(thing(sc.state, 9, 7)?.sprite), /^wall_[13]$/, "y 로 이어진 곧은 벽 (몇 칸마다 창)");
  const house = use(use(sc, "house", 10, 9), "road", 10, 8).wait(16);
  assert.equal(thing(house.state, 10, 9)?.components.thing.linked, true, "성문 너머 길도 성에 이어진다");
  assert.equal(house.state.vars.walls, 3);
});

test("성을 올리려면 성벽이 있어야 하고, 올리면 탑이 한 장씩 지어진다", () => {
  const sc = playWith({ stone: 500, gold: 5000, food: 9999, pop: 100, keepLevel: 2, keepStage: 2 });
  use(sc, "upgrade", 7, 8);
  assert.equal(sc.state.vars.keepLevel, 2);
  assert.match(String(sc.state.vars.msg), /성벽/);
  for (const r of [4, 5, 6, 7, 9, 10]) use(sc, "wall", 9, r);
  use(sc.wait(16), "upgrade", 7, 8);
  assert.equal(sc.state.vars.keepLevel, 3);
  assert.equal(sc.state.vars.keepStage, 2);
  sc.within(400, (s) => s.vars.keepStage === 6, "탑이 6번 그림까지 한 장씩 지어진다").wait(2);
  assert.equal(thing(sc.state, 7, 8)?.sprite, "tower_blue_6");
});

test("타이틀에서 고른 깃발 색으로 성을 짓는다", () => {
  const sc = scenario(game).wait(25).tap("right").tap("right").wait(1);
  assert.equal(sc.state.vars.bannerName, "빨강");
  const p = sc.tap("start").wait(3);
  assert.equal(thing(p.state, 7, 8)?.sprite, "tower_red_1");
});

test("사막에는 밭을 못 일구고 길은 사막 길이며, 겨울에도 모래와 사막 강은 그대로다", () => {
  const sc = use(playWith({ food: 100000 }), "field", 15, 10);
  assert.match(String(sc.state.vars.msg), /모래/);
  assert.equal(ground(sc.state, 15, 10)?.components.cell.kind, "sand");
  use(sc, "road", 14, 11).wait(2);
  assert.match(String(ground(sc.state, 14, 11)?.sprite), /^road_desert_/);
  sc.within(2800, (s) => s.vars.winter === true, "겨울").wait(2);
  assert.equal(ground(sc.state, 14, 10)?.sprite, "sand");
  assert.match(String(ground(sc.state, 12, 11)?.sprite), /^river_desert_/);
});

test("봄에 갈아 둔 밭에 싹이 트고, 겨울 처음엔 강가에 눈만 오다가 얼마 뒤 강이 언다", () => {
  const sc = playWith({ food: 100000 });
  assert.equal(ground(sc.state, 6, 9)?.sprite, "dirt_low");
  sc.within(600, (s) => s.vars.cropStage === 1, "싹이 튼다").wait(2);
  assert.match(String(ground(sc.state, 6, 9)?.sprite), /^(wheat|corn)_1$/);
  sc.within(2800, (s) => s.vars.winter === true, "겨울").wait(2);
  assert.match(String(ground(sc.state, 9, 2)?.sprite), /^river_winter_/);
  sc.within(600, (s) => s.vars.frozen === true, "강이 언다").wait(2);
  assert.match(String(ground(sc.state, 9, 2)?.sprite), /^river_ice_/);
});

test("그림 이름: 계절·땅·이웃·깃발 색으로 만드는 그림 이름이 모두 있다", () => {
  const sprites = new Set([...Object.keys(def.sprites ?? {}), ...Object.keys(def.animations ?? {})]);
  const names = ["grass", "snow", "sand", "dirt", "dirt_low", "smoke", "cursor_ok", "cursor_bad"];
  for (const pre of ["road", "road_winter", "road_desert"]) for (let i = 1; i <= 15; i++) names.push(`${pre}_${i}`);
  for (const pre of ["river", "river_winter", "river_ice", "river_desert"]) for (let i = 1; i <= 17; i++) names.push(`${pre}_${i}`);
  for (const pre of ["tree", "tree_winter", "stone", "stone_ground", "stone_desert"]) for (let i = 1; i <= 4; i++) names.push(`${pre}_${i}`);
  for (let i = 1; i <= 5; i++) names.push(`cactus_${i}`);
  for (let i = 1; i <= 10; i++) names.push(`wall_${i}`);
  for (const pre of ["grass_detail", "snow_detail", "sand_detail"]) for (let i = 1; i <= 9; i++) names.push(`${pre}_${i}`);
  for (const c of ["blue", "green", "red", "wood"]) for (let i = 1; i <= 4; i++) names.push(`house_${c}_${i}`, `cottage_${c}_${i}`);
  for (const c of ["blue", "green", "red", "wood"]) names.push(`mill_${c}`, `smithy_${c}_1`, `smithy_${c}_2`);
  for (const c of ["blue", "green", "red", "wood"]) for (let i = 1; i <= 9; i++) names.push(`tower_${c}_${i}`);
  for (const crop of ["wheat", "corn"]) names.push(`${crop}_1`, `${crop}_2`);
  assert.deepEqual(names.filter((n) => !sprites.has(n)), []);
  assert.ok(F.thing.marked);
});
