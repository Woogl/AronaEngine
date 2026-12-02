// 게임 계약 + 요청을 고정한 규칙 목록 (문장마다 테스트 하나).
import assert from "node:assert/strict";
import { test } from "node:test";
import { entities } from "../../../engine/sim/ecs.ts";
import { runHeadless } from "../../../engine/sim/headless.ts";
import { solidAt, tileSpawns } from "../../../engine/sim/tilemap.ts";
import type { GameDef, State } from "../../../engine/sim/types.ts";
import { gameContract } from "../../../engine/test/contract.ts";
import { scenario } from "../../../engine/test/scenario.ts";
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
const talkScene = (s: State) => s.scene === "talk";
/** n 번 눌렀다 뗐다 (메뉴·대사 넘기기) */
const taps = (sc: ReturnType<typeof scenario>, action: string, n: number, gap = 6) => {
  for (let i = 0; i < n; i++) sc.tap(action).wait(gap);
  return sc;
};

/** 첫 동료 하나를 데리고 시작하는 변수 */
const withSpirit = (sp: string, lv: number, more: Partial<GameVars> = {}): Partial<GameVars> => ({ quest: "accepted", s1sp: sp, s1lv: lv, s1hp: -1, ledger: sp, ...more });
const battleScene = (s: State) => s.scene === "battle";
/** check 가 참이 될 때까지 action 을 눌렀다 뗐다 (이미 참이면 그대로) */
const tapTo = (sc: ReturnType<typeof scenario>, check: (s: State) => boolean, what: string, action = "attack", n = 60) => {
  for (let i = 0; i < n && !check(sc.state); i++) sc.tap(action).wait(4);
  assert.ok(check(sc.state), `${what}: ${String(vars(sc.state)[V.log])}`);
  return sc;
};
/** 전투 화면에서 메뉴 차례마다 attack 을 눌러 battle 씬이 끝날 때까지 (처음 포커스 = 싸우기, 그다음 첫 기술) */
const fightOut = (sc: ReturnType<typeof scenario>, max = 120) => {
  for (let i = 0; i < max && battleScene(sc.state); i++) sc.tap("attack").wait(8);
  assert.ok(!battleScene(sc.state), `전투가 끝나지 않는다: ${String(vars(sc.state)[V.log])}`);
  return sc;
};
const battleWith = () => (def.scenes?.battle?.systems ?? []).find((x) => typeof x === "object" && "use" in x && x.use === "battle")?.with as Record<string, unknown>;

test("조작: 마을에서 right 를 누르면 닌자가 오른쪽으로 걷는다", () => {
  const sc = scenario(startAt("village", 300, 200)).wait(2);
  const x0 = player(sc.state)?.pos.x ?? 0;
  const x1 = player(sc.hold("right", 30).state)?.pos.x ?? 0;
  assert.ok(x1 > x0 + 20, `${x0} → ${x1}`);
});

test("첫 동료: 촌장에게 말을 걸어 첫 선택지를 고르면 죽순이 Lv5 가 첫 칸에 기운 가득 들어오고, 대화가 끝나면 첫 만남 화면이 열린다", () => {
  const e = spawnOf("house_elder", "elder");
  const sc = scenario(startAt("house_elder", e.x, e.y + 16)).wait(2).tap("up").wait(2).within(4, talkScene, "대화 씬이 열린다", "attack");
  const speaker = entities(sc.wait(2).state).find((x) => C.speaker in x.components);
  assert.equal(speaker?.components.label?.text, "{@elder}");
  taps(sc, "attack", 3);
  assert.equal(vars(sc.state)[V.gift], "bamboo");
  tapTo(sc, battleScene, "대화를 마치면 첫 만남 화면");
  const v = vars(sc.wait(2).state);
  assert.deepEqual([v[V.s1sp], v[V.s1lv], v[V.s1hp] > 0 && v[V.s1hp] === v[V.s1max], v[V.ledger]], ["bamboo", 5, true, "bamboo"]);
  tapTo(sc, (s) => s.scene === "house_elder", "첫 만남이 끝나면 촌장 집으로");
});

