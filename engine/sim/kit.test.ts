// UI 키트: game.json ui(스타일)·widgets 가 키트 프리팹 엔티티를 만들고, 버튼의 goto·push·pop·emit 을 focus 가 실행한다. 검증.
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildFrame } from "./draw.ts";
import { entities } from "./ecs.ts";
import { builtinSystems } from "./systems.ts";
import { validateDef } from "./validate.ts";
import { createState, step } from "./world.ts";
import type { GameDef, State } from "./types.ts";

const FOCUS = { use: "focus", with: { confirm: "ok", event: "select" } };
const base = (): GameDef => ({
  id: "t",
  title: "t",
  description: "t",
  tickRate: 10,
  world: { width: 400, height: 300, background: "#000" },
  actions: { left: { keys: [] }, right: { keys: [] }, up: { keys: [] }, down: { keys: [] }, ok: { keys: [] } },
  vars: { coins: 3 },
  prefabs: {},
  initial: [],
  systems: [],
  ui: { text: { size: 30 }, button: { w: 200, h: 40, color: "#123456", gap: 10 }, panel: { color: "#abcdef" } },
  startScene: "title",
  scenes: {
    title: {
      systems: [FOCUS],
      widgets: [
        { panel: { w: 300, h: 200 }, x: 200, y: 150 },
        { menu: [{ text: "start {coins}", goto: "play" }, { text: "options", push: "options" }, { text: "ring", emit: "ring" }], x: 200, y: 100 },
      ],
    },
    play: { systems: [] },
    options: { systems: [FOCUS], widgets: [{ button: { text: "back", pop: true, w: 90 }, x: 200, y: 150 }] },
  },
});
const run = (d: GameDef, inputs: string[][]) => {
  let s = createState(d, 1);
  for (const i of inputs) s = step(d, builtinSystems, s, i);
  return s;
};
const stack = (s: State) => [...s.below.map((b) => b.scene), s.scene].join(">");

test("키트: widgets 가 스타일대로 패널과 버튼을 만든다 (메뉴는 아래로, 첫 버튼에 포커스)", () => {
  const d = base();
  assert.deepEqual(validateDef(d, builtinSystems), []);
  const [panel, a, b, c] = entities(createState(d, 1));
  assert.deepEqual([panel.prefab, panel.collider.w, panel.collider.h, panel.color], ["ui_panel", 300, 200, "#abcdef"]);
  assert.deepEqual([a, b, c].map((e) => [e.prefab, e.pos.x, e.pos.y, e.collider.w, e.collider.h, e.color]), [
    ["ui_button", 200, 100, 200, 40, "#123456"],
    ["ui_button", 200, 150, 200, 40, "#123456"],
    ["ui_button", 200, 200, 200, 40, "#123456"],
  ]);
  assert.deepEqual([a.components.label.text, a.components.label.size, a.components.button.focused, b.components.button.focused], ["start {coins}", 30, true, false]);
  assert.deepEqual([a.components.button.goto, b.components.button.push, c.components.button.emit], ["play", "options", "ring"]);
});

test("키트: 버튼을 고르면 focus 가 goto·push·pop·emit 을 한다", () => {
  const d = base();
  assert.equal(stack(run(d, [[], ["ok"]])), "play");
  const pushed = run(d, [[], ["down"], [], ["ok"]]);
  assert.equal(stack(pushed), "title>options");
  assert.equal(entities(pushed)[0].collider.w, 90, "버튼 w 는 스타일 너비를 덮어쓴다");
  assert.equal(stack(run(d, [[], ["down"], [], ["ok"], [], ["ok"]])), "title", "pop 은 올린 화면을 내린다");
  const rung = run(d, [[], ["down"], [], ["down"], [], ["ok"]]);
  assert.equal(stack(rung), "title");
  assert.deepEqual(rung.events.map((e) => e.type), ["select", "ring"]);
  assert.equal(rung.events[1].a, entities(rung)[3].id);
});

