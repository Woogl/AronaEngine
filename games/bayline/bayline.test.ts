// 게임 계약 테스트: 공통 계약 + Bayline 의 규칙 (요청을 고정한 문장마다 테스트 하나): 걷기·차 타고 내리기·운전·부딪힘·교통·행인 비키기.
import assert from "node:assert/strict";
import { test } from "node:test";
import { entitiesWith } from "../../engine/sim/ecs.ts";
import { cosSin, len } from "../../engine/sim/math.ts";
import type { Entity, GameDef, State } from "../../engine/sim/types.ts";
import { gameContract } from "../../engine/test/contract.ts";
import { scenario, type Scenario } from "../../engine/test/scenario.ts";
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
  assert.equal(sc.state.vars.hint, "");
  for (let i = 0; i < 240 && sc.state.vars.hint === ""; i++) sc.hold(boardNearest(sc.state).filter((a) => a !== "ride"), 1);
  assert.equal(sc.state.vars.hint, "차에 탈 수 있어요");
  assert.equal(sc.state.vars.speed, "");
});

test("방향키는 카메라가 보는 쪽 기준으로 걷는다 (아래 = 카메라 쪽)", () => {
  const sc = started(), [fx, fy] = cosSin(Number(sc.state.vars.camYaw)), from = hero(sc.state)!.pos;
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
  assert.match(String(sc.state.vars.speed), /^\d+ km\/h$/);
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
