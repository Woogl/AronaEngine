// 게임 계약 테스트: 공통 계약 + Windmill Putt 의 규칙 (요청을 고정한 문장마다 테스트 하나).
import assert from "node:assert/strict";
import { test } from "node:test";
import { entitiesWith } from "../../../engine/sim/ecs.ts";
import { runHeadless } from "../../../engine/sim/headless.ts";
import type { GameDef, State } from "../../../engine/sim/types.ts";
import { gameContract } from "../../../engine/test/contract.ts";
import { scenario, type Check } from "../../../engine/test/scenario.ts";
import { C, E, V, vars } from "./components.gen.ts";
import * as game from "./index.ts";

const { def, systems } = game;
const withOf = (use: string) => def.systems.find((u) => u.use === use)!.with as Record<string, number>;
const course = def.systems.find((u) => u.use === "course")!.with as unknown as { holes: { title: string; pieces: { p: string }[] }[]; maxStrokes: number };
const ball = (s: State) => entitiesWith(s, C.ball)[0];
const happened = (type: string): Check => (_, evs) => evs.some((e) => e.type === type);
const aiming: Check = (s) => !!ball(s) && vars(s)[V.phase] === "aim";
/** 이름이 title 인 홀 번호 (1부터) */
const holeOf = (title: string) => course.holes.findIndex((h) => h.title === title) + 1;
/** n 번 홀에서 시작해 겨눌 수 있을 때까지 */
const at = (n: number) => {
  const from: GameDef = { ...def, vars: { ...def.vars, hole: n } };
  return scenario({ def: from, systems }).within(120, aiming, "start 를 누르면 홀이 놓이고 겨눌 수 있다", "start").wait(2);
};
/** putt 을 ticks 틱 눌렀다 떼고 공이 설 때까지 */
const putt = (s: ReturnType<typeof at>, ticks: number) => s.hold("putt", ticks).wait(1).within(1500, (st) => vars(st)[V.phase] !== "roll", "친 공이 선다");

gameContract(game, { bot: "putter" });

test("마우스로 당겼다 놓으면 당긴 반대쪽으로 공이 굴러간다", () => {
  const s = at(1), from = { ...ball(s.state).pos };
  // 화면 아래쪽으로 당긴다 → 화면 위쪽(-y)으로 친다
  s.hold(["aim", "@480,300"], 2).hold(["aim", "@480,360"], 5).within(5, happened(E.putt), "떼면 친다", "@480,360").wait(20);
  const now = ball(s.state).pos;
  assert.ok(now.y < from.y - 20 && Math.abs(now.x - from.x) < 10, `공 ${JSON.stringify(from)} → ${JSON.stringify(now)}`);
});

test("putt 을 오래 누를수록 공이 멀리 간다", () => {
  const far = (ticks: number) => {
    const s = at(1), from = ball(s.state).pos.y;
    return from - ball(putt(s, ticks).state).pos.y;
  };
  const short = far(8), long = far(16);
  assert.ok(short > 5 && long > short * 1.5, `8틱 ${short} px, 16틱 ${long} px`);
});

test("left·right 를 누르면 겨누는 쪽이 돌고, 친 공은 그쪽으로 간다", () => {
  const s = at(holeOf("넓은 잔디")), v0 = { x: vars(s.state)[V.aimX], y: vars(s.state)[V.aimY] };
  s.hold("right", 20).wait(1);
  const v = vars(s.state), cross = v0.x * v[V.aimY] - v0.y * v[V.aimX];
  assert.ok(cross > 0.1, `right 는 시계 방향 (외적 ${cross})`);
  const from = { ...ball(s.state).pos }, aim = { x: v[V.aimX], y: v[V.aimY] };
  s.hold("putt", 6).wait(12);
  const now = ball(s.state).pos, dx = now.x - from.x, dy = now.y - from.y, d = Math.sqrt(dx * dx + dy * dy);
  assert.ok(d > 5 && (dx * aim.x + dy * aim.y) / d > 0.98, `겨눈 쪽 ${JSON.stringify(aim)}, 간 쪽 ${dx},${dy}`);
});

test("공이 컵에 들어가면 타수를 합계에 적고 다음 홀로 넘어간다", () => {
  const s = at(1);
  s.hold("putt", 38).wait(1).within(600, happened(E.sunk), "곧게 치면 첫 홀 컵에 들어간다");
  s.within(600, (st) => vars(st)[V.hole] === 2 && aiming(st, []), "다음 홀이 놓인다");
  const v = vars(s.state);
  assert.equal(v[V.total], 1);
  assert.equal(v[V.card], "1");
  assert.equal(v[V.strokes], 0);
});

test("공이 물에 빠지면 한 타를 더하고 친 자리로 돌아온다", () => {
  const s = at(holeOf("섬")), from = { ...ball(s.state).pos };
  // 약하게 치면 섬까지 못 건너고 물에 빠진다
  s.hold("putt", 50).wait(1).within(900, happened(E.splash), "물에 빠진다");
  s.wait(2);
  const now = ball(s.state).pos;
  assert.equal(vars(s.state)[V.strokes], 2, "친 한 타 + 벌타 한 타");
  assert.equal(vars(s.state)[V.phase], "aim");
  assert.ok(Math.abs(now.x - from.x) < 1 && Math.abs(now.y - from.y) < 1, `공 ${JSON.stringify(now)} (친 자리 ${JSON.stringify(from)})`);
});

