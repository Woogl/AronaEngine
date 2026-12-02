// 잉크바운드 계약 테스트: 공통 gameContract + 요청을 고정한 규칙 문장마다 하나.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fieldOf } from "../../../engine/sim/components.ts";
import { entitiesWith } from "../../../engine/sim/ecs.ts";
import { runHeadless } from "../../../engine/sim/headless.ts";
import type { Entity, GameDef, State } from "../../../engine/sim/types.ts";
import { baseline, gameContract } from "../../../engine/test/contract.ts";
import { scenario } from "../../../engine/test/scenario.ts";
import { C, F, V, vars } from "./components.gen.ts";
import * as game from "./index.ts";

const { def, systems, bots } = game;
const num = (e: Entity, path: string) => Number(fieldOf(e.components, path));
const str = (e: Entity, path: string) => String(fieldOf(e.components, path));
const at = (e: Entity, dy = 0) => `@${Math.round(e.pos.x)},${Math.round(e.pos.y + dy)}`;
const hand = (s: State) =>
  entitiesWith(s, C.card)
    .filter((c) => str(c, F.card.pile) === "hand")
    .sort((a, b) => num(a, F.card.order) - num(b, F.card.order));
const foes = (s: State) => entitiesWith(s, C.foe);
const hero = (s: State) => entitiesWith(s, C.hero)[0];
const ink = def.systems.find((x) => x.use === "inkRun")?.with as Record<string, never>;

/** 바로 전투에서 시작하는 정의 (덱·방을 정해 둔다) */
const battleDef = (deck: string, encounter = "goblin", extra: Record<string, number | string | boolean> = {}): GameDef => ({
  ...def,
  startScene: "battle",
  vars: { ...def.vars, deck, room: "fight", fights: 1, ...extra },
  systems: def.systems.map((sys) =>
    sys.use === "inkRun" ? { ...sys, with: { ...sys.with, encounters: { ...(ink.encounters as object), easy: [encounter], hard: [encounter] } } } : sys,
  ),
});
/** 화면 앞머리(카드가 손으로 들어오기까지)를 지나 주인공 턴이 된 전투 */
const inBattle = (d: GameDef, seed = 1) => {
  const sc = scenario({ def: d, systems }, { seed });
  sc.within(120, (s) => vars(s)[V.phase] === "hero", "주인공 턴 시작");
  sc.wait(30);
  return sc;
};

gameContract(game, { bot: "player" });

test("타이틀에서 원정 시작을 누르면 시작 덱 10장·체력 70 으로 지도에 선다", () => {
  const sc = scenario(game).wait(25).tap("play").wait(2);
  assert.equal(sc.state.scene, "map");
  assert.equal(vars(sc.state)[V.deck].split(" ").length, 10);
  assert.equal(vars(sc.state)[V.hp], 70);
  assert.ok(entitiesWith(sc.state, C.token).length === 1, "말이 지도에 있다");
});

test("지도는 갈림길로 이어지고, 첫 층은 전투, 마지막 층은 휴식, 그 뒤에 보스가 있다", () => {
  const sc = scenario(game).wait(25).tap("play").wait(2);
  const v = vars(sc.state);
  const lanes = 4;
  const rows = v[V.map].length / lanes;
  const row = (r: number) => v[V.map].slice(r * lanes, r * lanes + lanes).replaceAll(".", "");
  assert.match(row(0), /^F+$/);
  assert.match(row(rows - 1), /^R+$/);
  assert.ok(row(0).length >= 2, "첫 층에서 고를 길이 둘 이상");
  assert.ok(entitiesWith(sc.state, C.room).some((e) => num(e, F.room.node) === rows * lanes), "보스 칸");
});

test("지도에서 오른쪽을 누르고 있으면 말이 고른 칸 쪽으로 걷고, 닿으면 그 방에 들어간다", () => {
  const sc = scenario(game).wait(25).tap("play").wait(2);
  const x0 = entitiesWith(sc.state, C.token)[0].pos.x;
  sc.hold("right", 20);
  const x1 = entitiesWith(sc.state, C.token)[0].pos.x;
  assert.ok(x1 > x0, "오른쪽으로 걸었다");
  sc.wait(20);
  assert.equal(entitiesWith(sc.state, C.token)[0].pos.x, x1, "떼면 멈춘다");
  for (let t = 0; t < 200 && sc.state.scene === "map"; t++) sc.hold("right", 1);
  assert.equal(sc.state.scene, "battle", "첫 칸(전투)에 들어간다");
});

test("전투에 들어가면 손패 5장, 기력 3 으로 턴을 시작하고 적은 다음 행동을 미리 보인다", () => {
  const sc = inBattle(battleDef("strike strike strike strike strike defend defend defend defend splash"));
  assert.equal(hand(sc.state).length, 5);
  assert.equal(vars(sc.state)[V.energy], 3);
  const icon = entitiesWith(sc.state, C.intent_info)[0];
  assert.equal(str(icon, F.art.pic), "intent_attack", "고블린의 첫 행동은 공격");
});