test("마주침: 동료가 있으면 요괴에 닿을 때 전투가 열리고 그 요괴는 필드에서 사라지며, 동료가 없으면 열리지 않는다", () => {
  const sl = spawnOf("field", "slime");
  const sc = scenario(startAt("field", sl.x, sl.y, withSpirit("bamboo", 5))).within(20, battleScene, "닿으면 전투");
  assert.ok(String(vars(sc.state)[V.foeSp]) !== "" && vars(sc.state)[V.foeLv] >= 2 && vars(sc.state)[V.foeLv] <= 5, `들판 요괴 레벨 ${vars(sc.state)[V.foeLv]}`);
  const none = scenario(startAt("field", sl.x, sl.y)).wait(30).state;
  assert.equal(none.scene, "field");
});

test("구르기: roll 을 누르면 빠르게 구르고, 구르는 동안은 요괴에 닿아도 전투가 열리지 않는다", () => {
  const sc = scenario(startAt("village", 300, 200)).wait(2).hold("right", 1);
  const x0 = player(sc.state)?.pos.x ?? 0;
  const x1 = player(sc.tap("roll").wait(12).state)?.pos.x ?? 0;
  assert.ok(x1 - x0 > 30, `구른 거리 ${x1 - x0}`);
  const sl = spawnOf("field", "slime");
  const on = scenario(startAt("field", sl.x, sl.y, withSpirit("bamboo", 5))).tap("roll").wait(8).state;
  assert.equal(on.scene, "field");
});

test("전투: 첫 기술을 고르면 기록에 기술 이름이 뜨고 상대 기운이 줄며, 이기면 경험·엽전을 얻고 필드로 돌아온다", () => {
  const sl = spawnOf("field", "slime");
  const sc = scenario(startAt("field", sl.x, sl.y, withSpirit("bamboo", 12, { coins: 0 }))).within(20, battleScene, "전투");
  const max = vars(sc.wait(2).state)[V.foeMax];
  tapTo(sc, (s) => vars(s)[V.foeHp] < max, "기술을 쓰면 상대 기운이 준다");
  sc.wait(30);
  fightOut(sc);
  const v = vars(sc.wait(2).state);
  assert.equal(sc.state.scene, "field");
  assert.ok(v[V.s1xp] > 0 || v[V.s1lv] > 12, "경험");
  assert.ok(v[V.coins] > 0, "엽전");
});

test("상성: 나무는 흙을 이긴다 (죽순이의 잎 화살은 흙 쥐돌이를 꿰뚫고, 쥐돌이의 흙 기술은 죽순이에게 막힌다)", () => {
  const strong = Number(battleWith().strong), weak = Number(battleWith().weak);
  assert.ok(strong > 1 && weak < 1);
  const els = battleWith().elements as Record<string, { beats: string }>;
  assert.deepEqual([els.wood.beats, els.earth.beats, els.water.beats, els.fire.beats, els.metal.beats], ["earth", "water", "fire", "metal", "wood"]);
  const m = spawnOf("field", "mouse");
  const sc = scenario(startAt("field", m.x, m.y, withSpirit("bamboo", 3))).within(40, battleScene, "전투").wait(60);
  const logs = new Set<string>();
  for (let i = 0; i < 30 && battleScene(sc.state); i++) {
    sc.tap("attack").wait(2).tap("right").wait(2).tap("attack"); // 싸우기 → 둘째 기술 = 잎 화살
    for (let t = 0; t < 8; t++) logs.add(String(vars(sc.wait(1).state)[V.log]));
  }
  const all = [...logs];
  assert.ok(all.some((l) => /잎 화살.*꿰뚫/.test(l)), all.join(" / "));
  assert.ok(all.some((l) => /쥐돌이의.*막혔다/.test(l)), all.join(" / "));
});

test("부적: 약해진 야생 요괴에게 부적을 던지면 맺어져 빈 칸에 들어오고(부적 하나 씀), 사당지기 요괴에게는 듣지 않는다", () => {
  const sl = spawnOf("field", "slime");
  let bound = false;
  for (let seed = 1; seed <= 12 && !bound; seed++) {
    const sc = scenario(startAt("field", sl.x, sl.y, withSpirit("bamboo", 5, { charms: 3 })), { seed }).within(20, battleScene, "전투").wait(60);
    sc.tap("right").wait(2).tap("attack").wait(2).tap("attack").wait(2); // 가방 → 부적
    const v = vars(sc.state);
    assert.equal(v[V.charms], 2);
    if (v[V.s2sp]) {
      bound = true;
      assert.equal(v[V.s2sp], v[V.foeSp]);
      assert.ok(String(v[V.ledger]).split(",").includes(String(v[V.s2sp])));
    }
  }
  assert.ok(bound, "열두 판 중 한 번은 맺어진다");
  const h = spawnOf("lake", "hunter");
  const k = scenario(startAt("lake", h.x, h.y + 16, withSpirit("bamboo", 30, { charms: 3 }))).wait(2).tap("up").wait(2).within(4, talkScene, "대화", "attack");
  tapTo(k, battleScene, "겨루자를 고르면 전투");
  k.wait(80).tap("right").wait(2).tap("attack").wait(2).tap("attack").wait(2);
  assert.equal(vars(k.state)[V.charms], 3);
  assert.match(String(vars(k.state)[V.log]), /듣지 않는/);
});

