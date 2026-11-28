// 대사: dialogues 데이터, dialogue 시스템(넘기기·선택지·끝), label 의 줄바꿈, 검증.
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildFrame } from "./draw.ts";
import { entities } from "./ecs.ts";
import { ref, system } from "./params.ts";
import { builtinSystems } from "./systems.ts";
import { validateDef } from "./validate.ts";
import { createState, step } from "./world.ts";
import type { GameDef, State, SystemRegistry } from "./types.ts";

const systems: SystemRegistry = {
  ...builtinSystems,
  branch: system({ chose: ref("event"), yes: ref("dialogue") }, "테스트: 첫 선택지를 고르면 yes 대사로", (ctx, p) => {
    for (const { a } of ctx.events(p.chose)) {
      const box = a === undefined ? undefined : ctx.get(a);
      if (box?.components.dialogue.choice !== 0) continue;
      ctx.setField(box.id, "dialogue.id", p.yes);
      ctx.setField(box.id, "dialogue.line", 0);
    }
  }),
};

const base = (): GameDef => ({
  id: "t",
  title: "t",
  description: "t",
  tickRate: 10,
  world: { width: 400, height: 300, background: "#000" },
  actions: { ok: { keys: [] }, up: { keys: [] }, down: { keys: [] } },
  vars: { coins: 3 },
  dialogues: {
    hello: { lines: [{ speaker: "Elder", text: "one {coins}" }, { text: "two", choices: ["yes", "no"] }, { text: "three" }] },
    glad: { lines: [{ speaker: "Elder", text: "glad" }] },
  },
  prefabs: {
    box: { collider: { w: 300, h: 80 }, color: "#111", components: { dialogue: { id: "hello" }, label: { text: "", align: "left", wrap: true, size: 10 } } },
    name: { collider: { w: 80, h: 20 }, color: "#222", components: { label: {} } },
    pick: { collider: { w: 80, h: 20 }, color: "#333", components: { button: {}, label: {} } },
  },
  components: { tag: {} },
  initial: [
    { prefab: "box", pos: { x: 200, y: 240 } },
    { prefab: "name", pos: { x: 60, y: 180 } },
  ],
  systems: [
    { use: "focus", with: { confirm: "ok", event: "select" } },
    { use: "dialogue", with: { advance: "ok", endEvent: "ended", lineEvent: "line", speaker: "tag", choice: "pick", choiceAt: { x: 340, y: 100 }, choiceGap: 30, select: "select", choiceEvent: "chose" } },
    { use: "branch", with: { chose: "chose", yes: "glad" } },
  ],
});
const withTag = (): GameDef => {
  const d = base();
  d.prefabs.name.components = { tag: {}, label: {} };
  return d;
};
const run = (d: GameDef, inputs: string[][]) => {
  let s = createState(d, 1);
  const seen: State[] = [];
  for (const i of inputs) seen.push((s = step(d, systems, s, i)));
  return seen;
};
const wrapOf = (d: GameDef, text: string) => {
  d.prefabs.box.components = { label: { text, align: "left", wrap: true, size: 10 } };
  return buildFrame(d, createState(d, 1), { measure: (t, size) => t.length * size * 0.6 }).cmds.flatMap((c) => (c.k === "text" ? [c.text] : []));
};
const box = (s: State) => entities(s).find((e) => e.prefab === "box")!;
const texts = (s: State, prefab: string) => entities(s).filter((e) => e.prefab === prefab).map((e) => e.components.label.text);
const events = (s: State, type: string) => s.events.filter((e) => e.type === type).length;

