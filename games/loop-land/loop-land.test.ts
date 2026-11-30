// 루프 랜드 계약 테스트: 공통 계약 + 요청을 고정한 규칙 문장마다 테스트 하나.
import assert from "node:assert/strict";
import { test } from "node:test";
import { entitiesWith } from "../../engine/sim/ecs.ts";
import { runHeadless } from "../../engine/sim/headless.ts";
import type { GameDef, State } from "../../engine/sim/types.ts";
import { gameContract } from "../../engine/test/contract.ts";
import { scenario, type Scenario } from "../../engine/test/scenario.ts";
import * as game from "./index.ts";

const { def, systems, bots } = game;

gameContract(game, { bot: "builder" });

const park = def.systems.find((x) => x.use === "park")?.with as { dayTicks: number; days: number; startMoney: number; goalGuests: number; goalRating: number };
/** 트랙 글자 → 숫자 키 액션 */
const KEY: Record<string, string> = { S: "one", L: "two", R: "three", U: "four", D: "five", H: "six", V: "seven", B: "eight", O: "nine", Q: "ten", W: "eleven", P: "twelve" };

/** 타이틀에서 "공원 열기" 를 눌러 공원을 연다 */
const play = (d: GameDef = def) => scenario({ def: d, systems }).tap("pick").wait(4);
/** 방향키로 커서를 칸 (x, y) 로 (처음 카메라는 북쪽이 위) */
function cursor(sc: Scenario, x: number, y: number): Scenario {
  while (Number(sc.state.vars.cx) !== x) sc.tap(Number(sc.state.vars.cx) < x ? "right" : "left");
  while (Number(sc.state.vars.cy) !== y) sc.tap(Number(sc.state.vars.cy) < y ? "down" : "up");
  return sc;
}
const rides = (s: State) => entitiesWith(s, "ride").map((e) => e.components.ride as { lot: number; track: string; state: string; served: number; revenue: number; price: number });
const stalls = (s: State) => entitiesWith(s, "stall").map((e) => ({ ...(e.components.stall as { shop: string; sold: number }), x: Math.floor(e.pos.x / 40), y: Math.floor(e.pos.y / 40) }));
/** 스틸 코스터를 가 땅에 짓고 트랙을 놓는다 (done 이면 완성·개장도) */
function coaster(sc: Scenario, track: string, done = true): Scenario {
  sc.tap("one").tap("pick");
  cursor(sc, 15, 18).tap("use");
  for (const ch of track) sc.tap(KEY[ch]);
  return done ? sc.tap("done") : sc;
}
/** 메뉴 키 → 첫 칸 가게를 칸에 놓는다 */
const shop = (sc: Scenario, menu: string, x: number, y: number) => cursor(sc.tap(menu).tap("pick"), x, y).tap("use").tap("back");
/** 코스터가 돌고 버거 가게가 있는 공원 (손님 시험용) */
const busy = () => shop(coaster(play(), "ULHLVWOL"), "two", 19, 36).tap("speed").tap("speed");

test("빈 땅을 고르고 코스터를 고르면 역이 생기고 짓기 화면이 열린다", () => {
  const sc = play().tap("one").tap("pick");
  assert.equal(sc.state.vars.tool, "coaster:steel");
  cursor(sc, 15, 18).tap("use");
  assert.equal(sc.state.vars.mode, "build");
  assert.deepEqual(rides(sc.state).map((r) => [r.lot, r.state]), [[0, "build"]]);
  assert.equal(sc.state.vars.money, park.startMoney - 800);
  const keys = entitiesWith(sc.wait(1).state, "pick").map((e) => (e.components.pick as { key: string }).key);
  assert.ok(keys.includes("el:O"), "스틸 코스터 짓기 단추에 루프가 있다");
});

test("트랙이 역 뒤로 돌아와야 완성·개장된다", () => {
  const sc = coaster(play(), "U");
  assert.equal(rides(sc.state)[0].state, "build");
  assert.match(String(sc.state.vars.msg), /역 뒤쪽/);
  for (const ch of "LHLVWOL") sc.tap(KEY[ch]);
  sc.tap("done");
  assert.equal(rides(sc.state)[0].state, "open");
  assert.equal(sc.state.vars.mode, "");
});

test("루프 앞에 속도가 모자라면 시험 운행이 실패해 개장하지 못한다", () => {
  const sc = coaster(play(), "SLSSLSSLOL");
  assert.equal(rides(sc.state)[0].state, "build");
  assert.match(String(sc.state.vars.msg), /루프를 못 넘었어요/);
});

test("트랙 조각을 놓으면 돈이 들고, 되돌리면 돌려받는다", () => {
  const sc = coaster(play(), "U", false);
  const money = Number(sc.state.vars.money);
  sc.tap("undo");
  assert.ok(Number(sc.state.vars.money) > money);
  assert.equal(rides(sc.state)[0].track, "");
});

