// 게임 계약 + 요청을 고정한 규칙 목록 (문장마다 테스트 하나).
import assert from "node:assert/strict";
import { test } from "node:test";
import { entities } from "../../engine/sim/ecs.ts";
import { runHeadless } from "../../engine/sim/headless.ts";
import { solidAt, tileSpawns } from "../../engine/sim/tilemap.ts";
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
const looks = (look: string) => (e: ReturnType<typeof entities>[number]) => e.components.body?.look === look;
const isSlime = looks("slime");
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
  const rich = vars(buy(12)), poor = vars(buy(3));
  assert.deepEqual([rich[V.potions], rich[V.coins]], [1, 2]);
  assert.deepEqual([poor[V.potions], poor[V.coins]], [0, 3]);
});

test("전투: 칼에 베인 슬라임은 뒤로 밀리고, 두 번 베이면 사라진다", () => {
  const sl = spawnOf("field", "slime");
  const sc = scenario(startAt("field", sl.x - 16, sl.y, { hp: 99, maxHp: 99 })).wait(1).tap("right");
  const count = (s: State) => entities(s).filter(isSlime).length;
  const before = count(sc.state);
  const x0 = entities(sc.state).filter(isSlime).sort((a, b) => Math.abs(a.pos.x - sl.x) - Math.abs(b.pos.x - sl.x))[0].pos.x;
  taps(sc, "attack", 1, 12);
  const pushed = entities(sc.state).filter(isSlime).sort((a, b) => Math.abs(a.pos.x - x0) - Math.abs(b.pos.x - x0))[0];
  assert.ok(pushed.pos.x > x0 + 10, `밀림 ${x0} → ${pushed.pos.x}`);
  assert.equal(pushed.components.foe.hp, 1);
  for (let i = 0; i < 6 && count(sc.state) === before; i++) sc.hold("right", 8).tap("attack").wait(12);
  assert.equal(count(sc.state), before - 1);
});

test("피해: 적에 닿으면 하트가 하나 줄고, 하트가 0 이 되면 쓰러짐 화면으로 간다", () => {
  const sl = spawnOf("field", "slime");
  const sc = scenario(startAt("field", sl.x, sl.y, { hp: 2 })).within(30, (s) => vars(s)[V.hp] === 1, "닿으면 하트가 준다");
  sc.within(400, (s) => s.scene === "fallen", "하트가 0 이면 쓰러진다", ["left", "right"]);
});

test("물약: 물약이 있으면 하트가 0 이 되어도 하트가 가득 차서 일어선다", () => {
  const sl = spawnOf("field", "slime");
  const sc = scenario(startAt("field", sl.x, sl.y, { hp: 1, potions: 1 })).within(30, (s) => vars(s)[V.potions] === 0, "물약을 쓴다");
  assert.equal(vars(sc.state)[V.hp], vars(sc.state)[V.maxHp]);
  assert.equal(sc.state.scene, "field");
});

