// UI 키트: game.json ui(스타일)·widgets 가 키트 프리팹 엔티티를 만들고, 버튼의 goto·push·pop·emit 을 focus 가 실행한다. 검증.
import assert from "node:assert/strict";
import { test } from "node:test";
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