test("풍차 날개는 쉬지 않고 돌고, 날개에 맞은 공은 튕겨 나온다", () => {
  const n = holeOf("풍차"), s = at(n), angle = (st: State) => Number(entitiesWith(st, C.spin)[0].components.spin.angle);
  const a = angle(s.state);
  s.wait(30);
  assert.notEqual(angle(s.state), a, "날개가 돈다");
  // 치는 때를 한 틱씩 늦춰 보면 날개에 맞아 튕겨 돌아오는 때가 있다 (공이 치는 쪽 반대로 움직인다)
  let bounced = false;
  for (let wait = 0; wait < 120 && !bounced; wait += 6) {
    const t = at(n).wait(wait).hold("putt", 30).wait(1);
    for (let i = 0; i < 200 && !bounced; i++) {
      t.wait(1);
      bounced = vars(t.state)[V.phase] === "roll" && ball(t.state).vel.y > 20;
    }
  }
  assert.ok(bounced, "어느 때에 쳐도 날개에 안 맞는다");
});

test("타수가 한도에 닿으면 그 타수를 적고 다음 홀로 넘어간다", () => {
  const n = holeOf("섬"), s = at(n);
  for (let i = 0; i < course.maxStrokes && vars(s.state)[V.hole] === n && vars(s.state)[V.phase] === "aim"; i++) s.hold("putt", 50).wait(1).within(900, (st) => vars(st)[V.phase] !== "roll", "공이 서거나 빠진다").wait(2);
  s.within(600, (st) => vars(st)[V.hole] === n + 1, "다음 홀로 넘어간다");
  assert.equal(vars(s.state)[V.total], course.maxStrokes);
});

test("열여덟 홀을 모두 한도 안에 넣을 수 있고, 다 돌면 결과 화면에 합계 타수가 나온다", () => {
  assert.equal(course.holes.length, 18);
  const r = runHeadless(def, systems, { seed: 1, maxTicks: 60 * 60 * 12, policy: game.bots.putter });
  assert.equal(r.final.scene, "card");
  const card = String(vars(r.final)[V.card]).split(" ").map(Number);
  assert.equal(card.length, 18);
  card.forEach((strokes, i) => assert.ok(strokes < course.maxStrokes, `${i + 1}번 홀 ${strokes}타 (한도 ${course.maxStrokes})`));
  assert.equal(vars(r.final)[V.total], card.reduce((a, b) => a + b, 0));
  assert.equal(vars(r.final)[V.best], vars(r.final)[V.total], "첫 판의 합계가 최고 기록으로 남는다");
});

test("힘을 끝까지 모으면 어느 홀에서든 오르막을 넘을 만큼 세게 칠 수 있다", () => {
  const level = withOf("course").level, full = Math.ceil((100 / withOf("swing").charge) * def.tickRate);
  // 오르막이 있는 홀마다: 티에서 힘을 끝까지 모아 치면 공이 한 층 위까지 오른다
  for (const title of ["언덕 위", "구름다리", "풍차 성"]) {
    const s = at(holeOf(title)), from = Number(ball(s.state).components.height.z);
    // 풍차 날개에 막히지 않는 때를 찾는다
    let top = 0;
    for (let wait = 0; wait < 120 && top < level * 0.9; wait += 10) {
      const t = s.fork().wait(wait).hold("putt", full).wait(1);
      for (let i = 0; i < 400 && vars(t.state)[V.phase] === "roll"; i++) top = Math.max(top, Number(ball(t.wait(1).state).components.height.z) - from);
    }
    assert.ok(top >= level * 0.9, `${title}: ${top} px 올랐다 (한 층 ${level} px)`);
  }
});

test("결과 화면에서 다시 시작하면 첫 홀부터 합계 0 으로 돈다", () => {
  const last: GameDef = { ...def, vars: { ...def.vars, hole: course.holes.length } };
  const s = scenario({ def: last, systems }).within(120, aiming, "마지막 홀이 놓인다", "start").wait(2);
  for (let i = 0; i < 20000 && s.state.scene !== "card"; i++) s.hold(game.bots.putter(s.state, def), 1);
  assert.equal(s.state.scene, "card");
  s.wait(60).within(300, (st) => st.scene === "title", "start 를 누르면 타이틀로", "start").wait(5).within(300, aiming, "다시 start 를 누르면 홀이 놓인다", "start");
  const v = vars(s.state);
  assert.deepEqual([v[V.hole], v[V.total], v[V.card]], [1, 0, ""]);
});

test("오르막에서 멈칫한 공은 선 것으로 치지 않고, 선 공은 겨누는 동안 움직이지 않는다", () => {
  const n = holeOf("풍차");
  for (let hold = 30; hold <= 60; hold += 3) {
    const s = at(n).hold("putt", hold).wait(1);
    for (let i = 0; i < 1500 && vars(s.state)[V.phase] === "roll"; i++) s.wait(1);
    if (vars(s.state)[V.phase] !== "aim") continue;
    const p = { ...ball(s.state).pos };
    s.wait(90);
    const q = ball(s.state).pos;
    assert.ok(Math.abs(q.x - p.x) < 0.5 && Math.abs(q.y - p.y) < 0.5, `${hold}틱: 선 뒤에 ${JSON.stringify(p)} → ${JSON.stringify(q)}`);
  }
});