test("열쇠: 숲 상자를 열면 열쇠가 나오고, 열쇠가 없으면 잠긴 문에 막히며, 있으면 문이 열린다", () => {
  const c = spawnOf("forest", "chest_forest");
  const opened = scenario(startAt("forest", c.x + 16, c.y)).wait(2).tap("left").within(6, (s) => vars(s)[V.key] === 1, "상자에서 열쇠", "attack");
  assert.equal(vars(opened.state)[V.forestKey], true);
  // 다시 들어와도 연 상자는 열린 채다
  const again = scenario(startAt("forest", c.x + 16, c.y, { forestKey: true })).wait(2).state;
  assert.equal(entities(again).find((e) => e.components.chest?.id === "forestKey")?.components.chest.opened, true);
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

test("문: 열쇠를 들고 문 앞에서 베기를 누르면 잠겼다는 말 없이 문이 열린다", () => {
  const g = spawnOf("forest", "gate_forest");
  const sc = scenario(startAt("forest", g.x + 8, g.y + 20, { key: 1 })).wait(2).tap("up").wait(2).tap("attack").wait(2);
  assert.notEqual(sc.state.scene, "talk");
  assert.equal(vars(sc.state)[V.forestGate], true);
  assert.equal(vars(sc.state)[V.key], 0);
});

test("하트 그릇: 숲 구석과 사당 빈 방의 큰 상자를 열면 최대 하트가 하나씩 늘고 하트가 가득 찬다", () => {
  for (const [scene, prefab] of [["forest", "chest_forest_heart"], ["shrine", "chest_shrine_heart"]] as const) {
    const c = spawnOf(scene, prefab);
    const sc = scenario(startAt(scene, c.x, c.y + 16, { hp: 1 })).wait(2).tap("up").within(6, (s) => vars(s)[V.maxHp] === 5, `${scene} 하트 그릇`, "attack");
    assert.equal(vars(sc.state)[V.hp], 5);
  }
});

test("하트 그릇: 상인은 25냥에 하트 그릇을 한 번만 판다", () => {
  const m = spawnOf("village", "merchant");
  const shop = (v: Partial<GameVars>) =>
    taps(scenario(startAt("village", m.x, m.y + 16, v)).wait(2).tap("up").wait(2).within(4, talkScene, "대화 씬", "attack").wait(4), "down", 2).tap("attack").wait(4).state;
  const bought = vars(shop({ coins: 30 }));
  assert.deepEqual([bought[V.maxHp], bought[V.coins], bought[V.heartSold]], [5, 5, true]);
  const sold = vars(shop({ coins: 30, heartSold: true }));
  assert.deepEqual([sold[V.maxHp], sold[V.coins]], [4, 30]);
});

test("구르기: roll 을 누르면 빠르게 구르고, 구르는 동안은 적에 닿아도 하트가 줄지 않는다", () => {
  const sc = scenario(startAt("village", 300, 200)).wait(2).hold("right", 1);
  const x0 = player(sc.state)?.pos.x ?? 0;
  const x1 = player(sc.tap("roll").wait(12).state)?.pos.x ?? 0;
  assert.ok(x1 - x0 > 30, `구른 거리 ${x1 - x0}`);
  // 슬라임 위에서 구르는 동안은 맞지 않는다
  const sl = spawnOf("field", "slime");
  const on = scenario(startAt("field", sl.x, sl.y)).tap("roll").wait(10).state;
  assert.equal(vars(on)[V.hp], 4);
});

test("모아 베기: 벤 뒤 꾹 누르고 있다가 떼면 회전 베기(피해 2)가 나가고, 짧게 누르면 안 나간다", () => {
  const spins = (hold: number) => entities(scenario(startAt("village", 300, 200)).wait(2).hold("attack", hold).wait(1).state).filter((e) => e.sprite === "spin" || e.components.blade?.dmg === 2);
  assert.equal(spins(10).length, 0);
  const sp = spins(40);
  assert.equal(sp.length, 1);
  assert.equal(sp[0].components.blade.dmg, 2);
  // 체력 3 짜리 슬라임 옆에서: 첫 베기 1 + 회전 베기 2 로 쓰러진다
  const sl = spawnOf("field", "slime");
  const tough = startAt("field", sl.x - 14, sl.y, { hp: 99, maxHp: 99 });
  const slime = tough.def.prefabs?.slime;
  assert.ok(slime?.components);
  tough.def = { ...tough.def, prefabs: { ...tough.def.prefabs, slime: { ...slime, components: { ...slime.components, foe: { ...slime.components.foe, hp: 3, speed: 0 } } } } };
  const sc = scenario(tough).wait(1).tap("right");
  const count = (s: State) => entities(s).filter(isSlime).length;
  const gap = (s: State) => Math.min(...entities(s).filter(isSlime).map((e) => Math.abs(e.pos.x - (player(s)?.pos.x ?? 0)) + Math.abs(e.pos.y - (player(s)?.pos.y ?? 0))));
  const before = count(sc.state);
  sc.hold("attack", 40);
  assert.equal(count(sc.state), before, "한 번 베어서는 안 쓰러진다");
  // 기운을 모은 채 다가가 바로 옆에서 뗀다
  sc.within(60, (s) => gap(s) < 18, "기운을 모은 채 슬라임에게 다가간다", ["attack", "right"]).wait(14);
  assert.equal(count(sc.state), before - 1, "회전 베기로 쓰러진다");
});

test("보스: 텐구가 쓰러진 뒤에는 남은 깃털·유령에 맞아도 쓰러지지 않고 승리 화면으로 간다", () => {
  const b = spawnOf("arena", "tengu");
  const one = startAt("arena", b.x, b.y + 24, { bossMet: true, hp: 1 });
  const tengu = one.def.prefabs?.tengu;
  assert.ok(tengu?.components?.foe);
  // 방 구석에 깃털·유령을 남겨 둔다
  const arena = one.def.scenes?.arena;
  assert.ok(arena);
  const leftovers = [{ prefab: "feather", pos: { x: 24, y: 200 } }, { prefab: "ghost", pos: { x: 360, y: 200 } }];
  one.def = {
    ...one.def,
    prefabs: { ...one.def.prefabs, tengu: { ...tengu, components: { ...tengu.components, foe: { ...tengu.components.foe, hp: 1 } } } },
    scenes: { ...one.def.scenes, arena: { ...arena, initial: [...(arena.initial ?? []), ...leftovers] } },
  };
  const sc = scenario(one).wait(2);
  assert.equal(entities(sc.state).filter((e) => C.shot in e.components || looks("ghost")(e)).length, 2);
  sc.tap("up").within(30, (s) => vars(s)[V.bossHp] === 0, "텐구를 쓰러뜨린다", "attack");
  // 쓰러지면 남은 깃털·유령을 치우고, 쓰러진 텐구에 닿아도 하트가 줄지 않는다
  sc.wait(2);
  assert.equal(entities(sc.state).filter((e) => C.shot in e.components || (C.foe in e.components && !(C.boss in e.components))).length, 0);
  sc.within(200, (s) => s.scene === "victory", "승리 화면", ["left", "right"]);
  assert.equal(vars(sc.state)[V.hp], 1);
});

test("길: 사람이 걸어서 지날 수 있다 (막히지 않은 칸은 모두 시작 자리에서 걸어서 닿고, 상자·사람 옆엔 설 자리가 있다)", () => {
  for (const name of ["village", "field", "lake", "forest", "shrine", "arena"]) {
    const sd = { ...def, ...def.scenes?.[name] } as GameDef;
    const tm = sd.tilemap;
    assert.ok(tm);
    const h = tm.rows.length, w = [...tm.rows[0]].length;
    const cell = (x: number, y: number) => tm.legend[[...tm.rows[y]][x]];
    const open = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && !cell(x, y).solid;
    const start = spawnOf(name, "player"), ts = tm.tileSize;
    const seen = new Set([`${Math.floor(start.x / ts)},${Math.floor(start.y / ts)}`]);
    const q = [[Math.floor(start.x / ts), Math.floor(start.y / ts)]];
    while (q.length) {
      const [x, y] = q.pop() ?? [0, 0];
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]])
        if (open(x + dx, y + dy) && !seen.has(`${x + dx},${y + dy}`)) seen.add(`${x + dx},${y + dy}`), q.push([x + dx, y + dy]);
    }
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        if (open(x, y)) assert.ok(seen.has(`${x},${y}`), `${name} (${x},${y}) 은 열려 보이는데 닿을 수 없다`);
        const pf = cell(x, y).prefab ?? "";
        if (/^(chest|sign)/.test(pf) || def.prefabs?.[pf]?.components?.npc) assert.ok([[0, 1], [0, -1], [1, 0], [-1, 0]].some(([dx, dy]) => seen.has(`${x + dx},${y + dy}`)), `${name} ${pf} 옆에 설 자리가 없다`);
      }
  }
});