test("키트: 프리팹이 키트 프리팹을 이어받아 고칠 수 있고, 스타일을 안 적으면 기본 모양이다", () => {
  const d = base();
  delete d.ui;
  d.prefabs.big = { extends: "ui_button", collider: { h: 80 }, components: { label: { text: "big" }, button: { goto: "play" } } };
  d.scenes!.title.initial = [{ prefab: "big", pos: { x: 50, y: 50 } }];
  d.scenes!.title.widgets = [];
  assert.deepEqual(validateDef(d, builtinSystems), []);
  const [big] = entities(createState(d, 1));
  assert.deepEqual([big.collider.w, big.collider.h, big.components.label.size, big.components.label.text], [240, 80, 20, "big"]);
  assert.equal(stack(run(d, [[], ["ok"]])), "play");
});

test("키트: dialogue 위젯은 대화창과 그 왼쪽 위의 이름표를 만든다", () => {
  const d = base();
  d.ui = { text: { size: 20 }, dialogue: { w: 300, h: 100 } };
  d.scenes!.play.widgets = [{ dialogue: true, x: 200, y: 200 }];
  d.scenes!.play.systems = [{ use: "dialogue", with: { advance: "ok", endEvent: "ended" } }];
  d.startScene = "play";
  assert.deepEqual(validateDef(d, builtinSystems), []);
  const [box, tag] = entities(createState(d, 1));
  assert.deepEqual([box.prefab, box.collider.w, box.collider.h, Object.keys(box.components).sort()], ["ui_dialogue", 300, 100, ["dialogue", "label"]]);
  assert.deepEqual([tag.prefab, tag.pos.x - tag.collider.w / 2, tag.pos.y + tag.collider.h / 2, "speaker" in tag.components], ["ui_speaker", 50, 150, true]);
});

test("검증: widgets 와 버튼의 할 일, 스타일, 키트 이름", () => {
  const bad = (edit: (d: GameDef) => void) => {
    const d = base();
    edit(d);
    return validateDef(d, builtinSystems).join("\n");
  };
  const title = (d: GameDef) => d.scenes!.title;
  assert.match(bad((d) => (title(d).widgets![1].menu![0].goto = "nope")), /widgets\[1\]\.menu\[0\]\.goto: 없는 씬 "nope"/);
  assert.match(bad((d) => (title(d).widgets![1].menu![2].emit = "ringBell")), /emit: 이벤트 이름 "ringBell"/);
  assert.match(bad((d) => (title(d).widgets![1].menu![0].text = "{nope}")), /menu\[0\]\.text: 없는 변수/);
  assert.match(bad((d) => (title(d).widgets![1].menu![0] = { text: "a" })), /고르면 할 일이 없다/);
  assert.match(bad((d) => (title(d).widgets![1].menu![0] = { text: "a", goto: "play", pop: true })), /goto·push·pop 은 하나만/);
  assert.match(bad((d) => (title(d).widgets![0].button = { text: "a", pop: true })), /panel·button·menu·dialogue 중 하나만/);
  assert.match(bad((d) => (title(d).systems = [])), /할 일\(goto·push·pop·emit\)이 있는 버튼이 생기므로 focus 가 필요/);
  assert.match(bad((d) => ((d.prefabs.b = { extends: "ui_button", components: { button: { goto: "title" } } }), (d.scenes!.play.initial = [{ prefab: "b", pos: { x: 0, y: 0 } }]))), /scenes\.play: systems: 할 일.*focus 가 필요/);
  assert.match(bad((d) => (title(d).widgets![1].menu![1].push = "title")), /지금 씬 "title" 을 다시 올릴 수 없다/);
  assert.match(bad((d) => (title(d).widgets![1].menu![1] = { text: "a", pop: true })), /시작 씬 "title" 아래에는 깔린 씬이 없다/);
  assert.match(bad((d) => title(d).widgets!.push({ button: { text: "a", pop: true, focused: true }, x: 0, y: 0 })), /처음 포커스는 하나만/);
  assert.match(bad((d) => (d.scenes!.play.widgets = [{ dialogue: true, x: 0, y: 0 }])), /대화창이 있으므로 systems 에 dialogue 가 필요/);
  // 꼴: 타입이 틀리거나 없는 키는 실행 전에 걸러진다 (State 에 잘못된 값이 들어가지 않게)
  const loose = (v: unknown) => v as never;
  assert.match(bad((d) => (title(d).widgets![1].menu![0].goto = loose(5))), /widgets\[1\]\.menu\[0\]\.goto: string 이어야 함/);
  assert.match(bad((d) => (title(d).widgets = loose([null]))), /widgets\[0\]: object 이어야 함/);
  assert.match(bad((d) => (title(d).widgets = loose([{ panel: { w: 10, h: 10 } }]))), /widgets\[0\]\.x: 필수/);
  assert.match(bad((d) => (d.ui = loose({ text: { size: "big" } }))), /ui\.text\.size: number 이어야 함/);
  assert.match(bad((d) => (d.ui = loose({ buton: {} }))), /ui\.buton: 스키마에 없는 필드/);
  assert.match(bad((d) => ((d.prefabs.a = { extends: "ui_button" }), (d.prefabs.b = { extends: "a" }), (d.prefabs.c = { extends: "b" }))), /prefabs\.c\.extends: 상속이 3단계/);
  assert.match(bad((d) => (d.ui = { button: { w: 0 } })), /ui\.button\.w: 양수 필요/);
  assert.match(bad((d) => (d.prefabs.ui_button = {})), /prefabs\.ui_button: 키트 프리팹 이름/);
  assert.match(bad((d) => (d.prefabs.b = { components: { button: { push: "nope" } } })), /prefabs\.b\.components\.button\.push: 없는 씬 "nope"/);
});

