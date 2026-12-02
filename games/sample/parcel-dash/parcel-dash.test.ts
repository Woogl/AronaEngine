// 게임 계약 테스트: 공통 계약 + Neon Rush 의 규칙 (출발 신호·조작·니트로·부스트 패드·되돌리기·바퀴·승패).
import assert from "node:assert/strict";
import { test } from "node:test";
import { has } from "../../../engine/sim/components.ts";
import { entities } from "../../../engine/sim/ecs.ts";
import { runHeadless } from "../../../engine/sim/headless.ts";
import type { Entity, State } from "../../../engine/sim/types.ts";
import { gameContract } from "../../../engine/test/contract.ts";
import { scenario } from "../../../engine/test/scenario.ts";
import { C, E, V, vars } from "./components.gen.ts";
import * as game from "./index.ts";
import { len } from "../../../engine/sim/math.ts";

const { def, systems } = game;
const car = (s: State) => entities(s).find((e) => has(e, C.player))!;
const num = (e: Entity, component: string, field: string) => Number(e.components[component][field]);
const started = () => scenario({ def, systems }).within(120, (s) => s.scene === "play", "start 를 누르면 play 씬으로 간다", "start");
/** 출발 신호(GO!)까지 기다린 시나리오 */
const raced = () => started().within(400, (s) => vars(s)[V.count] <= 0, "카운트다운이 끝난다");

gameContract(game, { bot: "racer" });

test("출발 신호: 씬의 readyTicks 동안 3·2·1 을 세며 서 있고, GO! 뒤에 저절로 가속하고 시계가 돈다", () => {
  const s = started().hold("right", 60);
  assert.ok(vars(s.state)[V.count] > 0, "아직 카운트다운");
  assert.ok(Math.abs(num(car(s.state), "car", "speed")) < 5, `서 있다 ${num(car(s.state), "car", "speed")}`);
  const go = raced();
  assert.ok(go.state.sceneTick >= def.scenes!.play.readyTicks!, `readyTicks 전에는 GO 가 없다 (${go.state.sceneTick})`);
  assert.ok(["three", "two", "one", "go"].every((t) => go.events.some((e) => e.type === t)), "신호음 셋과 GO");
  go.wait(90);
  assert.ok(num(car(go.state), "car", "speed") > 400, `달린다 ${num(car(go.state), "car", "speed")}`);
  assert.ok(vars(go.state)[V.time] > 0, "시계가 돈다");
});

test("브레이크: 누르면 서다가 뒤로 간다", () => {
  const back = raced().wait(60).hold("down", 150);
  assert.ok(num(car(back.state), "car", "speed") < 0, `후진 ${num(car(back.state), "car", "speed")}`);
});

test("조작: right 를 누르면 오른쪽(아래)으로 꺾는다", () => {
  const straight = raced().wait(60), turned = raced().hold("right", 60);
  assert.ok(car(turned.state).pos.y > car(straight.state).pos.y + 10, `${car(straight.state).pos.y} → ${car(turned.state).pos.y}`);
});

test("니트로: 누르는 동안 게이지를 쓰며 더 빨리 달리고, 켜지는 순간 nitro 이벤트", () => {
  const plain = raced().wait(100);
  const boosted = raced().hold("nitro", 100);
  assert.ok(boosted.events.some((e) => e.type === E.nitro), "nitro 이벤트");
  assert.ok(vars(boosted.state)[V.nitro] < vars(plain.state)[V.nitro], "게이지를 쓴다");
  assert.ok(car(boosted.state).pos.x > car(plain.state).pos.x + 40, `더 멀리 ${car(plain.state).pos.x} → ${car(boosted.state).pos.x}`);
});

test("부스트 패드: 출발 직선의 패드를 밟으면 boost 이벤트와 니트로가 찬다", () => {
  const s = raced().within(240, (_, evs) => evs.some((e) => e.type === E.boost), "패드를 밟는다");
  assert.ok(vars(s.state)[V.nitro] > 0, "니트로가 찼다");
});

test("되돌리기: reset 을 누르면 차가 마지막 안내점으로 돌아와 길 방향을 본다", () => {
  const s = raced().hold("left", 120);
  const off = car(s.state).pos;
  s.tap("reset").wait(2);
  assert.ok(s.events.some((e) => e.type === E.reborn), "reborn 이벤트");
  const back = car(s.state).pos;
  assert.ok(len(back.x - off.x, back.y - off.y) > 30, `자리를 옮겼다 (${off.x},${off.y}) → (${back.x},${back.y})`);
  const passed = num(car(s.state), "racer", "passed");
  s.within(240, (st) => num(car(st), "racer", "passed") > passed, "손을 떼도 다음 안내점을 지난다 (길 방향을 본다)");
});

test("광장 관중: 길 찾기로 화분을 돌아 걷고, 걷는 동안은 걷는 그림이며, 광장 밖으로 나가지 않는다", () => {
  const walkers = (st: State) => entities(st).filter((e) => has(e, C.walker));
  const start = new Map(walkers(started().state).map((e) => [e.id, e.pos]));
  const s = started().within(600, (st) => walkers(st).some((e) => e.components.walker.state === "walk" && (e.sprite ?? "").endsWith("_walk")), "누군가 걷는 그림으로 걷는다");
  const spots = entities(s.state).filter((e) => has(e, C.spot)).map((e) => e.pos);
  const [x0, x1] = [Math.min(...spots.map((p) => p.x)) - 40, Math.max(...spots.map((p) => p.x)) + 40];
  const [y0, y1] = [Math.min(...spots.map((p) => p.y)) - 40, Math.max(...spots.map((p) => p.y)) + 40];
  s.wait(600);
  const moved = walkers(s.state).filter((e) => len(e.pos.x - start.get(e.id)!.x, e.pos.y - start.get(e.id)!.y) > 50);
  assert.ok(moved.length >= 3, `움직인 관중 ${moved.length}`);
  for (const e of walkers(s.state)) assert.ok(e.pos.x > x0 && e.pos.x < x1 && e.pos.y > y0 && e.pos.y < y1, `광장 안 (${e.pos.x},${e.pos.y})`);
});

test("승패: 길잡이대로 달리면 3바퀴를 돌고 1등으로 이긴다", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: 4000, policy: game.bots.racer });
  assert.equal(r.status, "won");
});

test("승패: 출발선에 서 있으면 라이벌이 다 돌고 잠시 뒤 진다 (DNF)", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: 6000, policy: game.bots.idle });
  assert.equal(r.status, "lost");
  assert.equal(r.vars[V.finishText], "DNF");
});