test("데이터: 상자·문 프리팹의 id 는 chests·doors 표에 있고, 열림 변수는 참거짓·주는 변수는 숫자다", () => {
  const withOf = (use: string) => (def.systems ?? []).find((x) => typeof x === "object" && "use" in x && x.use === use)?.with ?? {};
  const chests = withOf("chests").chests as Record<string, { opened: string; gives: string }>;
  const gates = withOf("doors").gates as Record<string, { opened: string; need: string }>;
  for (const [name, pf] of Object.entries(def.prefabs ?? {})) {
    if (pf.components?.chest?.id) assert.ok(chests[String(pf.components.chest.id)], `${name} 의 chest.id`);
    if (pf.components?.gate?.id) assert.ok(gates[String(pf.components.gate.id)], `${name} 의 gate.id`);
  }
  for (const e of [...Object.values(chests), ...Object.values(gates)]) assert.equal(typeof def.vars?.[e.opened], "boolean", e.opened);
  for (const c of Object.values(chests)) assert.equal(typeof def.vars?.[c.gives], "number", c.gives);
  for (const g of Object.values(gates)) assert.equal(typeof def.vars?.[g.need], "number", g.need);
});

/** 그 씬의 사람·물건 옆 빈 자리에서 그쪽을 보고 선 채로 시작한다 */
const besideOf = (scene: string, prefab: string, v: Partial<GameVars> = {}) => {
  const at = spawnOf(scene, prefab), sd = { ...def, ...def.scenes?.[scene] } as GameDef;
  const sides: [number, number, string][] = [[0, 1, "up"], [0, -1, "down"], [-1, 0, "right"], [1, 0, "left"]];
  const [dx, dy, look] = sides.find(([dx, dy]) => !solidAt(sd, at.x + dx * 16, at.y + dy * 16)) ?? sides[0];
  return scenario(startAt(scene, at.x + dx * 16, at.y + dy * 16, v)).wait(2).tap(look).wait(2);
};