test("9분할(slice): ui 의 sprite 가 버튼·패널을 collider 크기로 채우고, 색을 적은 패널은 그림 없는 색 상자다", () => {
  const d = base();
  d.sprites = { frame: { pixels: ["abba", "b..b", "b..b", "abba"], palette: { a: "#fff", b: "#888" }, slice: [1, 1, 1, 1] } };
  d.ui = { ...d.ui, button: { ...d.ui?.button, sprite: "frame" }, panel: { color: "#abcdef", sprite: "frame" } };
  d.scenes!.title.widgets!.push({ panel: { w: 400, h: 300, color: "#00000080" }, x: 200, y: 150 });
  assert.deepEqual(validateDef(d, builtinSystems), []);
  const s = createState(d, 1), es = entities(s);
  assert.deepEqual(es.map((e) => e.sprite), ["frame", "frame", "frame", "frame", undefined], "패널·버튼 셋은 그림, 색을 적은 패널은 그림 없음");
  // 패널 (가운데 200,150, 300×200) 이 아홉 조각으로 상자를 꼭 채운다: 모서리는 1px 그대로, 가운데만 늘어난다
  const parts = buildFrame(d, s).cmds.filter((c) => c.k === "sprite").slice(0, 9);
  assert.deepEqual(parts.map((c) => [c.x, c.y, c.w, c.h, c.part]), [
    [50, 50, 1, 1, [0, 0, 1, 1]], [51, 50, 298, 1, [1, 0, 2, 1]], [349, 50, 1, 1, [3, 0, 1, 1]],
    [50, 51, 1, 198, [0, 1, 1, 2]], [51, 51, 298, 198, [1, 1, 2, 2]], [349, 51, 1, 198, [3, 1, 1, 2]],
    [50, 249, 1, 1, [0, 3, 1, 1]], [51, 249, 298, 1, [1, 3, 2, 1]], [349, 249, 1, 1, [3, 3, 1, 1]],
  ]);

  const bad = (edit: (d: GameDef) => void) => {
    const e = base();
    e.sprites = { frame: { pixels: ["abba", "b..b", "b..b", "abba"], palette: { a: "#fff", b: "#888" }, slice: [1, 1, 1, 1] }, plain: { pixels: ["a"], palette: { a: "#fff" } }, vec: { size: { x: 4, y: 4 }, shapes: [{ circle: [2, 2, 1], color: "#fff" }] } };
    edit(e);
    return validateDef(e, builtinSystems).join("\n");
  };
  assert.match(bad((e) => (e.ui = { panel: { sprite: "plain" } })), /ui\.panel\.sprite: "plain" 는 slice 가 있는 스프라이트여야 한다/);
  assert.match(bad((e) => (e.ui = { button: { sprite: "nope" } })), /ui\.button\.sprite: "nope" 는 slice 가 있는/);
  assert.match(bad((e) => (e.sprites!.frame = { pixels: ["abba"], palette: { a: "#fff", b: "#888" }, slice: [2, 0, 2, 0] })), /sprites\.frame\.slice: 테두리가 그림\(4×1\)을 다 덮는다/);
  assert.match(bad((e) => (e.sprites!.frame = { pixels: ["abba"], palette: { a: "#fff", b: "#888" }, slice: [1, 0, 1] })), /sprites\.frame\.slice: PNG 조각·픽셀아트에만/);
  assert.match(bad((e) => Object.assign(e.sprites!.vec, { slice: [1, 1, 1, 1] })), /sprites\.vec\.slice: PNG 조각·픽셀아트에만/);
});