test("dialogue: 정의가 유효하고, 첫 줄과 말하는 이를 label 에 쓰고 advance 를 새로 누를 때마다 다음 줄로 간다", () => {
  const d = withTag();
  assert.deepEqual(validateDef(d, systems), []);
  const seen = run(d, [[], ["ok"], ["ok"], []]);
  assert.deepEqual(texts(seen[0], "box"), ["one {coins}"]);
  assert.deepEqual(texts(seen[0], "name"), ["Elder"]);
  assert.equal(box(seen[1]).components.dialogue.line, 1);
  assert.equal(events(seen[1], "line"), 1);
  assert.equal(box(seen[2]).components.dialogue.line, 1, "누르고 있는 동안은 한 번만");
  assert.deepEqual(texts(seen[3], "name"), [""], "말하는 이가 없는 줄은 빈 칸");
  const frame = buildFrame(d, seen[0]).cmds.flatMap((c) => (c.k === "text" ? [c.text] : []));
  assert.ok(frame.includes("one 3"), "글 속의 변수를 채운다");
});

test("dialogue: 선택지가 있는 줄은 choice 버튼을 choiceAt 부터 아래로 만들고 advance 로는 넘어가지 않는다. 고르면 번호를 적고 choiceEvent 뒤 다음 줄", () => {
  const d = withTag();
  d.systems.pop(); // 분기 없이
  const seen = run(d, [[], ["ok"], [], [], ["down"], ["ok"], [], ["ok"], [], []]);
  const picks = entities(seen[3]).filter((e) => e.prefab === "pick");
  assert.deepEqual(picks.map((e) => [e.pos.x, e.pos.y, e.components.choice.index, e.components.label.text]), [[340, 100, 0, "yes"], [340, 130, 1, "no"]]);
  assert.equal(box(seen[3]).components.dialogue.line, 1);
  assert.equal(events(seen[5], "chose"), 1);
  assert.equal(box(seen[5]).components.dialogue.choice, 1, "아래로 옮겨 두 번째를 골랐다");
  assert.equal(box(seen[5]).components.dialogue.line, 2);
  assert.deepEqual(texts(seen[6], "pick"), [], "고르면 버튼을 지운다");
  assert.deepEqual(texts(seen[6], "box"), ["three"]);
  assert.equal(events(seen[8], "ended"), 1, "마지막 줄 다음에 endEvent");
  assert.equal(box(seen[8]).components.dialogue.line, -1);
  assert.equal(events(seen[9], "ended"), 0, "한 번만");
});

test("dialogue: 게임 시스템이 choiceEvent 를 보고 dialogue.id·line 을 바꿔 다른 대사로 이어 간다", () => {
  const seen = run(withTag(), [[], ["ok"], [], [], ["ok"], [], ["ok"], []]);
  assert.equal(box(seen[4]).components.dialogue.id, "glad");
  assert.deepEqual(texts(seen[5], "box"), ["glad"]);
  assert.equal(events(seen[7], "ended"), 1);
});

test("dialogue: 선택지가 떠 있을 때 게임이 대사를 바꾸면 지난 줄의 버튼을 지우고, 대화창이 둘이면 버튼도 고르기도 따로다", () => {
  const d = withTag();
  d.systems[2] = { use: "jump", with: {} };
  const jumping: SystemRegistry = {
    ...systems,
    jump: system({}, "테스트: up 을 누르면 첫 대화창을 glad 대사로", (ctx) => {
      if (!ctx.pressed.has("up")) return;
      const first = ctx.rows("dialogue")[0];
      ctx.setField(first.t.ids[first.row], "dialogue.id", "glad");
      ctx.setField(first.t.ids[first.row], "dialogue.line", 0);
    }),
  };
  d.initial.push({ prefab: "box", pos: { x: 200, y: 60 } });
  let s = createState(d, 1);
  const go = (i: string[]) => (s = step(d, jumping, s, i));
  for (const i of [[], ["ok"], [], []]) go(i);
  const picks = () => entities(s).filter((e) => e.prefab === "pick");
  assert.equal(picks().length, 4, "대화창마다 선택지 버튼 두 개");
  go(["up"]);
  go([]);
  const boxes = entities(s).filter((e) => e.prefab === "box");
  assert.deepEqual(picks().map((e) => e.components.choice.box), [boxes[1].id, boxes[1].id], "첫 대화창의 버튼만 지워진다");
  assert.deepEqual(boxes.map((e) => e.components.label.text), ["glad", "two"]);
});