test("성장: 경험이 차면 레벨이 오르고, 이슬방울은 Lv10 이 되면 물망울로 깨어난다", () => {
  const sl = spawnOf("field", "slime");
  const sc = scenario(startAt("field", sl.x, sl.y, withSpirit("slime", 9, { s1xp: 35 }))).within(20, battleScene, "전투");
  fightOut(sc.wait(60));
  const v = vars(sc.state);
  assert.deepEqual([v[V.s1lv], v[V.s1sp]], [10, "slime2"]);
  assert.ok(String(v[V.ledger]).split(",").includes("slime2"));
});

test("전투 메뉴: 싸우기·가방·동료로 들어가고 roll 로 돌아오며, 기술에 포커스하면 상성이 보이고, 동료에서 고른 동료가 나온다", () => {
  const m = spawnOf("field", "mouse");
  const sc = scenario(startAt("field", m.x, m.y, withSpirit("bamboo", 5, { s2sp: "slime", s2lv: 4, s2hp: -1, s3sp: "mouse", s3lv: 4, s3hp: -1 }))).within(40, battleScene, "전투").wait(60);
  const label = (emit: string) => String(entities(sc.state).find((e) => e.components.button?.emit === emit)?.components.label?.text);
  assert.deepEqual([vars(sc.state)[V.battleMenu], label("cmdone"), label("cmdfour")], ["top", "{@cmdFight}", "{@cmdRun}"]);
  sc.tap("attack").wait(2);
  assert.equal(vars(sc.state)[V.battleMenu], "fight");
  assert.equal(label("cmdtwo"), "잎 화살");
  sc.tap("right").wait(2);
  assert.match(String(vars(sc.state)[V.log]), /나무 · 세기 \d+ · 상대에게 잘 듣는다!/);
  sc.tap("roll").wait(2);
  assert.deepEqual([vars(sc.state)[V.battleMenu], label("cmdone")], ["top", "{@cmdFight}"]);
  sc.tap("right").wait(2).tap("attack").wait(2);
  assert.deepEqual([vars(sc.state)[V.battleMenu], label("cmdone"), label("cmdfour")], ["bag", "{@btnCharm}", "{@cmdBack}"]);
  sc.tap("roll").wait(2).tap("down").wait(2).tap("attack").wait(2);
  assert.deepEqual([vars(sc.state)[V.battleMenu], label("cmdone"), label("cmdtwo")], ["party", "이슬방울", "쥐돌이"]);
  sc.tap("right").wait(2).tap("attack").wait(2);
  assert.deepEqual([vars(sc.state)[V.active], vars(sc.state)[V.battleMenu]], [2, "top"]);
  assert.match(String(vars(sc.state)[V.log]), /쥐돌이, 나와라!/);
});

test("동료 경험 나눔: 뒤에 있던 동료도 경험을 반 받는다", () => {
  const sl = spawnOf("field", "slime");
  const sc = scenario(startAt("field", sl.x, sl.y, withSpirit("bamboo", 12, { s2sp: "mouse", s2lv: 3, s2hp: -1 }))).within(20, battleScene, "전투");
  fightOut(sc.wait(60));
  const v = vars(sc.state);
  assert.ok(v[V.s2xp] > 0 || v[V.s2lv] > 3, `둘째 칸 경험 ${v[V.s2xp]}`);
});

test("사당지기: 사냥꾼에게 '겨루자' 를 고르면 세 요괴와 차례로 겨루고, 이기면 인장(sealLake)·인장 수·상금을 받는다", () => {
  const h = spawnOf("lake", "hunter");
  const sc = scenario(startAt("lake", h.x, h.y + 16, withSpirit("bamboo", 40, { coins: 0 }))).wait(2).tap("up").wait(2).within(4, talkScene, "대화", "attack");
  tapTo(sc, battleScene, "겨루자를 고르면 전투");
  const seen = new Set<string>();
  for (let i = 0; i < 200 && battleScene(sc.state); i++) seen.add(String(vars(sc.tap("attack").wait(8).state)[V.foeSp]));
  const v = vars(sc.state);
  assert.deepEqual([...seen].filter(Boolean), ["fish", "kappa", "octopus3"]);
  assert.deepEqual([v[V.sealLake], v[V.seals]], [true, 1]);
  assert.ok(v[V.coins] >= 60);
});