test("9분할(slice) 그림은 엔티티 sprite 로만: 타일·HUD 아이콘·배경 층·뼈대 조각·섞인 애니메이션은 막고, look.angle 로 돌리지 않는다", () => {
  const frame = { pixels: ["abba", "b..b", "b..b", "abba"], palette: { a: "#fff", b: "#888" }, slice: [1, 1, 1, 1] };
  const bad = (edit: (d: GameDef) => void) => {
    const d = base();
    d.sprites = { frame, plain: { pixels: ["a"], palette: { a: "#fff" } } };
    edit(d);
    return validateDef(d, builtinSystems).join("\n");
  };
  assert.match(bad((d) => (d.hud = [{ icon: "frame", text: "a", x: 0, y: 20 }])), /hud: 없는 스프라이트 icon "frame" \(9분할 그림은 엔티티 sprite 로만\)/);
  assert.match(bad((d) => (d.backdrop = { layers: [{ sprite: "frame", y: 0 }] })), /backdrop\.layers: .*9분할 그림은 엔티티 sprite 로만/);
  assert.match(bad((d) => (d.animations = { mix: { frames: ["frame", "plain"], frameMs: 100 } })), /animations\.mix: 9분할 그림\(slice\)과 다른 그림을 한 애니메이션에 섞지 않는다/);
  assert.match(bad((d) => (d.sprites!.rig = { size: { x: 8, y: 8 }, bones: [{ name: "root", x: 4, y: 4, sprite: "frame" }] })), /입체·9분할 그림도 안 된다/);
  // 돌려도 조각은 돌지 않는다 (angle 이 실리지 않는다)
  const d = base();
  d.sprites = { frame };
  d.prefabs.box = { sprite: "frame", collider: { w: 40, h: 20 }, components: { look: { angle: 30 } } };
  d.scenes!.play.initial = [{ prefab: "box", pos: { x: 100, y: 100 } }];
  d.startScene = "play";
  assert.deepEqual(validateDef(d, builtinSystems), []);
  const parts = buildFrame(d, createState(d, 1)).cmds.filter((c) => c.k === "sprite");
  assert.equal(parts.length, 9);
  assert.ok(parts.every((c) => c.k === "sprite" && c.angle === undefined));
});