test("대장간: 엽전 40냥으로 카타나를 사면 칼이 세지고(베기 2), 이미 가진 칼은 다시 팔지 않으며, 엽전이 모자라면 대검을 살 수 없다", () => {
  const sc = besideOf("village", "smith", { coins: 50 }).within(4, talkScene, "대화 씬", "attack").wait(4).tap("attack").wait(4);
  assert.deepEqual([vars(sc.state)[V.weapon], vars(sc.state)[V.katana], vars(sc.state)[V.coins]], [2, 1, 10]);
  // 다시 와서 카타나(첫 줄)를 고르면 엽전이 넉넉해도 팔지 않고, 대검(둘째 줄)은 엽전이 모자라 못 산다
  const again = (coins: number, pick: string[]) => {
    const s2 = besideOf("village", "smith", { coins, weapon: 2, katana: 1 }).within(4, talkScene, "대화 씬", "attack").wait(4);
    for (const a of pick) s2.tap(a).wait(2);
    return vars(s2.tap("attack").wait(4).state);
  };
  const owned = again(100, []), poor = again(10, ["down"]);
  assert.deepEqual([owned[V.coins], owned[V.weapon], poor[V.coins], poor[V.weapon], poor[V.bigSword]], [100, 2, 10, 2, 0]);
  // 카타나로 베면 베기 피해가 2 다
  const cut = scenario(startAt("field", 200, 280, { weapon: 2 })).wait(2).tap("attack").wait(1).state;
  assert.equal(entities(cut).find((e) => C.blade in e.components)?.components.blade.dmg, 2);
});

test("중간 보스: 거대 슬라임을 쓰러뜨리면 하트 그릇이 남고, 주우면 최대 하트가 하나 늘고, 다시 와도 나오지 않는다 (줍지 않고 떠나면 그릇만 남는다)", () => {
  const g = spawnOf("field", "gslime");
  const one = startAt("field", g.x - 30, g.y, { hp: 20, maxHp: 20 });
  const gs = one.def.prefabs?.gslime;
  assert.ok(gs?.components);
  one.def = { ...one.def, prefabs: { ...one.def.prefabs, gslime: { ...gs, components: { ...gs.components, foe: { ...gs.components.foe, hp: 1 } } } } };
  const sc = scenario(one).wait(2).tap("right");
  for (let i = 0; i < 60 && !vars(sc.state)[V.gslimeDown]; i++) sc.tap("attack").wait(3);
  assert.equal(vars(sc.state)[V.gslimeDown], true, "거대 슬라임을 쓰러뜨린다");
  for (let i = 0; i < 120 && vars(sc.state)[V.maxHp] === 20; i++) {
    const vessel = entities(sc.state).find((e) => e.prefab === "vessel"), me = player(sc.state);
    assert.ok(vessel && me, "하트 그릇이 남아 있다");
    const dx = vessel.pos.x - me.pos.x, dy = vessel.pos.y - me.pos.y;
    sc.hold(Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? "left" : "right") : dy < 0 ? "up" : "down", 2);
  }
  assert.deepEqual([vars(sc.state)[V.maxHp], vars(sc.state)[V.hp]], [21, 21]);
  assert.equal(vars(sc.state)[V.gslimeTaken], true);
  const back = scenario(startAt("field", g.x - 30, g.y, { gslimeDown: true, gslimeTaken: true })).wait(3).state;
  assert.equal(entities(back).filter((e) => C.gslime in e.components || e.prefab === "vessel").length, 0);
  // 그릇을 줍지 않고 떠났다가 돌아오면 그릇만 그 자리에 다시 있다
  const left = scenario(startAt("field", g.x - 30, g.y, { gslimeDown: true })).wait(3).state;
  assert.deepEqual([entities(left).filter((e) => C.gslime in e.components).length, entities(left).filter((e) => e.prefab === "vessel").length], [0, 1]);
});

