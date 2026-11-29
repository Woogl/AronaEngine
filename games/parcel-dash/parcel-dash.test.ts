// 게임 계약 테스트: 공통 계약 + Parcel Dash 의 규칙 (조종·배달·시간·물리 소품·경사로·뒤집힘).
import assert from "node:assert/strict";
import { test } from "node:test";
import { has } from "../../engine/sim/components.ts";
import { entities } from "../../engine/sim/ecs.ts";
import { runHeadless } from "../../engine/sim/headless.ts";
import { resolvePrefab } from "../../engine/sim/prefabs.ts";
import type { Entity, GameDef, State } from "../../engine/sim/types.ts";
import { gameContract } from "../../engine/test/contract.ts";
import { scenario } from "../../engine/test/scenario.ts";
import { C, E, V, vars } from "./components.gen.ts";
import * as game from "./index.ts";

const { def, systems } = game;
const van = (s: State) => entities(s).find((e) => has(e, C.player))!;
const num = (e: Entity, component: string, field: string) => Number(e.components[component][field]);
const started = (g: { def: GameDef } = game) => scenario({ def: g.def, systems }).within(120, (s) => s.scene === "play", "start 를 누르면 play 씬으로 간다", "start");
/** play 씬의 처음 배치를 고친 판 (차를 다른 자리에 두거나 소품을 더한다) */
const placed = (edit: (initial: GameDef["initial"]) => GameDef["initial"]) => {
  const play = def.scenes!.play;
  return { def: { ...def, scenes: { ...def.scenes, play: { ...play, initial: edit(play.initial ?? []) } } } };
};
/** 가로 길 위, 가운데 네거리 바로 왼쪽 (사방이 트인 자리) */
const CROSSING: [number, number] = [1250, 1320];
/** 프리팹 collider 의 크기 */
const size = (prefab: string) => ({ w: def.prefabs[prefab].collider?.w ?? 0, h: def.prefabs[prefab].collider?.h ?? 0 });
const vanAt = (x: number, y: number, more: GameDef["initial"] = []) => placed((list) => [...list.map((e) => (e.prefab === "van" ? { ...e, pos: { x, y } } : e)), ...more]);

gameContract(game, { bot: "courier" });

test("조작: 시작 후 right 를 누르면 차가 오른쪽으로 달린다", () => {
  const before = van(started().state).pos.x;
  const after = van(started().hold("right", 60).state);
  assert.ok(after.pos.x > before + 100 && num(after, "car", "speed") > 200, `위치 ${before} → ${after.pos.x}`);
});

test("조작: 옆쪽을 누르면 그쪽으로 돌아 달리고, 아무것도 안 누르면 선다", () => {
  const turned = started(vanAt(...CROSSING)).hold("right", 40).hold("up", 90); // 네거리 앞에서 위쪽 길로 꺾는다
  assert.ok(van(turned.state).vel.y < -150, `위로 달린다 ${van(turned.state).vel.y}`);
  const stopped = started().hold("right", 60).wait(150);
  assert.ok(Math.abs(num(van(stopped.state), "car", "speed")) < 5, `섰다 ${num(van(stopped.state), "car", "speed")}`);
});

test("조작: 뒤쪽을 누르면 후진하며 돌아선 뒤 그쪽으로 달린다", () => {
  const s = started(vanAt(...CROSSING)).hold("left", 30);
  assert.ok(van(s.state).pos.x < CROSSING[0] - 20 && num(van(s.state), "car", "speed") < 0, "뒤로 간다");
  s.within(300, (st) => van(st).vel.x < -200 && num(van(st), "car", "speed") > 200, "돌아서 앞으로 왼쪽을 달린다", "left");
});

test("배달: 노란 자리에 천천히 닿으면 done+1, 시간이 늘고 소포가 놓인다", () => {
  const goal = entities(started().state).filter((e) => has(e, C.stop))[0];
  const near = started(vanAt(goal.pos.x - 200, goal.pos.y - 30));
  const left = vars(near.state)[V.ticksLeft];
  const done = near.hold("right", 30).within(300, (_s, ev) => ev.some((e) => e.type === E.delivered), "자리에 닿으면 delivered");
  assert.equal(vars(done.state)[V.done], 1);
  assert.ok(vars(done.state)[V.ticksLeft] > left, "시간이 늘었다");
  assert.ok(entities(done.state).some((e) => e.prefab === "parcel"), "소포가 놓였다");
  const stops = entities(done.wait(1).state).filter((e) => has(e, C.stop));
  assert.deepEqual(stops.map((e) => num(e, "look", "alpha") > 0), [false, true, false, false, false, false], "다음 자리만 보인다");
});

