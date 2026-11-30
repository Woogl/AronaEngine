// UI: 버튼 포커스 이동·고르기(focus), 포커스 테두리와 글자(label) 그리기, 검증.
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildFrame } from "./draw.ts";
import { entities } from "./ecs.ts";
import { uiProblems } from "./ui.ts";
import { builtinSystems } from "./systems.ts";
import { validateDef } from "./validate.ts";
import { createState, hashState, step } from "./world.ts";
import type { GameDef, State } from "./types.ts";

// 버튼 배치:  a(50,50)  b(150,50)
//             c(50,120)
const base = (): GameDef => ({
  id: "t",
  title: "t",
  description: "t",
  tickRate: 10,
  world: { width: 200, height: 200, background: "#000" },
  pointer: true,
  actions: { left: { keys: [] }, right: { keys: [] }, up: { keys: [] }, down: { keys: [] }, ok: { keys: [] }, tap: { keys: [], mouse: ["left"] } },
  vars: { lang: "ko", coins: 3 },
  locale: { langs: ["ko", "en"], var: "lang", strings: { start: ["시작", "Start"] } },
  prefabs: {
    btn: { collider: { w: 60, h: 20 }, color: "#333", components: { button: {}, label: { text: "{@start} {coins}" } } },
    plain: { collider: { w: 60, h: 20 }, color: "#333", components: { button: { outline: "#f00" } } },
  },
  initial: [
    { prefab: "btn", pos: { x: 50, y: 50 } },
    { prefab: "plain", pos: { x: 150, y: 50 } },
    { prefab: "plain", pos: { x: 50, y: 120 } },
  ],
  systems: [{ use: "focus", with: { confirm: "ok", event: "select", tap: "tap", moveEvent: "move" } }],
});
const focused = (s: State) => entities(s).filter((e) => e.components.button.focused === true).map((e) => e.id);
const events = (s: State, type: string) => s.events.filter((e) => e.type === type).map((e) => e.a);
const run = (d: GameDef, inputs: string[][]) => {
  let s = createState(d, 1);
  const seen: State[] = [];
  for (const i of inputs) seen.push((s = step(d, builtinSystems, s, i)));
  return seen;
};

test("focus: 정의가 유효하고, 처음에는 번호가 가장 작은 버튼에 포커스가 하나만 있다", () => {
  const d = base();
  assert.deepEqual(validateDef(d, builtinSystems), []);
  const [s] = run(d, [[]]);
  const [a] = entities(s).map((e) => e.id);
  assert.deepEqual(focused(s), [a]);
  assert.deepEqual(events(s, "select"), []);
  assert.deepEqual(events(s, "move"), []);
});

test("focus: 방향 액션을 새로 누를 때마다 그쪽으로 가장 가까운 버튼으로 옮기고, 그쪽에 버튼이 없으면 그대로", () => {
  const d = base();
  const seen = run(d, [[], ["right"], ["right"], [], ["right"], ["left"], ["down"], ["down"], ["up"]]);
  const [a, b, c] = entities(seen[0]).map((e) => e.id);
  assert.deepEqual(seen.map((s) => focused(s)[0]), [a, b, b, b, b, a, c, c, a]);
  assert.ok(seen.every((s) => focused(s).length === 1), "포커스는 늘 하나");
  assert.deepEqual(events(seen[1], "move"), [b]);
  assert.deepEqual(events(seen[2], "move"), [], "누르고 있는 동안은 다시 옮기지 않는다");
  assert.deepEqual(events(seen[4], "move"), [], "오른쪽에 더 없다");
});

test("focus: confirm 을 새로 누르면 포커스된 버튼으로 event, 같은 틱에 옮겼으면 옮긴 버튼으로", () => {
  const d = base();
  const seen = run(d, [[], ["ok"], ["ok"], [], ["right", "ok"]]);
  const [a, b] = entities(seen[0]).map((e) => e.id);
  assert.deepEqual(events(seen[1], "select"), [a]);
  assert.deepEqual(events(seen[2], "select"), [], "누르고 있는 동안은 한 번만");
  assert.deepEqual(events(seen[4], "select"), [b]);
});

test("focus: tap 을 누른 자리가 버튼 안이면 그 버튼으로 옮기고 바로 고른다, 버튼 밖이면 아무 일도 없다, 올라서기만 하면 포커스만 옮긴다", () => {
  const d = base();
  const seen = run(d, [[], ["tap", "@100,100"], [], ["tap", "@60,125"], ["@150,50"]]);
  const [a, , c] = entities(seen[0]).map((e) => e.id);
  assert.deepEqual(focused(seen[1]), [a]);
  assert.deepEqual(events(seen[1], "select"), []);
  assert.deepEqual(focused(seen[3]), [c]);
  assert.deepEqual(events(seen[3], "select"), [c]);
  assert.deepEqual(events(seen[3], "move"), [c]);
  assert.deepEqual(focused(seen[4]), [entities(seen[0])[1].id], "누르지 않고 올라서기만 하면 포커스만 옮긴다 (hover)");
  assert.deepEqual(events(seen[4], "select"), [], "고르지는 않는다");
});