test("음식: 작은 음식은 하트 하나, 큰 음식은 하트 둘을 채운다 (최대 하트까지)", () => {
  const eat = (food: string, hp: number) => {
    const at = { ...startAt("village", 300, 200, { hp, maxHp: 4 }) };
    const v = at.def.scenes?.village;
    assert.ok(v);
    at.def = { ...at.def, scenes: { ...at.def.scenes, village: { ...v, initial: [...(v.initial ?? []), { prefab: food, pos: { x: 300, y: 200 } }] } } };
    return vars(scenario(at).wait(3).state)[V.hp];
  };
  assert.deepEqual([eat("food_onigiri", 1), eat("food_meat", 1), eat("food_meat", 3)], [2, 3, 4]);
});

test("지역: 마을에서 출구를 따라가면 들판·호수·사막·대숲·폐마을·사당·고개에 모두 닿는다", () => {
  const seen = new Set(["village"]), q = ["village"];
  while (q.length) {
    const name = q.pop() ?? "";
    for (const s of tileSpawns({ ...def, ...def.scenes?.[name] } as GameDef) ?? []) {
      const to = String(def.prefabs?.[s.prefab]?.components?.exit?.to ?? "");
      if (to && !seen.has(to)) seen.add(to), q.push(to);
    }
  }
  assert.deepEqual([...seen].sort(), ["arena", "desert", "field", "forest", "lake", "ruins", "shrine", "village"]);
});

test("중간 보스: 거대 너구리는 알아채면 머리 위에 ! 를 띄우고, 쓰러지면 금잔(엽전 30)을 남긴다", () => {
  const g = spawnOf("field", "gracoon");
  const one = startAt("field", g.x - 30, g.y, { hp: 20, maxHp: 20, coins: 0 });
  const gr = one.def.prefabs?.gracoon;
  assert.ok(gr?.components);
  one.def = { ...one.def, prefabs: { ...one.def.prefabs, gracoon: { ...gr, components: { ...gr.components, foe: { ...gr.components.foe, hp: 1 } } } } };
  const sc = scenario(one).wait(3);
  assert.equal(entities(sc.state).filter((e) => e.prefab === "alert").length, 1, "알아챔 말풍선");
  sc.tap("right");
  for (let i = 0; i < 60 && !vars(sc.state)[V.gracoonDown]; i++) sc.tap("attack").wait(3);
  assert.equal(vars(sc.state)[V.gracoonDown], true, "거대 너구리를 쓰러뜨린다");
  for (let i = 0; i < 120 && !vars(sc.state)[V.gracoonTaken]; i++) {
    const cup = entities(sc.state).find((e) => e.prefab === "cup"), me = player(sc.state);
    assert.ok(cup && me, "금잔이 남아 있다");
    const dx = cup.pos.x - me.pos.x, dy = cup.pos.y - me.pos.y;
    sc.hold(Math.abs(dx) > Math.abs(dy) ? (dx < 0 ? "left" : "right") : dy < 0 ? "up" : "down", 2);
  }
  assert.ok(vars(sc.state)[V.coins] >= 30, `엽전 ${vars(sc.state)[V.coins]}`);
});