test("카드를 적에게 끌어다 놓으면 기력을 쓰고 적이 피해를 입는다", () => {
  const sc = inBattle(battleDef("strike strike strike strike strike"));
  const card = hand(sc.state)[2];
  const foe = foes(sc.state)[0];
  const hp = num(foe, F.fighter.hp);
  sc.hold(["click", at(card)], 1).hold(["click", "@600,250"], 6).hold(["click", at(foe, -80)], 6).hold([at(foe, -80)], 1).wait(1);
  assert.equal(num(foes(sc.state)[0], F.fighter.hp), hp - 6);
  assert.equal(vars(sc.state)[V.energy], 2);
  assert.equal(hand(sc.state).length, 4);
});

test("카드를 눌러 고른 뒤 적을 누르거나, 키보드로 고르고 Space 를 눌러도 쓴다", () => {
  const sc = inBattle(battleDef("strike strike strike strike strike"));
  const foe = foes(sc.state)[0];
  const hp = num(foe, F.fighter.hp);
  sc.hold(["click", at(hand(sc.state)[0])], 1).wait(1).hold(["click", at(foe, -80)], 1).wait(1);
  assert.equal(num(foes(sc.state)[0], F.fighter.hp), hp - 6, "클릭 두 번");
  sc.tap("right").tap("play");
  assert.equal(num(foes(sc.state)[0], F.fighter.hp), hp - 12, "키보드");
  assert.equal(vars(sc.state)[V.energy], 1);
});

test("기력보다 비싼 카드는 쓸 수 없다", () => {
  const sc = inBattle(battleDef("heavy heavy heavy heavy heavy", "cyclops"));
  sc.tap("right").tap("play");
  assert.equal(vars(sc.state)[V.energy], 1);
  sc.tap("right").tap("play");
  assert.equal(vars(sc.state)[V.energy], 1, "2 기력짜리는 1 기력으로 못 쓴다");
  assert.equal(hand(sc.state).length, 4);
});

test("턴을 끝내면 적이 보여 준 의도대로 행동하고, 방어도가 피해를 먼저 막는다", () => {
  const sc = inBattle(battleDef("defend defend defend defend defend"));
  sc.tap("right").tap("play"); // 방어도 5
  assert.equal(num(hero(sc.state), F.fighter.block), 5);
  const hp = num(hero(sc.state), F.fighter.hp);
  sc.tap("end");
  sc.within(200, (s) => vars(s)[V.phase] === "hero" && vars(s)[V.turn] === 2, "다음 턴");
  assert.equal(num(hero(sc.state), F.fighter.hp), hp - 2, "고블린 찌르기 7 중 5 는 방어도가 막는다");
  assert.equal(num(hero(sc.state), F.fighter.block), 0, "방어도는 다음 턴에 사라진다");
});

test("적을 모두 쓰러뜨리면 금화를 얻고 보상 화면에서 고른 카드 한 장이 덱에 들어간다", () => {
  const d = battleDef("finale finale finale finale finale", "kobold", { energy: 3 });
  const sc = inBattle(d);
  const gold = vars(sc.state)[V.gold];
  sc.tap("right").tap("play");
  sc.within(200, (s) => s.scene === "reward", "보상 화면");
  assert.ok(vars(sc.state)[V.gold] > gold);
  sc.wait(30);
  const offer = entitiesWith(sc.state, C.card)[0];
  const id = str(offer, F.card.id);
  sc.hold(["click", at(offer)], 1).wait(2);
  assert.equal(sc.state.scene, "map");
  assert.deepEqual(vars(sc.state)[V.deck].split(" ").slice(-1), [id]);
});

test("체력이 0 이 되면 원정이 끝난다", () => {
  const d = battleDef("defend", "ogre", { hp: 3 });
  const r = runHeadless(d, systems, { seed: 1, maxTicks: 3000, inputs: Array.from({ length: 3000 }, (_, t) => (t % 40 === 0 ? ["end"] : [])) });
  assert.equal(r.status, "lost");
  assert.equal(r.final.scene, "lose");
});

test("휴식에서 다듬기를 고르고 덱 보기에서 카드를 고르면 그 카드가 강화된다", () => {
  const d: GameDef = { ...def, startScene: "rest", vars: { ...def.vars, deck: "strike defend" } };
  const sc = scenario({ def: d, systems }).wait(2);
  const up = entitiesWith(sc.state, "option").find((e) => str(e, F.option.what) === "upgrade");
  assert.ok(up);
  sc.hold(["click", at(up)], 1).wait(3);
  assert.equal(sc.state.scene, "deck");
  sc.tap("play").wait(2);
  assert.equal(sc.state.scene, "map");
  assert.equal(vars(sc.state)[V.deck], "strike defend+", "이름순 첫 카드(defend)가 강화되고 덱 순서는 그대로");
});