test("focus: 프리팹에 focused: true 를 준 버튼부터 시작하고, 포커스는 State 에 있어 같은 입력이면 같은 해시", () => {
  const d = base();
  d.prefabs.first = { collider: { w: 60, h: 20 }, color: "#333", components: { button: { focused: true } } };
  d.initial[2].prefab = "first";
  const inputs = [[], ["up"], ["right"], ["ok"]];
  const one = run(d, inputs), two = run(d, inputs);
  const [a, b, c] = entities(one[0]).map((e) => e.id);
  assert.deepEqual(one.map((s) => focused(s)[0]), [c, a, b, b]);
  assert.equal(hashState(one[3]), hashState(two[3]));
});

test("검증: tap 을 쓰는데 pointer 가 없거나, tap 이 confirm 과 같은 액션이면 거부한다", () => {
  const d = base();
  delete d.pointer;
  assert.match(validateDef(d, builtinSystems).join("\n"), /focus 의 tap 을 쓰려면 game\.json\(또는 이 씬\)에 "pointer": true/);
  for (const confirm of ["tap", ["ok", "tap"]]) {
    const same = base();
    same.systems = [{ use: "focus", with: { confirm, event: "select", tap: "tap" } }];
    assert.match(validateDef(same, builtinSystems).join("\n"), /tap 은 confirm 과 다른 액션/);
  }
  const keys = base();
  delete keys.pointer;
  keys.systems = [{ use: "focus", with: { confirm: "ok", event: "select" } }];
  assert.deepEqual(validateDef(keys, builtinSystems), [], "tap 없이 키로만 쓰면 pointer 가 필요 없다");
});

test("focus: 넓은 버튼은 그 폭 아래 어디서든 위로 눌러 갈 수 있다 (옆 거리는 상대 버튼의 변까지 잰다)", () => {
  const d = base();
  d.prefabs.wide = { collider: { w: 180, h: 20 }, color: "#333", components: { button: {} } };
  d.prefabs.small = { collider: { w: 40, h: 20 }, color: "#333", components: { button: { focused: true } } };
  d.prefabs.other = { collider: { w: 40, h: 20 }, color: "#333", components: { button: {} } };
  d.initial = [
    { prefab: "wide", pos: { x: 100, y: 60 } },
    { prefab: "small", pos: { x: 30, y: 100 } },
    { prefab: "other", pos: { x: 100, y: 100 } },
  ];
  const seen = run(d, [[], ["up"], ["down"]]);
  const [wide, small, other] = entities(seen[0]).map((e) => e.id);
  assert.deepEqual(seen.map((s) => focused(s)[0]), [small, wide, other], "내려올 때는 가운데가 가장 가까운 버튼");
});

test("그리기: 포커스된 버튼만 outline 색 테두리(상자 바깥 네 변)를 두르고, label 은 지금 언어·변수로 상자 가운데에 쓴다", () => {
  const d = base();
  const seen = run(d, [[], ["right"]]);
  const outline = (s: State) => buildFrame(d, s).cmds.filter((c) => c.k === "rect" && (c.color === "#ffd166" || c.color === "#f00"));
  const first = outline(seen[0]);
  assert.equal(first.length, 4);
  assert.ok(first.every((c) => c.k === "rect" && c.color === "#ffd166"));
  const box = first.flatMap((c) => (c.k === "rect" ? [c] : []));
  assert.equal(Math.min(...box.map((c) => c.x)), 50 - 30 - 3);
  assert.equal(Math.max(...box.map((c) => c.x + c.w)), 50 + 30 + 3);
  assert.equal(Math.min(...box.map((c) => c.y)), 50 - 10 - 3);
  assert.equal(Math.max(...box.map((c) => c.y + c.h)), 50 + 10 + 3);
  assert.ok(outline(seen[1]).every((c) => c.k === "rect" && c.color === "#f00"), "옮긴 버튼의 outline 색");
  const text = (s: State) => buildFrame(d, s).cmds.flatMap((c) => (c.k === "text" ? [c] : []));
  assert.deepEqual(text(seen[0]).map((c) => [c.text, c.x, c.align]), [["시작 3", 50, "center"]]);
  seen[1].vars.lang = "en";
  assert.deepEqual(text(seen[1]).map((c) => c.text), ["Start 3"]);
});

