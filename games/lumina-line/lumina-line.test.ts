// 루미나 라인 계약 테스트: 공통 gameContract + 요청을 고정한 규칙 문장마다 하나.
import assert from "node:assert/strict";
import { test } from "node:test";
import { fieldOf, has } from "../../engine/sim/components.ts";
import { entitiesWith } from "../../engine/sim/ecs.ts";
import { runHeadless } from "../../engine/sim/headless.ts";
import { resolvePrefab } from "../../engine/sim/prefabs.ts";
import type { State } from "../../engine/sim/types.ts";
import { gameContract } from "../../engine/test/contract.ts";
import { scenario } from "../../engine/test/scenario.ts";
import { C, F } from "./components.gen.ts";
import * as game from "./index.ts";

const { def, systems, bots } = game;

gameContract(game, { bot: "commander" });

/** 타이틀에서 출격을 눌러 첫 전투(못 깬 첫 스테이지)에 들어간 시나리오 */
const battle = (cleared = 0) => scenario(game, { saved: { cleared } }).wait(25).tap("confirm").wait(25);
const units = (s: State, side: "ally" | "foe") => entitiesWith(s, C.unit).filter((e) => has(e, side) && !["die", "win"].includes(String(fieldOf(e.components, F.fsm.state))));
const cards = (s: State) => entitiesWith(s, C.card).sort((a, b) => Number(fieldOf(a.components, F.card.slot)) - Number(fieldOf(b.components, F.card.slot)));
const deal = def.systems.find((x) => x.use === "deal")?.with as { cards: { prefab: string; cost: number }[] };
const cardOf = (s: State, slot: number) => deal.cards[Number(fieldOf(cards(s)[slot].components, F.card.pick))];

test("코스트는 시간이 지나면 저절로 차고 10 을 넘지 않는다", () => {
  const sc = battle();
  const c0 = Number(sc.state.vars.cost);
  sc.wait(Number(sc.state.vars.costTicks) * 3);
  assert.equal(Number(sc.state.vars.cost), c0 + 3);
  sc.wait(60 * 20);
  assert.equal(Number(sc.state.vars.cost), 10);
});

test("카드를 내면 그 카드 값만큼 코스트가 줄고 그 소녀가 아군 기지 앞에 나오며, 낸 자리는 NEXT 카드로 바뀐다", () => {
  const sc = battle().wait(60 * 8);
  const card = cardOf(sc.state, 0);
  const next = Number(sc.state.vars.nextCard);
  const cost = Number(sc.state.vars.cost);
  sc.tap("one");
  assert.equal(Number(sc.state.vars.cost), cost - card.cost);
  const mine = units(sc.state, "ally");
  assert.equal(mine.length, 1);
  assert.ok(has(mine[0], card.prefab.replace("ally_", "")), `${card.prefab} 가 나와야 한다`);
  assert.ok(mine[0].pos.x < 200, "아군 기지 앞");
  assert.equal(Number(fieldOf(cards(sc.state)[0].components, F.card.pick)), next);
});

test("코스트가 모자라면 카드를 내도 아무도 나오지 않는다", () => {
  const sc = battle();
  const keys = ["one", "two", "three", "four"];
  const pricey = () => [0, 1, 2, 3].find((i) => cardOf(sc.state, i).cost > Number(sc.state.vars.cost));
  // 손의 카드가 모두 낼 만하면 싼 카드부터 내서 코스트를 줄인다
  while (pricey() === undefined) sc.tap(keys[[0, 1, 2, 3].sort((a, b) => cardOf(sc.state, a).cost - cardOf(sc.state, b).cost)[0]]);
  const before = units(sc.state, "ally").length;
  const cost = Number(sc.state.vars.cost);
  const from = sc.events.length;
  sc.tap(keys[pricey()!]);
  assert.ok(sc.events.slice(from).some((e) => e.type === "deny"), "거절 이벤트");
  assert.equal(units(sc.state, "ally").length, before);
  assert.equal(Number(sc.state.vars.cost), cost);
});

test("키보드 커서: 좌우로 카드를 고르고 confirm 으로 낸다", () => {
  const sc = battle().wait(60 * 10);
  const card = cardOf(sc.state, 2);
  sc.tap("right").tap("right").tap("confirm");
  assert.ok(units(sc.state, "ally").some((e) => has(e, card.prefab.replace("ally_", ""))));
});

