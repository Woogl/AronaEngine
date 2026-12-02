// 게임 계약 테스트: 공통 계약 + Bayline 의 규칙 (요청을 고정한 문장마다 테스트 하나): 걷기·차 타고 내리기·운전·부딪힘·교통·행인 비키기·둘이 하기.
import assert from "node:assert/strict";
import { test } from "node:test";
import { entitiesWith } from "../../../engine/sim/ecs.ts";
import { angleOf, cosSin, len, wrapAngle } from "../../../engine/sim/math.ts";
import type { Entity, GameDef, State } from "../../../engine/sim/types.ts";
import { gameContract } from "../../../engine/test/contract.ts";
import { scenario, type Scenario } from "../../../engine/test/scenario.ts";
import { boardNearest } from "./bots.ts";
import { C } from "./components.gen.ts";
import * as game from "./index.ts";

const { def, systems } = game;

gameContract(game, { bot: "joyride" });

const ROAD = /[-|+^>v<Lr7J=:]/;
const rows = def.scenes!.play.tilemap!.rows as string[], SIZE = def.scenes!.play.tilemap!.tileSize;
/** 시작 화면을 넘겨 놀이 씬으로 (고친 정의도 받는다) */
const started = (d: GameDef = def, seed = 1) => scenario({ def: d, systems }, { seed }).within(120, (s) => s.scene === "play", "start 를 누르면 play 씬으로 간다", "start");
const hero = (s: State) => entitiesWith(s, C.player)[0] as Entity | undefined;
const driven = (s: State) => entitiesWith(s, C.wheel)[0] as Entity | undefined;
const parked = (s: State) => entitiesWith(s, C.boardable).filter((c) => !c.components.driver);
const far = (a: { x: number; y: number }, b: { x: number; y: number }) => len(a.x - b.x, a.y - b.y);
const speedOf = (s: State) => Math.abs(Number(driven(s)?.components.wheel.speed ?? 0));
/** 가장 가까운 차로 걸어가 타기를 눌러 오른다 */
const board = (sc: Scenario) => {
  for (let i = 0; i < 240 && !driven(sc.state); i++) sc.hold(boardNearest(sc.state), 1);
  assert.ok(driven(sc.state), "가까운 차에 걸어가 타기를 누르면 그 차를 몬다");
  return sc.wait(1);
};

test("주인공은 주차장 옆에서 시작하고, 세워 둔 차 가까이 가면 차에 탈 수 있다는 안내가 뜬다 (걸을 때는 속력이 안 보인다)", () => {
  const sc = started().wait(1);
  assert.ok(hero(sc.state));
  assert.equal(sc.state.players[0].vars.hint, "");
  for (let i = 0; i < 240 && sc.state.players[0].vars.hint === ""; i++) sc.hold(boardNearest(sc.state).filter((a) => a !== "ride"), 1);
  assert.equal(sc.state.players[0].vars.hint, "차에 탈 수 있어요");
  assert.equal(sc.state.players[0].vars.speed, "");
});

test("방향키는 카메라가 보는 쪽 기준으로 걷는다 (아래 = 카메라 쪽)", () => {
  const sc = started(), [fx, fy] = cosSin(Number(sc.state.players[0].vars.camYaw)), from = hero(sc.state)!.pos;
  const to = hero(sc.hold("down", 20).state)!.pos;
  assert.ok((to.x - from.x) * fx + (to.y - from.y) * fy < -50, "카메라 쪽으로 50px 넘게");
});

test("차 가까이에서 타기를 누르면 그 세워 둔 차를 몰게 되고 (걷는 주인공은 없어진다) 방향키로 달리면 속력이 km/h 로 보인다", () => {
  const sc = started(), cars = parked(sc.state).length;
  board(sc);
  assert.equal(hero(sc.state), undefined);
  assert.equal(parked(sc.state).length, cars - 1, "세워 둔 차가 내가 모는 차로 바뀐다");
  assert.ok(sc.events.some((e) => e.type === "entered"), "entered 이벤트 (문 소리)");
  sc.hold("down", 40);
  assert.ok(speedOf(sc.state) > 100, "아래 방향키는 후진");
  assert.match(String(sc.state.players[0].vars.speed), /^\d+ km\/h$/);
});