test("가게는 길 바로 옆 잔디에만 놓이고 값이 든다", () => {
  const sc = cursor(play().tap("two").tap("pick"), 15, 25).tap("use");
  assert.equal(stalls(sc.state).filter((s) => s.shop === "burger").length, 0);
  const money = Number(sc.state.vars.money);
  cursor(sc, 19, 36).tap("use");
  assert.deepEqual(stalls(sc.state).filter((s) => s.shop === "burger").map((s) => [s.x, s.y]), [[19, 36]]);
  assert.equal(sc.state.vars.money, money - 150);
});

test("손님은 개장한 코스터에 줄을 서서 타고, 탈 때 요금을 낸다", () => {
  const sc = busy().within(12000, (s) => rides(s).some((r) => r.served > 0), "손님이 코스터를 탄다");
  const r = rides(sc.state)[0];
  assert.equal(r.revenue, r.served * r.price);
  sc.within(3000, (_, ev) => ev.some((e) => e.type === "cheer" || e.type === "boo"), "내린 손님이 기쁨·실망 몸짓을 한다");
});

test("배고프거나 목마른 손님은 가게에서 사 먹는다", () => {
  busy().within(12000, (s) => stalls(s).some((x) => x.shop === "burger" && x.sold > 0), "버거가 팔린다");
});

test("다 먹은 손님은 쓰레기통이 없으면 길에 쓰레기를 버리고, 청소부가 줍는다", () => {
  const sc = busy().within(20000, (s) => entitiesWith(s, "litter").length > 0, "길에 쓰레기가 생긴다");
  sc.tap("six").within(6000, (_, ev) => ev.some((e) => e.type === "sweep"), "청소부가 쓰레기를 줍는다");
});

test("목표를 이루면 상금을 받고 새 코스터·가게가 열린다", () => {
  const sc = play();
  const money = Number(sc.state.vars.money);
  coaster(sc, "ULHLVWOL");
  assert.equal(sc.state.vars.goal, 1);
  assert.ok(sc.events.some((e) => e.type === "goal"));
  assert.ok(Number(sc.state.vars.money) > money - 1400 + 100); // 상금
  sc.tap("one").tap("right").tap("pick"); // 목표 1 로 열리는 와일드 마우스
  assert.equal(sc.state.vars.tool, "coaster:mouse");
});

test("화면을 돌리면 방향키가 화면 방향대로 커서를 옮긴다", () => {
  const sc = play();
  const x = Number(sc.state.vars.cx), y = Number(sc.state.vars.cy);
  sc.tap("up");
  assert.deepEqual([sc.state.vars.cx, sc.state.vars.cy], [x, y - 1]); // 북쪽이 위
  sc.tap("rotr").wait(30).tap("up");
  assert.deepEqual([sc.state.vars.cx, sc.state.vars.cy], [x + 1, y - 1]); // 돌린 뒤에는 동쪽이 위
});

test("마우스로 가리킨 바닥 칸이 커서가 된다", () => {
  const sc = play().wait(30).hold("@480,270", 2);
  // 카메라는 눈(입구 앞 칸)을 화면 가운데에 둔다
  assert.deepEqual([sc.state.vars.cx, sc.state.vars.cy], [20, 34]);
  assert.equal(sc.state.vars.mouse, true);
});

test("손님 80명·평점 70 을 이루면 이긴다: 짓기 봇은 축제 날 전에 이긴다", () => {
  const r = runHeadless(def, systems, { seed: 3, maxTicks: (park.days + 1) * park.dayTicks + 2000, policy: bots.builder });
  assert.equal(r.status, "won");
  assert.ok(Number(r.vars.day) <= park.days);
  assert.ok(Number(r.vars.guests) >= park.goalGuests && Number(r.vars.rating) >= park.goalRating);
});

test("축제 날이 지나도록 못 이루면 진다", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: (park.days + 1) * park.dayTicks + 200, policy: bots.idle });
  assert.equal(r.status, "lost");
  assert.match(String(r.vars.endText), /축제 날까지/);
});

test("빚을 진 채로 3일이 지나면 공원이 문을 닫는다", () => {
  const poor: GameDef = { ...def, systems: def.systems.map((x) => (x.use === "park" ? { ...x, with: { ...x.with, startMoney: -2000 } } : x)) };
  const r = runHeadless(poor, systems, { seed: 1, maxTicks: 4 * park.dayTicks, policy: bots.idle });
  assert.equal(r.status, "lost");
  assert.match(String(r.vars.endText), /빚/);
});

test("탄 손님은 저마다 다른 열차 자리에 앉는다", () => {
  const sc = busy();
  for (let i = 0; i < 40; i++) {
    sc.wait(150);
    const cars = entitiesWith(sc.state, "car").length;
    const seats = entitiesWith(sc.state, "guest")
      .map((e) => e.components.guest as { st: string; seat: number })
      .filter((g) => g.st === "ride")
      .map((g) => g.seat);
    assert.equal(new Set(seats).size, seats.length, "자리가 겹친다");
    assert.ok(seats.every((k) => k >= 0 && k < cars * 2), `열차에 없는 자리: ${seats}`);
  }
});

test("이긴 뒤 계속 운영하면 축제 날이 지나도 지지 않는다", () => {
  const sc = play();
  sc.state.vars.won = true;
  sc.state.vars.day = park.days + 1;
  sc.wait(park.dayTicks + 60);
  assert.notEqual(sc.state.scene, "lost");
});