test("label: wrap 이면 collider 폭에 맞춰 띄어쓰기에서(없으면 글자에서) 줄을 바꿔 위에서부터 쓰고, \\n 은 줄을 나눈다", () => {
  const d = base();
  d.systems = [];
  d.dialogues = {};
  d.prefabs.box.components = { label: { text: "aaaa bbbb cccc\ndddddddddddd", align: "left", wrap: true, size: 10 } };
  d.prefabs.box.collider = { w: 72, h: 100 }; // 안쪽 폭 72 - 2×6 = 60 = 글자 10개 (글자 하나 6px)
  d.initial = [{ prefab: "box", pos: { x: 100, y: 100 } }];
  const cmds = buildFrame(d, createState(d, 1), { measure: (t, size) => t.length * size * 0.6 }).cmds.flatMap((c) => (c.k === "text" ? [c] : []));
  assert.deepEqual(cmds.map((c) => c.text), ["aaaa bbbb", "cccc", "dddddddddd", "dd"]);
  assert.deepEqual(wrapOf(d, "aaaaaaaaaa "), ["aaaaaaaaaa"], "넘친 끝의 띄어쓰기는 빈 줄을 만들지 않는다");
  assert.ok(cmds.every((c) => c.x === 100 - 36 + 6 && c.align === "left"));
  assert.deepEqual(cmds.map((c) => Math.round(c.y - cmds[0].y)), [0, 14, 28, 42]);
  assert.ok(cmds[0].y > 50 && cmds[0].y < 70, "상자 위쪽에서 시작");
  d.prefabs.box.components = { label: { text: "a\nb", size: 10 } };
  const two = buildFrame(d, createState(d, 1)).cmds.flatMap((c) => (c.k === "text" ? [c.y] : []));
  assert.equal((two[0] + two[1]) / 2, 100 + 3.5, "wrap 이 아니면 줄 묶음을 가운데에");
});

test("검증: 없는 대사·빈 대사·없는 문자열 키, 선택지가 있는데 choice 설정이 없는 dialogue 를 거부한다", () => {
  const errs = (change: (d: GameDef) => void) => {
    const d = withTag();
    change(d);
    return validateDef(d, systems).join("\n");
  };
  assert.match(errs((d) => (d.systems[2].with = { chose: "chose", yes: "nope" })), /dialogues 에 없는 대사 "nope"/);
  assert.match(errs((d) => (d.dialogues!.glad = { lines: [] })), /dialogues\.glad\.lines: 줄이 하나 이상/);
  assert.match(errs((d) => (d.dialogues!.glad.lines[0].text = "{@nope}")), /dialogues\.glad\.lines\[0\]\.text: locale\.strings 에 없는 문자열/);
  assert.match(errs((d) => (d.dialogues!.hello.lines[1].choices = ["{nope}"])), /choices\[0\]: 없는 변수/);
  assert.match(errs((d) => (d.prefabs.pick.components = { label: {} })), /choice 프리팹 "pick" 에는 button 과 label/);
  assert.match(errs((d) => (d.prefabs.box.components = { dialogue: { id: "nope" }, label: {} })), /dialogue\.id: dialogues 에 없는 대사 "nope"/);
  assert.match(errs((d) => (d.prefabs.box.components = { dialogue: {} })), /dialogue 컴포넌트에는 label 이 함께 필요/);
  assert.match(errs((d) => (d.dialogues!.hello.lines[1].choices = [""])), /choices\[0\]: 빈 글/);
  assert.match(errs((d) => (d.dialogues = { "Bad-Name": { lines: [{ text: "x" }] } })), /dialogues\.Bad-Name: 이름은/);
  const plain = withTag();
  plain.systems[1].with = { advance: "ok", endEvent: "ended" };
  assert.throws(() => run(plain, [[], ["ok"], []]), /선택지가 있는 대사 "hello" 에는 choice/, "choice 설정 없이 선택지 줄에 닿으면 알려 준다");
  assert.match(errs((d) => (d.systems[1].with = { advance: "ok", endEvent: "ended", choice: "pick" })), /함께 적는다/);
});