test("달리는 차에서는 못 내리고, 멈춘 차에서 타기를 누르면 문 옆에 내리고 차는 그 자리에 세워져 다시 탈 수 있다", () => {
  const sc = board(started()).hold("down", 30).tap("ride");
  assert.ok(driven(sc.state) && !hero(sc.state), "달리는 중에는 그대로");
  sc.within(120, (s) => speedOf(s) < 1, "손을 떼면 선다");
  const at = driven(sc.state)!.pos;
  sc.within(4, (s) => !!hero(s), "멈춘 차에서 타기를 누르면 내린다", "ride").wait(1);
  const me = hero(sc.state)!;
  assert.ok(far(me.pos, at) > 50 && far(me.pos, at) < 90, `차 옆 문 앞에 선다 (${Math.round(far(me.pos, at))}px)`);
  const car = parked(sc.state).find((c) => far(c.pos, at) < 1);
  assert.ok(car, "차는 그 자리에 세워진다");
  const { long, wide } = car.components.boardable as { long: number; wide: number }, [cos, sin] = cosSin(Number(car.components.look.angle));
  const want = { w: Math.abs(cos) * long + Math.abs(sin) * wide, h: Math.abs(sin) * long + Math.abs(cos) * wide };
  assert.ok(Math.abs(car.collider.w - want.w) < 1 && Math.abs(car.collider.h - want.h) < 1, `세운 차의 몸 상자는 향한 쪽에 맞는다 (${car.collider.w}×${car.collider.h}, 바라는 것 ${want.w}×${want.h})`);
  assert.ok(Math.abs(sin) > 0.5, "후진만 했으니 처음처럼 남북을 본다 (상자가 세로로 길다)");
  assert.ok(car.collider.h > car.collider.w);
  board(sc);
});

test("차를 몰고 건물로 달려도 건물을 뚫지 못한다", () => {
  const sc = board(started());
  const blocks = entitiesWith(sc.state, C.building);
  for (let i = 0; i < 300; i++) {
    const car = driven(sc.hold(["down", i % 120 < 40 ? "left" : "right"], 1).state)!;
    for (const b of blocks) assert.ok(Math.abs(car.pos.x - b.pos.x) > b.collider.w / 2 || Math.abs(car.pos.y - b.pos.y) > b.collider.h / 2, `틱 ${i}: 차가 건물 ${b.id} 안`);
  }
});

test("길에는 차들이 오가며 길 칸 위에만 있고, 행인은 걷는다", () => {
  const sc = started();
  let walking = 0;
  for (let i = 0; i < 20; i++) {
    const s = sc.wait(30).state;
    for (const c of entitiesWith(s, C.driver)) assert.match(rows[Math.floor(c.pos.y / SIZE)][Math.floor(c.pos.x / SIZE)], ROAD, `차 ${c.id} 가 길 밖`);
    walking = Math.max(walking, entitiesWith(s, C.walker).filter((w) => w.components.walker.state === "walk").length);
  }
  assert.ok(entitiesWith(sc.state, C.driver).length >= 35, `차 ${entitiesWith(sc.state, C.driver).length}대`);
  assert.ok(walking >= 10, `걷는 행인 ${walking}명`);
});

test("달려오는 차 앞의 행인은 옆으로 비켜서 차가 막히지 않고 지나간다", () => {
  // 시작할 때 탈 차(남쪽을 보고 선 택시) 뒤쪽 220px 에 행인을 하나 더 세운 정의
  const start = started().state, me = hero(start)!.pos, taxi = parked(start).sort((a, b) => far(a.pos, me) - far(b.pos, me))[0];
  const spot = { x: taxi.pos.x, y: taxi.pos.y - 220 };
  const play = def.scenes!.play, d: GameDef = { ...def, scenes: { ...def.scenes, play: { ...play, initial: [...(play.initial ?? []), { prefab: "walker_a", pos: spot }] } } };
  const sc = board(started(d));
  const id = Math.max(...entitiesWith(sc.state, C.walker).map((w) => w.id));
  let slowest = Infinity, side = 0;
  for (let i = 0; i < 70; i++) {
    const s = sc.hold("down", 1).state, w = entitiesWith(s, C.walker).find((e) => e.id === id)!;
    if (i > 25) slowest = Math.min(slowest, speedOf(s));
    side = Math.max(side, Math.abs(w.pos.x - spot.x));
  }
  assert.ok(side > 40, `행인이 옆으로 ${Math.round(side)}px 비켰다`);
  assert.ok(slowest > 150, `차가 막히지 않는다 (가장 느린 속력 ${Math.round(slowest)})`);
});

type Errand = { title: string; reward: number; time?: number; start: [number, number]; steps: { text?: string; at?: [number, number]; tail?: string; seconds?: number }[] };
const errandsUse = (d: GameDef) => d.scenes!.play.systems!.find((u) => u.use === "missions")!.with as { list: Errand[]; lose: number };
/** 의뢰 목록만 바꾼 정의 */
const withErrands = (list: Errand[]): GameDef => {
  const play = def.scenes!.play;
  return { ...def, scenes: { ...def.scenes, play: { ...play, systems: play.systems!.map((u) => (u.use === "missions" ? { ...u, with: { ...u.with, list } } : u)) } } };
};

test("의뢰의 모든 자리(시작·갈 곳·따라갈 차가 서는 곳)는 길 칸 위다", () => {
  for (const m of errandsUse(def).list)
    for (const [x, y] of [m.start, ...m.steps.flatMap((s) => (s.at ? [s.at] : []))]) assert.match(rows[y][x], ROAD, `${m.title}: (${x}, ${y})`);
});

