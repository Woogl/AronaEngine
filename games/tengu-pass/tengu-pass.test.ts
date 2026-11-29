// 게임 계약 + 요청을 고정한 규칙 목록 (문장마다 테스트 하나).
import assert from "node:assert/strict";
import { test } from "node:test";
import { entities } from "../../engine/sim/ecs.ts";
import { runHeadless } from "../../engine/sim/headless.ts";
import { tileSpawns } from "../../engine/sim/tilemap.ts";
import type { GameDef, State } from "../../engine/sim/types.ts";
import { gameContract } from "../../engine/test/contract.ts";
import { scenario } from "../../engine/test/scenario.ts";
import { C, V, vars, type GameVars } from "./components.gen.ts";
import * as game from "./index.ts";

const { def, systems } = game;

gameContract(game, { bot: "ninja" });

/** scene 의 (x, y) 에서 바로 시작하는 정의 (변수도 덮어쓴다) */
const startAt = (scene: string, x: number, y: number, v: Partial<GameVars> = {}): { def: GameDef; systems: typeof systems } => ({
  def: { ...def, startScene: scene, vars: { ...def.vars, spawnX: x, spawnY: y, ...v } },
  systems,
});
/** 그 씬 타일맵 마커로 생기는 프리팹의 자리 */
const spawnOf = (scene: string, prefab: string) => {
  const sd = { ...def, ...def.scenes?.[scene] } as GameDef;
  const m = (tileSpawns(sd) ?? []).find((s) => s.prefab === prefab);
  assert.ok(m, `${scene} 에 ${prefab} 마커가 없다`);
  return { x: m.pos.x ?? 0, y: m.pos.y ?? 0 };
};
const player = (s: State) => entities(s).find((e) => C.player in e.components);
const talkScene = (s: State) => s.scene === "talk";
/** n 번 눌렀다 뗐다 (메뉴·대사 넘기기·연속 베기) */
const taps = (sc: ReturnType<typeof scenario>, action: string, n: number, gap = 6) => {
  for (let i = 0; i < n; i++) sc.tap(action).wait(gap);
  return sc;
};

test("조작: 마을에서 right 를 누르면 닌자가 오른쪽으로 걷는다", () => {
  const sc = scenario(startAt("village", 300, 200)).wait(2);
  const x0 = player(sc.state)?.pos.x ?? 0;
  const x1 = player(sc.hold("right", 30).state)?.pos.x ?? 0;
  assert.ok(x1 > x0 + 20, `${x0} → ${x1}`);
});

test("대사: 촌장을 보고 베기를 누르면 이름표가 붙은 대화창이 열리고, '맡겨 주세요' 를 고르면 부탁을 받고 수리검을 받는다", () => {
  const e = spawnOf("village", "elder");
  const sc = scenario(startAt("village", e.x, e.y + 16)).wait(2).tap("up").wait(2).within(4, talkScene, "대화 씬이 열린다", "attack");
  const speaker = entities(sc.wait(2).state).find((x) => C.speaker in x.components);
  assert.equal(speaker?.components.label?.text, "{@elder}");
  // 대사 두 줄을 넘기면 선택지, 첫 선택지(맡겨 주세요)를 고른다
  sc.wait(2).tap("attack").wait(2).within(60, (s) => vars(s)[V.quest] === "accepted", "부탁을 받는다", "attack");
  assert.equal(vars(sc.state)[V.stars], 8);
});

test("가게: 상인에게 엽전 10냥으로 물약을 사고, 엽전이 모자라면 살 수 없다", () => {
  const m = spawnOf("village", "merchant");
  const buy = (coins: number) =>
    scenario(startAt("village", m.x, m.y + 16, { coins }))
      .wait(2)
      .tap("up")
      .wait(2)
      .within(4, talkScene, "대화 씬", "attack")
      .wait(4)
      .tap("attack")
      .wait(4).state;
  assert.deepEqual([vars(buy(12))[V.potions], vars(buy(12))[V.coins]], [1, 2]);
  assert.deepEqual([vars(buy(3))[V.potions], vars(buy(3))[V.coins]], [0, 3]);
});