test("유닛은 앞으로 걸어가다가 적을 만나면 멈춰서 자동으로 싸운다", () => {
  const sc = battle().wait(60 * 4).tap("one");
  const id = units(sc.state, "ally")[0].id;
  const x0 = units(sc.state, "ally")[0].pos.x;
  sc.wait(60);
  const me = () => entitiesWith(sc.state, C.unit).find((e) => e.id === id);
  assert.ok((me()?.pos.x ?? 0) > x0 + 20, "앞으로 걷는다");
  sc.within(60 * 40, (s) => ["attack", "idle"].includes(String(fieldOf(entitiesWith(s, C.unit).find((e) => e.id === id)?.components ?? {}, F.fsm.state))), "적 앞에서 멈춰 싸운다");
  const st = me();
  assert.ok(st && st.vel.x === 0);
  sc.within(60 * 3, (_, ev) => ev.some((e) => (e.type === "strike" && e.b === id) || (["fire", "cast"].includes(e.type) && e.a === id)), "그 소녀가 공격한다");
});

test("그림자 기지 체력이 0 이 되면 이기고 다음 스테이지가 열린다", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: 60 * 240, policy: bots.commander });
  assert.equal(r.final.scene, "won");
  assert.equal(Number(r.final.vars.foeHp), 0);
  assert.equal(Number(r.final.vars.cleared), 1);
});

test("아무것도 하지 않으면 아군 기지가 무너져 진다", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: 60 * 240, policy: bots.idle });
  assert.equal(r.final.scene, "lost");
  assert.equal(Number(r.final.vars.baseHp), 0);
});

test("스킬 게이지가 찬 소녀는 스킬 칸에 나타나고, 누르면 컷인이 나온 뒤 스킬이 발동한다", () => {
  const sc = battle().wait(60 * 4).tap("one");
  sc.within(60 * 20, (s) => entitiesWith(s, C.dock).some((d) => Number(fieldOf(d.components, F.dock.unit)) > 0), "스킬 칸에 나타난다");
  const id = Number(fieldOf(entitiesWith(sc.state, C.dock).find((d) => Number(fieldOf(d.components, F.dock.slot)) === 0)!.components, F.dock.unit));
  sc.tap("q");
  assert.equal(sc.state.scene, "cutin");
  sc.within(120, (s) => s.scene !== "cutin", "컷인이 끝난다");
  sc.within(60, (_, ev) => ev.some((e) => e.type === "cast" && e.a === id), "스킬이 발동한다");
});

test("나오는 유닛은 모두 소녀다 (여덟 명과 그림자 여왕)", () => {
  const girls = ["rin", "sena", "mimi", "ciel", "lumi", "nyx", "hana", "kaede", "umbra"];
  const unitPrefabs = Object.keys(def.prefabs ?? {}).filter((n) => resolvePrefab(def, n)?.components?.unit?.kind);
  assert.ok(unitPrefabs.length >= 17);
  for (const n of unitPrefabs) assert.ok(girls.some((g) => resolvePrefab(def, n)?.components?.[g]), n);
});

test("세 번째 스테이지는 그림자 기지가 65% 이하로 깎이면 보스가 나온다", () => {
  const seen: { scene: string; ratio: number }[] = [];
  const policy: typeof bots.commander = (s, d) => {
    if (s.events.some((e) => e.type === "boss")) seen.push({ scene: s.scene, ratio: Number(s.vars.foeHp) / Number(s.vars.foeMax) });
    return bots.commander(s, d);
  };
  runHeadless(def, systems, { seed: 2, maxTicks: 60 * 300, policy, saved: { cleared: 2 } });
  assert.equal(seen.length, 1, "보스는 한 번 나온다");
  assert.equal(seen[0].scene, "rift");
  assert.ok(seen[0].ratio <= 0.65, `기지 체력 ${seen[0].ratio}`);
});

test("잠긴 스테이지는 고를 수 없다", () => {
  const sc = scenario(game).wait(25).tap("right").tap("confirm").wait(25);
  assert.equal(sc.state.scene, "select");
  const from = sc.events.length;
  sc.tap("down").tap("confirm").wait(2);
  assert.equal(sc.state.scene, "select", "2스테이지는 1스테이지를 깨야 열린다");
  assert.ok(sc.events.slice(from).some((e) => e.type === "deny"), "거절 이벤트");
});