test("다음 의뢰의 시작 자리에 기둥이 서고 화살표가 그쪽을 가리키며, 의뢰 봇은 차를 타고 (걸어서 가는 의뢰는 내려서) 의뢰 열 개를 모두 끝내고 보수를 다 받는다", () => {
  const sc = started().wait(1);
  const beam = entitiesWith(sc.state, C.beacon)[0], [s0] = errandsUse(def).list;
  assert.ok(beam && far(beam.pos, { x: (s0.start[0] + 0.5) * SIZE, y: (s0.start[1] + 0.5) * SIZE }) < 1, "첫 의뢰 시작 자리에 기둥");
  assert.equal(sc.state.vars.goal, `다음 의뢰: ${s0.title}`);
  const arrow = entitiesWith(sc.state, C.arrow)[0], me = hero(sc.state)!.pos;
  assert.ok(Math.abs(wrapAngle(Number(arrow.components.look.angle) - angleOf(beam.pos.x - me.x, beam.pos.y - me.y))) < 1, "화살표가 기둥 쪽");
  const list = errandsUse(def).list;
  for (let i = 0; i < 60 * 60 * 25 && Number(sc.state.vars.next) < list.length; i++) sc.hold(game.bots.errands(sc.state, def), 1);
  assert.equal(sc.state.vars.next, list.length, `의뢰 봇이 25분 안에 의뢰 ${list.length}개를 끝낸다`);
  assert.equal(sc.state.vars.money, list.reduce((a, m) => a + m.reward, 0));
  assert.equal(sc.events.filter((e) => e.type === "won").length, list.length);
  // 시간 제한·미행 의뢰는 실패하면 다시 할 수 있다 (봇도 다시 한다, 다섯 번까지). 처음 두 의뢰는 5분 안에 한 번에 끝낸다
  const second = sc.events.filter((e) => e.type === "won")[1].tick, failed = sc.events.filter((e) => e.type === "failed");
  assert.ok(second < 60 * 300, `처음 두 의뢰는 5분 안에 (${second / 60}초)`);
  assert.equal(failed.filter((e) => e.tick < second).length, 0, "처음 두 의뢰는 실패 없이");
  assert.ok(failed.length <= 5, `다시 한 의뢰 ${failed.length}번`);
  sc.wait(1);
  assert.equal(sc.state.vars.goal, "모든 의뢰를 마쳤어요. 자유롭게 달려 보세요");
});

test("시간이 다 되면 의뢰가 실패하고 (failed) 시작 자리에서 다시 할 수 있다. 따라갈 차를 lose 초 넘게 놓쳐도 실패", () => {
  // 주인공이 서 있는 칸에서 시작하는 의뢰: 곧바로 시작된다
  const here: [number, number] = [63, 64];
  const timed = started(withErrands([{ title: "t", reward: 1, time: 2, start: here, steps: [{ text: "가기", at: [100, 100] }] }]));
  timed.within(5, (s) => Number(s.vars.mission) === 0, "서 있는 칸의 의뢰는 기둥이 서자마자 시작된다");
  timed.within(60 * 3, (s) => s.vars.say === "시간이 다 됐어요. 의뢰 실패", "2초가 지나면 실패");
  assert.ok(timed.events.some((e) => e.type === "failed"));
  timed.wait(2);
  assert.equal(timed.events.filter((e) => e.type === "begun").length, 2, "시작 자리에 서 있으니 다시 시작한다");
  const lose = errandsUse(def).lose;
  const tail = started(withErrands([{ title: "t", reward: 1, start: here, steps: [{ text: "따라가기", at: [100, 100], tail: "mark_sedan", seconds: 30 }] }]));
  tail.within(5, (s) => Number(s.vars.mission) === 0, "시작");
  tail.wait(60 * lose - 10);
  assert.equal(tail.state.vars.mission, 0, `${lose}초까지는 기다린다`);
  tail.within(30, (s) => s.vars.say === "놓쳤어요. 의뢰 실패", "멀리 있는 차는 놓친 것");
});

test("둘이 하기: 2번은 아무 키나 누르면 1번 옆에 나타나 제 키로 따로 걷고, 화면(카메라·안내 글)은 플레이어마다 제 것이다", () => {
  const sc = started().wait(1);
  const two = (s: State) => entitiesWith(s, C.player).find((e) => e.components.pawn?.player === 2);
  assert.equal(two(sc.state), undefined, "2번은 누르기 전에는 없다");
  assert.equal(sc.state.players[1].vars.hint, "아무 키나 누르면 함께 달려요");
  assert.deepEqual(sc.state.camera.players?.[0].look, sc.state.camera.look, "참가 전 2번 화면은 1번 화면");
  sc.tap("2:ride").wait(2);
  const at = two(sc.state)?.pos, one = hero(sc.state)!.pos;
  assert.ok(at && far(at, one) < 1, "1번 자리에 나타난다");
  assert.equal(sc.state.players[1].vars.hint, "", "참가하면 안내 글이 사라진다");
  sc.hold(["2:down"], 30);
  assert.ok(far(two(sc.state)!.pos, at) > 50 && far(hero(sc.state)!.pos, one) < 1, "2번 키로 2번만 걷는다");
  const look = sc.state.camera.players?.[0].look;
  assert.ok(look && far(look, two(sc.state)!.pos) < far(look, hero(sc.state)!.pos), "2번 카메라는 2번을 본다");
});