test("그리기: label 의 align left·right 는 collider 의 그 변에 맞춘다", () => {
  const d = base();
  d.prefabs.btn.components = { label: { text: "abc", align: "left", size: 10 } };
  d.prefabs.plain.components = { label: { text: "abc", align: "right", size: 10 } };
  d.systems = [];
  const s = createState(d, 1);
  const measure = () => 18;
  const text = buildFrame(d, s, { measure }).cmds.flatMap((c) => (c.k === "text" ? [[c.x, c.align]] : []));
  assert.deepEqual(text, [[20, "left"], [180 - 18, "left"], [80 - 18, "left"]]);
});

test("검증: label.text 의 없는 문자열·변수, 잘못 쓴 참조, 없는 align 을 거부한다", () => {
  const bad = (label: Record<string, string>) => {
    const d = base();
    d.prefabs.btn.components = { button: {}, label };
    return validateDef(d, builtinSystems).join("\n");
  };
  assert.match(bad({ text: "{@nope}" }), /label\.text: locale\.strings 에 없는 문자열/);
  assert.match(bad({ text: "{nope}" }), /label\.text: 없는 변수/);
  assert.match(bad({ text: "{@start" }), /잘못 쓴 문자열 참조/);
  assert.match(bad({ text: "a", align: "middle" }), /label\.align/);
});

test("검증: volume 은 vars 에 있는 변수 이름이어야 한다", () => {
  const d = base();
  d.volume = "coins";
  assert.deepEqual(validateDef(d, builtinSystems), []);
  d.volume = "loud";
  assert.match(validateDef(d, builtinSystems).join("\n"), /volume: vars 에 없는 변수 "loud"/);
  d.volume = "coins";
  d.vars.coins = 101;
  assert.match(validateDef(d, builtinSystems).join("\n"), /volume: vars\.coins 의 값은 0~100/);
  d.vars.coins = "loud";
  assert.match(validateDef(d, builtinSystems).join("\n"), /volume: vars\.coins 의 값은 0~100 숫자/, "문자열 변수는 거부");
  d.vars.coins = 3;
  d.scenes = { a: { vars: { coins: 5 } } };
  d.startScene = "a";
  assert.match(validateDef(d, builtinSystems).join("\n"), /소리 크기 변수 "coins" 는 씬이 덮어쓰지 않는다/);
});

test("검증: lookSpeed 는 mouseLook 게임의 10~400 숫자 변수이고 씬이 덮어쓰지 않는다", () => {
  const d = base();
  d.vars.sens = 100;
  d.lookSpeed = "sens";
  assert.match(validateDef(d, builtinSystems).join("\n"), /lookSpeed: mouseLook 을 쓰는 게임에만/);
  d.scenes = { menu: {}, look: { mouseLook: true, pointer: false, systems: [] } };
  d.startScene = "menu";
  assert.deepEqual(validateDef(d, builtinSystems), []);
  d.vars.sens = 500;
  assert.match(validateDef(d, builtinSystems).join("\n"), /lookSpeed: vars\.sens 는 10~400 숫자/);
  d.lookSpeed = "nope";
  assert.match(validateDef(d, builtinSystems).join("\n"), /lookSpeed: vars\.nope 는 10~400 숫자/);
  d.lookSpeed = "sens";
  d.vars.sens = 100;
  d.scenes.menu = { vars: { sens: 50 } };
  assert.match(validateDef(d, builtinSystems).join("\n"), /시점 감도 변수 "sens" 는 씬이 덮어쓰지 않는다/);
});

test("UI 감사: 화면 밖·겹침·방향 키로 닿지 않는 버튼을 알리고, 바른 배치는 조용하다", () => {
  const d = base();
  assert.deepEqual(uiProblems(createState(d, 1), d), []);
  const out = { ...d, initial: [...d.initial, { prefab: "plain", pos: { x: 190, y: 120 } }, { prefab: "plain", pos: { x: 60, y: 55 } }] };
  const p = uiProblems(createState(out, 1), out);
  assert.equal(p.length, 2, p.join("\n"));
  assert.match(p[0], /버튼 4\(plain\) 이 화면\(200×200\) 밖으로 나간다/);
  assert.match(p[1], /버튼 1\(\{@start\} \{coins\}\) 과 버튼 5\(plain\) 이 겹친다/);
  // 이 배치에서는 어느 버튼에서 출발해도 방향 키로 4번 버튼에 가지 못한다 (가장 가까운 쪽으로만 옮기므로)
  const at = [[47, 91], [102, 143], [52, 107], [163, 32], [28, 124]].map(([x, y]) => ({ prefab: "dot", pos: { x, y } }));
  const far: GameDef = { ...d, prefabs: { ...d.prefabs, dot: { collider: { w: 10, h: 10 }, components: { button: {} } } }, initial: at };
  assert.deepEqual(uiProblems(createState(far, 1), far), ["씬 (없음): 버튼 4(dot) 에 방향 키로 닿지 않는다 (처음 포커스 버튼 1(dot) 에서)"]);
});