test("배달: 빠르게 지나치면 배달되지 않는다", () => {
  const goal = entities(started().state).filter((e) => has(e, C.stop))[0];
  const fast = started(vanAt(goal.pos.x - 900, goal.pos.y - 30)).hold("right", 180);
  assert.ok(van(fast.state).pos.x > goal.pos.x + 100, "자리를 지나쳤다");
  assert.equal(vars(fast.state)[V.done], 0);
});

test("승패: 여섯 자리를 모두 돌면 이기고, 시간이 다 되면 진다", () => {
  const win = runHeadless(def, systems, { seed: 1, maxTicks: 4800, policy: game.bots.courier });
  assert.equal(win.status, "won");
  assert.equal(vars(win)[V.done], vars(win)[V.total]);
  const lose = runHeadless(def, systems, { seed: 1, maxTicks: 4800, policy: game.bots.idle });
  assert.equal(lose.status, "lost");
});

test("물리: 차로 상자 더미를 들이받으면 상자가 흩어져 구른다", () => {
  // 네거리 한가운데에 동네와 같은 모양(3·2·1 층)의 더미를 놓고 달려가 받는다
  const [x, y] = [CROSSING[0] + 300, CROSSING[1]];
  const stack: GameDef["initial"] = [[0, -36, "box"], [0, 0, "box"], [0, 36, "box"], [0, -18, "box_2"], [0, 18, "box_2"], [0, 0, "box_3"]].map(([dx, dy, prefab]) => ({ prefab: String(prefab), pos: { x: x + Number(dx), y: y + Number(dy) } }));
  const boxes = (s: State) => entities(s).filter((e) => e.prefab.startsWith("box") && Math.abs(e.pos.x - x) < 400 && Math.abs(e.pos.y - y) < 400);
  const begin = started(vanAt(...CROSSING, stack));
  const pile = boxes(begin.state);
  assert.equal(pile.length, 6);
  const first = pile[0];
  const hit = begin.hold("right", 120);
  const after = boxes(hit.state).filter((e) => pile.some((p) => p.id === e.id));
  assert.ok(after.filter((e) => Math.abs(e.pos.x - first.pos.x) > 30).length >= 3, "상자들이 밀려났다");
  assert.ok(after.some((e) => Math.abs(num(e, "tilt", "w")) < 0.95), "구른 상자가 있다 (tilt)");
  assert.ok(hit.events.some((e) => e.type === E.crash), "세게 부딪히면 crash");
});

test("물리: 경사로를 달려 오르면 끝에서 날아올랐다가 바퀴로 내려앉는다", () => {
  const ramp = entities(started().state).find((e) => e.prefab === "ramp")!;
  const end = ramp.pos.x + size("ramp").w / 2 + size("van").w / 2; // 차 꼬리까지 경사로를 벗어난 자리
  const run = started(vanAt(ramp.pos.x - 500, ramp.pos.y)).within(240, (s) => van(s).pos.x > end && num(van(s), "height", "z") > 20, "경사로를 벗어나서도 떠 있다", "right");
  run.within(240, (s) => num(van(s), "car", "wheels") === 4 && num(van(s), "height", "z") < 5, "다시 바퀴로 내려앉는다");
});

test("물리: 경사로에 한쪽 바퀴만 걸쳐 천천히 올라도 걸리지 않고 넘어간다", () => {
  const ramp = entities(started().state).find((e) => e.prefab === "ramp")!;
  const edge = ramp.pos.y - size("ramp").h / 2 + size("van").w / 5;
  started(vanAt(ramp.pos.x - 130, edge)).within(300, (s) => van(s).pos.x > ramp.pos.x + 250 && num(van(s), "car", "wheels") === 4, "경사로 끝을 넘어 땅에 내려선다", "right");
});

test("물리: 뒤집힌 차는 잠시 뒤 바로 선다", () => {
  // 차 바로 옆에서 x 축 둘레로 반 바퀴 뒤집힌 채 시작한 차 (프리팹을 고친 판)
  const flipped = { def: { ...def, prefabs: { ...def.prefabs, van: { ...def.prefabs.van, components: { ...def.prefabs.van.components, tilt: { x: 1, y: 0, z: 0, w: 0 }, height: { z: 20, tall: 48 } } } } } };
  const s = started(flipped).wait(30);
  assert.ok(1 - 2 * (num(van(s.state), "tilt", "x") * num(van(s.state), "tilt", "x") + num(van(s.state), "tilt", "y") * num(van(s.state), "tilt", "y")) < 0, "뒤집혀 있다");
  const up = s.within(300, (_s, ev) => ev.some((e) => e.type === E.righted), "righted 가 난다").wait(60);
  assert.equal(num(van(up.state), "car", "wheels"), 4);
});