test("상점에서 금화로 카드를 사면 덱에 들어가고 금화가 준다", () => {
  const d: GameDef = { ...def, startScene: "shop", vars: { ...def.vars, deck: "strike", gold: 300 } };
  const sc = scenario({ def: d, systems }).wait(2);
  const offer = entitiesWith(sc.state, C.card)[0];
  const price = num(offer, F.card.price);
  sc.hold(["click", at(offer)], 1).wait(2);
  assert.equal(vars(sc.state)[V.gold], 300 - price);
  assert.equal(vars(sc.state)[V.deck], `strike ${str(offer, F.card.id)}`);
});

test("만남 방에서 선택지를 고르면 그 값을 치르고 효과를 얻은 뒤 지도로, 금화가 모자라면 고를 수 없다", () => {
  const meetDef = (gold: number): GameDef => ({
    ...def,
    startScene: "meet",
    vars: { ...def.vars, deck: "strike defend", gold },
    systems: def.systems.map((sys) =>
      sys.use === "inkRun" ? { ...sys, with: { ...sys.with, npcs: { smith: { name: "대장장이", art: "fig_npc5", meet: "smith" } } } } : sys,
    ),
  });
  const option = (s: State, i: number) => entitiesWith(s, "option").find((e) => str(e, F.option.what) === String(i)) as Entity;
  const rich = scenario({ def: meetDef(100), systems }).wait(2);
  assert.equal(vars(rich.state)[V.meetName], "대장장이");
  rich.hold(["click", at(option(rich.state, 0))], 1).wait(2);
  assert.equal(vars(rich.state)[V.gold], 75);
  assert.equal(vars(rich.state)[V.deck].split(" ").filter((id) => id.endsWith("+")).length, 1, "카드 한 장이 다듬어진다");
  assert.equal(rich.state.scene, "map");
  const poor = scenario({ def: meetDef(10), systems }).wait(2);
  poor.hold(["click", at(option(poor.state, 0))], 1).wait(2);
  assert.equal(poor.state.scene, "meet");
  assert.equal(vars(poor.state)[V.gold], 10);
});

test("덱 보기에서 휠을 굴리면 목록이 넘어가고, Esc 나 닫기 버튼으로 지도로 돌아온다", () => {
  const deck = Array.from({ length: 24 }, () => "strike").join(" ");
  const sc = scenario(game).wait(25).tap("play").wait(2);
  vars(sc.state)[V.deck] = deck;
  sc.tap("deck").wait(2);
  assert.equal(sc.state.scene, "deck");
  const y0 = entitiesWith(sc.state, C.card)[0].pos.y;
  sc.tap("scrolldown");
  assert.ok(entitiesWith(sc.state, C.card)[0].pos.y < y0, "아래로 넘겼다");
  sc.tap("back");
  assert.equal(sc.state.scene, "map");
  // 닫기 버튼은 보이는 상자 어디를 눌러도 닫힌다 (가장자리 포함)
  sc.tap("deck").wait(2);
  const close = entitiesWith(sc.state, C.close)[0];
  sc.hold(["click", `@${Math.round(close.pos.x + close.collider.w / 2 - 2)},${Math.round(close.pos.y)}`], 1).wait(2);
  assert.equal(sc.state.scene, "map");
});

test("보스를 쓰러뜨리면 원정에 성공한다", () => {
  const d = battleDef("finale finale finale finale finale finale finale finale", "kobold", { room: "boss", maxEnergy: 3 });
  const boss = d.systems.map((sys) => (sys.use === "inkRun" ? { ...sys, with: { ...sys.with, encounters: { ...(ink.encounters as object), boss: ["kobold"] } } } : sys));
  const r = runHeadless({ ...d, systems: boss }, systems, { seed: 1, maxTicks: 2000, policy: bots.player });
  assert.equal(r.status, "won");
  assert.equal(vars(r.final)[V.wins], 1);
});

test("숙련 봇은 여러 시드 중 일부에서 탑의 보스를 쓰러뜨리고, 쓰러져도 몇 층은 오른다", () => {
  const b = baseline("inkbound");
  const seeds = b.num("seeds");
  let wins = 0;
  for (let seed = 1; seed <= seeds; seed++) {
    const r = runHeadless(def, systems, { seed, maxTicks: 60000, policy: bots.player });
    if (r.status === "won") wins++;
    assert.ok(vars(r.final)[V.floor] >= b.num("minFloor"), `시드 ${seed}: ${vars(r.final)[V.floor]}층`);
  }
  assert.ok(wins >= b.num("minWins"), `승리 ${wins}/${seeds}`);
});