test("focus: 포인터가 새로 올라선 버튼으로 포커스를 옮기고(hover), 멈춘 포인터는 방향 키 포커스를 빼앗지 않는다", () => {
  const d = base();
  // 첫 포인터(@10,10)는 지난 자리를 모르므로 움직임이 아니다. 그 뒤로 움직인 틱에만 그 아래 버튼으로
  const seen = run(d, [["@150,50"], ["@10,10"], ["@150,50"], ["@150,50"], ["down", "@150,50"], ["@150,50"], ["@50,120"], ["@10,10"], ["@150,50"]]);
  const [a, b, c] = entities(seen[0]).map((e) => e.id);
  assert.deepEqual(seen.map((s) => focused(s)[0]), [a, a, b, b, c, c, c, c, b]);
  assert.deepEqual(events(seen[2], "move"), [b], "hover 도 moveEvent");
  assert.deepEqual(events(seen[2], "select"), [], "올라서기만으로는 고르지 않는다");
});

test("focus: 포커스된 버튼의 tip 을 설명 상자(ui_tip)에 쓰고 버튼 옆(자리가 없으면 아래·위)에 놓으며, tip 이 없으면 숨긴다", () => {
  const d: GameDef = {
    ...base(),
    initial: [],
    widgets: [
      { x: 100, y: 40, button: { text: "a", emit: "x", tip: "{coins} 개", focused: true } },
      { x: 100, y: 170, button: { text: "b", emit: "x", w: 100 } },
    ],
    ui: { button: { h: 40 }, tip: { w: 120, h: 30 } },
  };
  assert.deepEqual(validateDef(d, builtinSystems), []);
  const seen = run(d, [[], [], ["down"], ["up"]]);
  const tip = (s: State) => entities(s).find((e) => "tooltip" in e.components)!;
  const t1 = tip(seen[1]);
  assert.deepEqual([t1.pos.x, t1.pos.y, t1.components.label.text, t1.components.look.alpha], [100, 40 + 20 + 6 + 15, "{coins} 개", 1]);
  assert.equal(tip(seen[2]).components.look.alpha, 0, "tip 없는 버튼");
  assert.ok(buildFrame(d, seen[1]).cmds.some((c) => c.k === "text" && c.text === "3 개"), "글의 {변수} 를 채워 그린다");
  // 아래 버튼(y 170)에 tip 을 주면 아래로는 화면(200) 밖이라 위에
  d.widgets![1].button!.tip = "아래";
  const s = run(d, [[], [], ["down"], []])[3];
  assert.deepEqual([tip(s).pos.y, tip(s).components.look.alpha], [170 - 20 - 6 - 15, 1]);
  // 넓은 화면이면 옆(오른쪽, 오른쪽이 모자라면 왼쪽)
  const wide = { ...d, world: { ...d.world, width: 600 }, view: { width: 600, height: 200 } };
  const w1 = tip(run(wide, [[], []])[1]);
  assert.deepEqual([w1.pos.x, w1.pos.y], [100 + 120 + 6 + 60, 40]);
  const wideR = { ...wide, widgets: wide.widgets!.map((w) => ({ ...w, x: 500 })) };
  assert.deepEqual(tip(run(wideR, [[], []])[1]).pos.x, 500 - 120 - 6 - 60);
  const none = { ...d, widgets: d.widgets!.map((w) => ({ ...w, button: { ...w.button!, tip: undefined } })) };
  assert.ok(!run(none, [[]])[0].ecs.tables.some((t) => t.cols["tooltip"] !== undefined || Object.keys(t.cols).some((k) => k.startsWith("tooltip"))), "tip 이 없으면 설명 상자도 없다");
});

test("focus: 멈춘 포인터 아래로 버튼이 생기거나 넘어와도 포커스를 빼앗지 않고, 누른 채 끄는 동안은 옮기지 않는다", () => {
  const d = base();
  // 씬 시작: 포인터가 b 위에 가만히 있어도 처음 포커스(a) 그대로
  const still = run(d, [["@150,50"], ["@150,50"], ["@150,50"]]);
  assert.deepEqual(still.map((s) => focused(s)[0]), Array(3).fill(entities(still[0])[0].id));
  // 누른 채(tap) b 위로 끌어도 포커스는 그대로 (슬라이더 끌기를 놓지 않게)
  const drag = run(d, [["@10,10"], ["tap", "@10,10"], ["tap", "@150,50"], ["tap", "@150,60"]]);
  assert.deepEqual(drag.map((s) => focused(s)[0]), Array(4).fill(entities(drag[0])[0].id));
});