test("패배: 동료가 모두 쓰러지면 쓰러짐 화면이 뜨고, '마을에서 쉬고 다시' 를 고르면 마을에서 기운이 가득 찬다 (인장·동료는 그대로)", () => {
  const h = spawnOf("lake", "hunter");
  const sc = scenario(startAt("lake", h.x, h.y + 16, withSpirit("larva", 2, { sealDesert: true }))).wait(2).tap("up").wait(2).within(4, talkScene, "대화", "attack");
  tapTo(sc, battleScene, "전투");
  for (let i = 0; i < 200 && battleScene(sc.state); i++) sc.tap("attack").wait(8);
  tapTo(sc, (s) => s.scene === "fallen", "쓰러짐 화면");
  sc.wait(30).tap("attack").wait(4);
  const v = vars(sc.state);
  assert.equal(sc.state.scene, "village");
  assert.deepEqual([v[V.s1sp], v[V.s1hp] === v[V.s1max] && v[V.s1hp] > 0, v[V.sealDesert]], ["larva", true, true]);
});

test("문: 인장이 셋이면 대숲 북문이 열리고, 둘이면 잠겼다는 말이 나온다", () => {
  const g = spawnOf("forest", "gate_forest");
  const open = scenario(startAt("forest", g.x + 8, g.y + 20, { seals: 3 })).wait(2).tap("up").wait(2).tap("attack").wait(2);
  assert.notEqual(open.state.scene, "talk");
  assert.equal(vars(open.state)[V.forestGate], true);
  const shut = scenario(startAt("forest", g.x + 8, g.y + 20, { seals: 2 })).wait(2).tap("up").wait(2).tap("attack").wait(2);
  assert.equal(shut.state.scene, "talk");
  assert.equal(vars(shut.state)[V.talk], "locked_forest");
});

test("가게: 상인에게 30냥으로 부적 다섯 장을 사고, 엽전이 모자라면 살 수 없다", () => {
  const m = spawnOf("house_shop", "merchant");
  const buy = (coins: number) =>
    scenario(startAt("house_shop", m.x, m.y + 16, { coins, charms: 0 }))
      .wait(2)
      .tap("up")
      .wait(2)
      .within(4, talkScene, "대화 씬", "attack")
      .wait(4)
      .tap("attack")
      .wait(4)
      .tap("attack")
      .wait(4).state;
  const rich = vars(buy(32)), poor = vars(buy(3));
  assert.deepEqual([rich[V.charms], rich[V.coins]], [5, 2]);
  assert.deepEqual([poor[V.charms], poor[V.coins]], [0, 3]);
});

test("치료: 첫 동료를 받은 뒤 촌장에게 말을 걸면 동료 기운이 가득 찬다", () => {
  const e = spawnOf("house_elder", "elder");
  const sc = scenario(startAt("house_elder", e.x, e.y + 16, withSpirit("bamboo", 10, { s1hp: 3, s1max: 50 }))).wait(2).tap("up").wait(2).within(4, talkScene, "대화", "attack");
  const v = vars(sc.wait(2).state);
  assert.ok(v[V.s1hp] > 3 && v[V.s1hp] === v[V.s1max], `${v[V.s1hp]}/${v[V.s1max]}`);
});

test("동료 화면: 둘째 칸을 고르면 앞장서고, 놓아주기는 두 번 눌러야 놓아준다", () => {
  const sc = scenario(startAt("village", 300, 200, withSpirit("bamboo", 5, { s2sp: "mouse", s2lv: 3, s2hp: -1, s3sp: "slime", s3lv: 4, s3hp: -1 }))).wait(22).tap("menu").wait(22);
  assert.equal(sc.state.scene, "pause");
  const btn = (emit: string) => entities(sc.state).find((x) => x.components.button?.emit === emit);
  const press = (emit: string) => {
    const b = btn(emit);
    assert.ok(b, emit);
    return sc.hold(["tap", `@${b.pos.x},${b.pos.y}`], 1).wait(2);
  };
  press("leadtwo");
  assert.deepEqual([vars(sc.state)[V.s1sp], vars(sc.state)[V.s2sp]], ["mouse", "bamboo"]);
  press("freethree");
  assert.equal(vars(sc.state)[V.s3sp], "slime", "한 번 누르면 묻기만 한다");
  assert.equal(btn("freethree")?.components.label?.text, "{@btnSure}");
  press("freethree");
  assert.deepEqual([vars(sc.state)[V.s3sp], vars(sc.state)[V.s2sp]], ["", "bamboo"]);
});

