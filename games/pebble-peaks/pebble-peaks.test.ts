// 게임 계약 테스트 + 규칙 테스트 (조각 줍기, 다 모으면 승리).
import assert from "node:assert/strict";
import { test } from "node:test";
import { has } from "../../engine/sim/components.ts";
import { entities } from "../../engine/sim/ecs.ts";
import { runHeadless } from "../../engine/sim/headless.ts";
import { gameContract } from "../../engine/test/contract.ts";
import { scenario } from "../../engine/test/scenario.ts";
import { collector } from "./bots.ts";
import { C, V, vars } from "./components.gen.ts";
import * as game from "./index.ts";

const { def, systems } = game;

gameContract(game, { bot: "collector" });

const started = () => scenario(game).within(120, (s) => s.scene === "play", "start 를 누르면 play 씬으로 간다", "start");

test("조작: right 를 누르면 플레이어가 오른쪽으로 움직인다", () => {
  const s = started();
  const x0 = entities(s.state).find((e) => has(e, C.player))?.pos.x ?? 0;
  s.hold("right", 30);
  const p = entities(s.state).find((e) => has(e, C.player));
  assert.ok(p && p.pos.x > x0 + 50, `위치 ${x0} → ${p?.pos.x}`);
});

test("조각에 닿으면 조각이 사라지고 score 가 1 오른다", () => {
  const s = started();
  const before = entities(s.state).filter((e) => has(e, C.shard)).length;
  s.within(300, (st) => vars(st)[V.score] === 1, "위로 가면 5초 안에 첫 조각을 줍는다", "up");
  assert.equal(entities(s.state).filter((e) => has(e, C.shard)).length, before - 1);
});

test("가만히 있으면 끝나지 않고, 조각을 다 모으면 이긴다", () => {
  const idle = runHeadless(def, systems, { seed: 1, maxTicks: 1200, policy: game.bots.idle });
  assert.equal(idle.final.status, "playing");
  const r = runHeadless(def, systems, { seed: 1, maxTicks: 3600, policy: collector });
  assert.equal(r.final.scene, "clear");
});

const player = (s: ReturnType<typeof started>) => entities(s.state).find((e) => has(e, C.player));
const z = (s: ReturnType<typeof started>) => (player(s)?.components.height as { z: number }).z;

test("jump 을 누르면 위로 뛰었다가 다시 땅에 선다", () => {
  const s = started().wait(10);
  const ground = z(s);
  assert.ok(player(s)?.onGround);
  s.within(30, (st) => st.events.some((e) => e.type === "hop"), "jump 을 누르면 뛴다", "jump").hold("jump", 10);
  assert.ok(z(s) > ground + 40 && !player(s)?.onGround, `높이 ${z(s)}`);
  s.within(120, (_, ev) => ev.some((e) => e.type === "land") || !!player(s)?.onGround, "2초 안에 다시 선다");
  assert.equal(z(s), ground);
});

test("섬 밖으로 걸어 나가면 떨어지고, 처음 자리 위로 되돌아온다", () => {
  const s = started();
  const from = player(s)?.pos;
  s.within(600, (_, ev) => ev.some((e) => e.type === "fell"), "오른쪽으로 계속 가면 10초 안에 떨어진다", "right");
  assert.deepEqual(player(s)?.pos, from);
  assert.equal(s.state.status, "playing", "떨어져도 판은 이어진다");
});

test("걸음에 맞는 그림: 서 있으면 fox_idle, 달리면 fox_run, 멈추면 다시 fox_idle", () => {
  const s = started();
  const sprite = () => entities(s.state).find((e) => has(e, C.player))?.sprite;
  s.hold([], 20);
  assert.equal(sprite(), "fox_idle");
  s.hold("right", 30);
  assert.equal(sprite(), "fox_run");
  s.hold([], 60);
  assert.equal(sprite(), "fox_idle");
});

test("조각을 다 모으면 수정이 깨어나고 (그림·색·안내 글), 수정에 닿아야 이긴다", () => {
  const s = started();
  const beacon = () => entities(s.state).find((e) => has(e, C.beacon));
  assert.equal(beacon()?.sprite, "beacon");
  for (let i = 0; i < 3600 && vars(s.state)[V.score] < vars(s.state)[V.total]; i++) s.hold(collector(s.state, def), 1);
  assert.equal(vars(s.state)[V.score], vars(s.state)[V.total], "봇이 조각을 다 모은다");
  s.hold([], 2);
  assert.equal(s.state.status, "playing", "다 모으기만 해서는 끝나지 않는다");
  assert.deepEqual([beacon()?.sprite, beacon()?.color, beacon()?.components.beacon.state], ["beacon_pulse", "#ffffff", "awake"]);
  assert.match(String(vars(s.state)[V.hint]), /수정/);
  for (let i = 0; i < 1800 && s.state.scene === "play"; i++) s.hold(collector(s.state, def), 1);
  assert.equal(s.state.scene, "clear", "수정으로 가면 이겨서 결과 화면으로 간다");
});

test("그림자: 플레이어 발밑 땅에 붙어 따라가고, 뛰면 땅에 남아 작아진다", () => {
  const s = started();
  const of = (c: string) => entities(s.state).find((e) => has(e, c));
  s.hold("right", 30);
  const [p, sh] = [of(C.player), of(C.shadow)];
  assert.ok(p && sh && Math.abs(p.pos.x - sh.pos.x) < 1e-6 && Math.abs(Number(sh.components.height.z) - Number(p.components.height.z) - 2) < 1e-6);
  s.hold("jump", 12);
  const [air, low] = [of(C.player), of(C.shadow)];
  assert.ok(air && low && Number(air.components.height.z) > Number(low.components.height.z) + 30 && Number(low.components.look.scale) < 1);
});