test("전투: 칼에 베인 슬라임은 뒤로 밀리고, 두 번 베이면 사라진다", () => {
  const sl = spawnOf("forest", "slime");
  const sc = scenario(startAt("forest", sl.x - 16, sl.y, { hp: 99, maxHp: 99 })).wait(1).tap("right");
  const count = (s: State) => entities(s).filter((e) => C.slime in e.components).length;
  const before = count(sc.state);
  const x0 = entities(sc.state).filter((e) => C.slime in e.components).sort((a, b) => Math.abs(a.pos.x - sl.x) - Math.abs(b.pos.x - sl.x))[0].pos.x;
  taps(sc, "attack", 1, 12);
  const pushed = entities(sc.state).filter((e) => C.slime in e.components).sort((a, b) => Math.abs(a.pos.x - x0) - Math.abs(b.pos.x - x0))[0];
  assert.ok(pushed.pos.x > x0 + 10, `밀림 ${x0} → ${pushed.pos.x}`);
  assert.equal(pushed.components.foe.hp, 1);
  for (let i = 0; i < 6 && count(sc.state) === before; i++) sc.hold("right", 8).tap("attack").wait(12);
  assert.equal(count(sc.state), before - 1);
});

test("피해: 적에 닿으면 하트가 하나 줄고, 하트가 0 이 되면 쓰러짐 화면으로 간다", () => {
  const sl = spawnOf("forest", "slime");
  const sc = scenario(startAt("forest", sl.x, sl.y, { hp: 2 })).within(30, (s) => vars(s)[V.hp] === 1, "닿으면 하트가 준다");
  sc.within(400, (s) => s.scene === "fallen", "하트가 0 이면 쓰러진다", ["left", "right"]);
});

test("물약: 물약이 있으면 하트가 0 이 되어도 하트가 가득 차서 일어선다", () => {
  const sl = spawnOf("forest", "slime");
  const sc = scenario(startAt("forest", sl.x, sl.y, { hp: 1, potions: 1 })).within(30, (s) => vars(s)[V.potions] === 0, "물약을 쓴다");
  assert.equal(vars(sc.state)[V.hp], vars(sc.state)[V.maxHp]);
  assert.equal(sc.state.scene, "forest");
});

test("열쇠: 숲 상자를 열면 열쇠가 나오고, 열쇠가 없으면 잠긴 문에 막히며, 있으면 문이 열린다", () => {
  const c = spawnOf("forest", "chest_forest");
  const opened = scenario(startAt("forest", c.x + 16, c.y)).wait(2).tap("left").within(6, (s) => vars(s)[V.key] === 1, "상자에서 열쇠", "attack");
  assert.equal(vars(opened.state)[V.forestKey], true);
  const g = spawnOf("forest", "gate_forest");
  const blocked = scenario(startAt("forest", g.x + 16, g.y + 24)).hold("up", 60).state;
  assert.ok((player(blocked)?.pos.y ?? 0) > g.y, "열쇠가 없으면 문을 지나지 못한다");
  scenario(startAt("forest", g.x + 16, g.y + 24, { key: 1 })).within(90, (s) => vars(s)[V.forestGate] === true && (player(s)?.pos.y ?? 999) < g.y, "열쇠가 있으면 문이 열려 지나간다", "up");
});

test("보스: 텐구를 처음 만나면 텐구가 말을 걸고, 텐구 체력이 0 이 되면 방울을 되찾는 승리 화면으로 간다", () => {
  const b = spawnOf("arena", "tengu");
  const met = scenario(startAt("arena", b.x, b.y + 60)).within(4, talkScene, "텐구가 말을 건다");
  assert.equal(taps(met, "attack", 4).state.scene, "arena");
  // 체력 1 짜리 텐구를 바로 앞에서 벤다
  const one = startAt("arena", b.x, b.y + 24, { bossMet: true });
  const tengu = one.def.prefabs?.tengu;
  assert.ok(tengu?.components?.foe);
  one.def = { ...one.def, prefabs: { ...one.def.prefabs, tengu: { ...tengu, components: { ...tengu.components, foe: { ...tengu.components.foe, hp: 1 } } } } };
  scenario(one).wait(2).tap("up").within(400, (s) => s.scene === "victory", "텐구를 쓰러뜨리면 승리 화면", "attack");
});

test("숙련 봇(ninja)은 마을에서 출발해 텐구를 쓰러뜨린다", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: 20000, policy: game.bots.ninja });
  assert.equal(r.final.scene, "victory");
});

test("설정: 소리 버튼은 소리 크기를 바꾸고, 언어 버튼은 영어로 바꾼다", () => {
  const sc = scenario(game).wait(22).tap("down").tap("attack").wait(2);
  assert.equal(sc.state.scene, "settings");
  const v0 = vars(sc.state)[V.volume];
  sc.wait(22).tap("down").tap("attack").wait(2);
  assert.notEqual(vars(sc.state)[V.volume], v0);
  sc.tap("up").tap("attack").wait(2);
  assert.equal(vars(sc.state)[V.lang], "en");
});