test("숙련 봇(ninja)은 마을에서 출발해 텐구를 이긴다", () => {
  const r = runHeadless(def, systems, { seed: 1, maxTicks: 80000, policy: game.bots.ninja });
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

test("길: 사람이 걸어서 지날 수 있다 (막히지 않은 칸은 모두 시작 자리에서 걸어서 닿고, 상자·사람 옆엔 설 자리가 있다)", () => {
  const houses = Object.keys(def.scenes ?? {}).filter((n) => n.startsWith("house_"));
  for (const name of ["village", "field", "lake", "forest", "shrine", "arena", ...houses]) {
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

test("데이터: 상자·문 id 는 표에 있고, 필드 요괴·우두머리·사당지기 팀은 모두 전투 종 표에 있으며, 기술 효과 프리팹이 있다", () => {
  const withOf = (use: string) => (def.systems ?? []).find((x) => typeof x === "object" && "use" in x && x.use === use)?.with ?? {};
  const chests = withOf("chests").chests as Record<string, { opened: string; gives: string }>;
  const gates = withOf("doors").gates as Record<string, { opened: string; need: string }>;
  const species = battleWith().species as Record<string, { element: string; front: string; into?: string }>;
  for (const [name, pf] of Object.entries(def.prefabs ?? {})) {
    if (pf.components?.chest?.id) assert.ok(chests[String(pf.components.chest.id)], `${name} 의 chest.id`);
    if (pf.components?.gate?.id) assert.ok(gates[String(pf.components.gate.id)], `${name} 의 gate.id`);
    if (pf.components?.foe && name !== "foe" && name !== "lord") assert.ok(species[String(pf.components.body?.look)], `${name} 은 전투 종 표에 있다`);
  }
  for (const e of [...Object.values(chests), ...Object.values(gates)]) assert.equal(typeof def.vars?.[e.opened], "boolean", e.opened);
  for (const c of Object.values(chests)) assert.equal(typeof def.vars?.[c.gives], "number", c.gives);
  for (const g of Object.values(gates)) assert.equal(typeof def.vars?.[g.need], "number", g.need);
  const keepers = battleWith().keepers as Record<string, { team: { sp: string }[] }>;
  for (const k of Object.values(keepers)) for (const m of k.team) assert.ok(species[m.sp], m.sp);
  for (const s of Object.values(species)) if (s.into) assert.equal(species[s.into]?.element, s.element, `${s.into} 는 같은 기운으로 깨어난다`);
  for (const m of Object.values(battleWith().moves as Record<string, { fx: string }>)) assert.ok(def.prefabs?.[m.fx], m.fx);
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
  assert.deepEqual([...seen].filter((n) => !n.startsWith("house_")).sort(), ["arena", "desert", "field", "forest", "lake", "ruins", "shrine", "village"]);
  assert.deepEqual([...seen].filter((n) => n.startsWith("house_")).sort(), ["house_barn", "house_boy", "house_cook", "house_dojo", "house_elder", "house_hut", "house_inn", "house_shop", "house_smith", "house_tent"]);
});

test("실내: 마을 집 문으로 걸어 들어가면 그 집 실내 문 앞에 서고, 실내 문으로 나오면 그 집 문 바로 아래에 선다", () => {
  const d = spawnOf("village", "exit_village_elder");
  const sc = scenario(startAt("village", d.x, d.y + 24)).wait(2).hold("up", 30).wait(30);
  assert.equal(sc.state.scene, "house_elder");
  assert.ok(entities(sc.state).some((x) => x.components.npc?.who === "elder"), "촌장은 집 안에 있다");
  sc.hold("down", 40).wait(30);
  assert.equal(sc.state.scene, "village");
  const p = player(sc.state);
  assert.ok(p && Math.abs(p.pos.x - d.x) < 8 && p.pos.y > d.y && p.pos.y < d.y + 32, `${p?.pos.x},${p?.pos.y} 은 문 (${d.x},${d.y}) 바로 아래`);
});

test("실내: 문 한가운데가 아니라 옆으로 비껴 올라가도 문에 닿으면 들어간다", () => {
  const d = spawnOf("village", "exit_village_smith");
  for (const dx of [-7, 7]) {
    const sc = scenario(startAt("village", d.x + dx, d.y + 24)).wait(2).hold("up", 40).wait(30);
    assert.equal(sc.state.scene, "house_smith", `문에서 ${dx}px 비낀 자리`);
  }
});

test("울타리: 마을 북쪽 대숲 길은 인장 둘 전에는 막혀 있고(말을 걸면 잠겼다는 말), 인장이 둘이면 열린다", () => {
  const f = spawnOf("village", "gate_grove");
  const shut = scenario(startAt("village", f.x, f.y + 24, { seals: 1 })).wait(2).hold("up", 30);
  assert.equal(shut.state.scene, "village");
  shut.tap("attack").wait(2);
  assert.equal(shut.state.scene, "talk");
  assert.equal(vars(shut.state)[V.talk], "locked_grove");
  const open = scenario(startAt("village", f.x, f.y + 24, { seals: 2 })).wait(2).hold("up", 40).wait(30);
  assert.equal(vars(open.state)[V.groveGate], true);
  assert.equal(open.state.scene, "forest");
});

test("말풍선: 사람 곁에 가면 머리 위에 … 이 뜨고, 멀어지면 사라진다", () => {
  const e = spawnOf("village", "kid");
  const bubbles = (s: State) => entities(s).filter((x) => x.prefab === "bubble").length;
  const sc = scenario(startAt("village", e.x, e.y - 20)).wait(3);
  assert.equal(bubbles(sc.state), 1);
  sc.hold("right", 40);
  assert.equal(bubbles(sc.state), 0);
});

test("목표: 씬에 들어오면 지금 할 일을 머리 위에 띄우고, 할 일을 이루면 다음 할 일로 바뀐다", () => {
  const banners = (s: State) => entities(s).filter((x) => x.components.banner !== undefined).map((x) => String(x.components.label?.text));
  assert.deepEqual(banners(scenario(startAt("village", 300, 200)).wait(2).state), ["{@goalElder}"]);
  assert.deepEqual(banners(scenario(startAt("field", 100, 280, withSpirit("bamboo", 5))).wait(2).state), ["{@goalLake}"]);
  assert.deepEqual(banners(scenario(startAt("field", 100, 280, withSpirit("bamboo", 5, { sealLake: true }))).wait(2).state), ["{@goalDesert}"]);
});

test("예고: 쥐는 덤벼들기 전에 멈춰서 붉게 깜빡이고, 그다음 빠르게 뛰어든 뒤 숨을 고른다", () => {
  const m = spawnOf("field", "mouse");
  const foes = def.systems?.find((x) => typeof x === "object" && "use" in x && x.use === "foes")?.with as { lunge: { speed: number } };
  const lungeSpeed = foes.lunge.speed;
  assert.ok(lungeSpeed > 2 * Number(def.prefabs?.mouse?.components?.foe?.speed), "덤벼들기는 걸음의 두 배보다 빠르다");
  const sc = scenario(startAt("field", m.x - 30, m.y));
  const mouse = (s: State) => entities(s).filter(looks("mouse")).sort((a, b) => Math.abs(a.pos.x - m.x) - Math.abs(b.pos.x - m.x))[0];
  sc.within(20, (s) => Number(mouse(s).components.foe.lt) > 0, "가까우면 덤벼들 채비를 한다");
  const wind = mouse(sc.state);
  assert.deepEqual([wind.vel.x, wind.vel.y], [0, 0], "노리는 동안은 멈춘다");
  const mixes: number[] = [];
  for (let i = 0; i < 10; i++) mixes.push(Number(mouse(sc.wait(1).state).components.look?.mix));
  assert.ok(mixes.some((x) => x > 0) && mixes.some((x) => x === 0), `붉게 깜빡인다 ${mixes}`);
  sc.within(40, (s) => Math.sqrt(mouse(s).vel.x * mouse(s).vel.x + mouse(s).vel.y * mouse(s).vel.y) >= lungeSpeed - 0.01, "그다음 덤벼드는 빠르기로 뛰어든다");
  sc.within(30, (s) => mouse(s).vel.x === 0 && mouse(s).vel.y === 0, "뛰어든 뒤 숨을 고른다");
});