test("조작: 벽에 코를 박은 채 옆쪽을 누르면 뒤로 빼며 돌아 빠져나온다", () => {
  // 출발점에서 오른쪽 위로 꺾어 길가 건물에 코를 박는다
  const s = started().hold("right", 40).hold("up", 60);
  const jam = van(s.state);
  assert.ok(Math.abs(num(jam, "car", "speed")) < 25, `건물에 막혀 섰다 ${num(jam, "car", "speed")}`);
  s.within(300, (st) => van(st).pos.x > jam.pos.x + 150, "뒤로 빼며 돌아 오른쪽으로 빠져나간다", "right");
  assert.ok(num(van(s.state), "car", "speed") > 200, "앞으로 달린다");
});

const walkers = (s: State) => entities(s).filter((e) => has(e, C.walker));
/** 처음 배치에서 길을 막는 것(건물·나무·세워 둔 차·길)의 네모 */
const walls = (def.scenes!.play.initial ?? []).flatMap((e) => {
  const pf = resolvePrefab(def, e.prefab);
  return ["block", "road"].some((b) => Object.hasOwn(pf?.components ?? {}, b)) ? [{ x: e.pos?.x ?? 0, y: e.pos?.y ?? 0, w: pf?.collider?.w ?? 0, h: pf?.collider?.h ?? 0 }] : [];
});

test("행인: 쉬었다가 걸어서 닿는 다른 자리로 건물·나무·길을 피해 걷고, 걷는 동안은 걷는 그림이다", () => {
  const s = started();
  const from = walkers(s.state).map((e) => ({ ...e.pos }));
  assert.equal(from.length, 7);
  const far = from.map(() => 0);
  const moved = from.map(() => false); // 다른 자리에 닿은 적이 있다
  let walked = 0, rested = 0;
  for (let i = 0; i < 1500; i++) {
    s.wait(1);
    walkers(s.state).forEach((e, k) => {
      far[k] = Math.max(far[k], Math.abs(e.pos.x - from[k].x) + Math.abs(e.pos.y - from[k].y));
      const moving = e.vel.x !== 0 || e.vel.y !== 0;
      assert.ok(num(e, "walker", "to") < 0 || num(e, "walker", "to") !== num(e, "walker", "at"), `틱 ${i}: 행인 ${k} 가 방금 있던 자리를 다시 골랐다`);
      if (num(e, "walker", "at") >= 0) moved[k] = true;
      assert.equal(e.components.walker.state, moving ? "walk" : "idle");
      if (i > 0) assert.ok((e.sprite ?? "").endsWith(moving ? "_walk" : "_idle"), `그림 ${e.sprite}`);
      if (moving) walked += 1;
      else if (num(e, "walker", "rest") > 0) rested += 1;
      const hit = walls.find((w) => Math.abs(e.pos.x - w.x) < w.w / 2 && Math.abs(e.pos.y - w.y) < w.h / 2);
      assert.equal(hit, undefined, `틱 ${i}: 행인 ${k} 가 막힌 자리 안에 있다 (${e.pos.x}, ${e.pos.y})`);
    });
  }
  assert.ok(far.every((d) => d > 150), `모두 다른 자리까지 걸었다 ${far.map(Math.round)}`);
  assert.ok(walked > 0 && rested > 0, "걷기도 쉬기도 했다");
  assert.ok(moved.every(Boolean), `모두 다른 자리에 닿았다 ${moved}`);
});

test("행인: 차가 가까이 있으면 멈춰 서고, 차가 떠나면 다시 걷는다", () => {
  const who = walkers(started().state)[0];
  const s = started(vanAt(who.pos.x + 60, who.pos.y + 70));
  for (let i = 0; i < 240; i++) {
    const e = walkers(s.wait(1).state)[0];
    assert.ok(e.vel.x === 0 && e.vel.y === 0 && e.components.walker.state === "idle", `틱 ${i}: 서 있다`);
  }
  assert.ok(walkers(s.state).slice(1).some((e) => e.vel.x !== 0 || e.vel.y !== 0), "멀리 있는 행인은 걷는다");
  s.within(400, (st) => walkers(st)[0].components.walker.state === "walk", "차가 떠나면 다시 걷는다", "right");
});