test("말풍선: 사람 곁에 가면 머리 위에 … 이 뜨고, 멀어지면 사라지며, 하트 그릇을 주우면 하트가 뜬다", () => {
  const e = spawnOf("village", "elder");
  const bubbles = (s: State) => entities(s).filter((x) => x.prefab === "bubble").length;
  const sc = scenario(startAt("village", e.x, e.y - 20)).wait(3);
  assert.equal(bubbles(sc.state), 1);
  sc.hold("right", 40);
  assert.equal(bubbles(sc.state), 0);
  const at = startAt("village", 300, 200, { hp: 4, maxHp: 4 });
  const v = at.def.scenes?.village;
  assert.ok(v);
  at.def = { ...at.def, scenes: { ...at.def.scenes, village: { ...v, initial: [...(v.initial ?? []), { prefab: "vessel", pos: { x: 300, y: 200 } }] } } };
  const grown = scenario(at).wait(3).state;
  assert.deepEqual([vars(grown)[V.maxHp], entities(grown).filter((x) => x.prefab === "cheer").length], [5, 1]);
});

test("목표: 씬에 들어오면 지금 할 일을 머리 위에 띄우고, 할 일을 이루면 다음 할 일로 바뀐다 (앞 목표를 건너뛰어도 다음으로)", () => {
  const banners = (s: State) => entities(s).filter((x) => x.components.banner !== undefined).map((x) => String(x.components.label?.text));
  assert.deepEqual(banners(scenario(startAt("village", 300, 200)).wait(2).state), ["{@goalElder}"]);
  const c = spawnOf("forest", "chest_forest");
  const sc = scenario(startAt("forest", c.x + 14, c.y, { hp: 99, maxHp: 99 })).wait(2).tap("left").wait(2);
  sc.within(30, (s) => vars(s)[V.forestKey] === true, "열쇠 상자를 연다", "attack").wait(2);
  assert.deepEqual(banners(sc.state), ["{@goalGate}"], "촌장을 건너뛰고 열쇠를 찾았으면 문 열기로 (앞 팻말은 지운다)");
});

test("예고: 쥐는 덤벼들기 전에 멈춰서 붉게 깜빡이고, 그다음 빠르게 뛰어든 뒤 숨을 고른다", () => {
  const m = spawnOf("field", "mouse");
  const sc = scenario(startAt("field", m.x - 30, m.y, { hp: 99, maxHp: 99 }));
  const mouse = (s: State) => entities(s).filter(looks("mouse")).sort((a, b) => Math.abs(a.pos.x - m.x) - Math.abs(b.pos.x - m.x))[0];
  sc.within(20, (s) => Number(mouse(s).components.foe.lt) > 0, "가까우면 덤벼들 채비를 한다");
  const wind = mouse(sc.state);
  assert.deepEqual([wind.vel.x, wind.vel.y], [0, 0], "노리는 동안은 멈춘다");
  const mixes: number[] = [];
  for (let i = 0; i < 10; i++) mixes.push(Number(mouse(sc.wait(1).state).components.look?.mix));
  assert.ok(mixes.some((x) => x > 0) && mixes.some((x) => x === 0), `붉게 깜빡인다 ${mixes}`);
  sc.within(40, (s) => Math.abs(mouse(s).vel.x) + Math.abs(mouse(s).vel.y) > 150, "그다음 빠르게 뛰어든다");
  sc.within(30, (s) => mouse(s).vel.x === 0 && mouse(s).vel.y === 0, "뛰어든 뒤 숨을 고른다");
});

test("타격감: 베인 적은 하얗게 번쩍이고, 맞은 닌자는 붉게 번쩍인다", () => {
  const sl = spawnOf("field", "slime");
  const sc = scenario(startAt("field", sl.x - 16, sl.y, { hp: 99, maxHp: 99 })).wait(1).tap("right");
  sc.within(12, (s) => entities(s).some((e) => isSlime(e) && Number(e.components.flash?.ticks) > 0), "베인 슬라임이 번쩍인다", "attack");
  const hurt = scenario(startAt("field", sl.x, sl.y, { hp: 9 })).within(30, (s) => vars(s)[V.hp] < 9, "닿으면 맞는다");
  const me = player(hurt.state);
  assert.ok(Number(me?.components.flash?.ticks) > 0 && me?.components.flash?.color === "#ff4a4a", JSON.stringify(me?.components.flash));
});
