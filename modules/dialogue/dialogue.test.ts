// dialogue 모듈 테스트: dialogues 데이터, 넘기기·선택지·끝, 다른 대사로 잇기, 검증.
import assert from "node:assert/strict";
import { test } from "node:test";
import { withSystemComponents } from "../../engine/sim/components.ts";
import { entities } from "../../engine/sim/ecs.ts";
import { entry, ref, system } from "../../engine/sim/params.ts";
import { builtinSystems } from "../../engine/sim/systems.ts";
import type { GameDef, State, SystemRegistry } from "../../engine/sim/types.ts";
import { validateDef } from "../../engine/sim/validate.ts";
import { createState, step } from "../../engine/sim/world.ts";
import { systems as mod } from "./index.ts";

interface Line {
  speaker?: string;
  text: string;
  choices?: string[];
}
/** game.json 의 dialogues 는 모듈 데이터라 GameDef 타입에 없다 */
type DialogueDef = GameDef & { dialogues: Record<string, { lines: Line[] }> };

const systems: SystemRegistry = {
  ...builtinSystems,
  ...mod,
  branch: system({ chose: ref("event"), yes: entry("dialogues") }, "테스트: 첫 선택지를 고르면 yes 대사로", (ctx, p) => {
    for (const { a } of ctx.events(p.chose)) {
      const box = ctx.get(a);
      if (box?.components.dialogue.choice !== 0) continue;
      ctx.setField(box.id, "dialogue.id", p.yes);
      ctx.setField(box.id, "dialogue.line", 0);
    }
  }),
};

const base = (): DialogueDef => ({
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
  initial: [
    { prefab: "box", pos: { x: 200, y: 240 } },
    { prefab: "name", pos: { x: 60, y: 180 } },
  ],
  systems: [
    { use: "focus", with: { confirm: "ok", event: "select" } },
    { use: "dialogue", with: { advance: "ok", endEvent: "ended", lineEvent: "line", choice: "pick", choiceAt: { x: 340, y: 100 }, choiceGap: 30, select: "select", choiceEvent: "chose" } },
    { use: "branch", with: { chose: "chose", yes: "glad" } },
  ],
});
const withTag = (): DialogueDef => {
  const d = base();
  d.prefabs.name.components = { speaker: {}, label: {} };
  return d;
};
/** 조립처럼 모듈 전용 컴포넌트(dialogue·speaker·choice)를 넣는다 */
const assembled = (d: GameDef) => withSystemComponents(d, systems).def;
const run = (raw: GameDef, inputs: string[][]) => {
  const d = assembled(raw);
  let s = createState(d, 1);
  const seen: State[] = [];
  for (const i of inputs) seen.push((s = step(d, systems, s, i)));
  return seen;
};
const box = (s: State) => entities(s).find((e) => e.prefab === "box")!;
const texts = (s: State, prefab: string) => entities(s).filter((e) => e.prefab === prefab).map((e) => e.components.label.text);
const events = (s: State, type: string) => s.events.filter((e) => e.type === type).length;

test("dialogue: 정의가 유효하고, 첫 줄과 말하는 이를 label 에 쓰고 advance 를 새로 누를 때마다 다음 줄로 간다", () => {
  const d = withTag();
  assert.deepEqual(validateDef(assembled(d), systems), []);
  const seen = run(d, [[], ["ok"], ["ok"], []]);
  assert.deepEqual(texts(seen[0], "box"), ["one {coins}"]);
  assert.deepEqual(texts(seen[0], "name"), ["Elder"]);
  assert.equal(box(seen[1]).components.dialogue.line, 1);
  assert.equal(events(seen[1], "line"), 1);
  assert.equal(box(seen[2]).components.dialogue.line, 1, "누르고 있는 동안은 한 번만");
  assert.deepEqual(texts(seen[3], "name"), [""], "말하는 이가 없는 줄은 빈 칸");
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
  const def = assembled(d);
  let s = createState(def, 1);
  const go = (i: string[]) => (s = step(def, jumping, s, i));
  for (const i of [[], ["ok"], [], []]) go(i);
  const picks = () => entities(s).filter((e) => e.prefab === "pick");
  assert.equal(picks().length, 4, "대화창마다 선택지 버튼 두 개");
  go(["up"]);
  go([]);
  const boxes = entities(s).filter((e) => e.prefab === "box");
  assert.deepEqual(picks().map((e) => e.components.choice.box), [boxes[1].id, boxes[1].id], "첫 대화창의 버튼만 지워진다");
  assert.deepEqual(boxes.map((e) => e.components.label.text), ["glad", "two"]);
});

test("검증: 없는 대사·빈 대사·없는 문자열 키, 선택지가 있는데 choice 설정이 없는 dialogue 를 거부한다", () => {
  const errs = (change: (d: DialogueDef) => void) => {
    const d = withTag();
    change(d);
    return validateDef(assembled(d), systems).join("\n");
  };
  assert.match(errs((d) => (d.systems[2].with = { chose: "chose", yes: "nope" })), /systems\[2\]\.with\.yes: dialogues 에 없는 항목 "nope"/);
  assert.match(errs((d) => (d.dialogues.glad = { lines: [] })), /dialogues\.glad: 줄이 하나 이상/);
  assert.match(errs((d) => (d.dialogues.glad.lines[0].text = "{@nope}")), /dialogues\.glad\.lines\[0\]\.text: locale\.strings 에 없는 문자열/);
  assert.match(errs((d) => (d.dialogues.hello.lines[1].choices = ["{nope}"])), /choices\[0\]: 없는 변수/);
  assert.match(errs((d) => (d.prefabs.pick.components = { label: {} })), /choice 프리팹 "pick" 에는 button 과 label/);
  assert.match(errs((d) => (d.prefabs.box.components = { dialogue: { id: "nope" }, label: {} })), /dialogue\.id: dialogues 에 없는 대사 "nope"/);
  assert.match(errs((d) => (d.prefabs.box.components = { dialogue: {} })), /dialogue 컴포넌트에는 label 이 함께 필요/);
  assert.match(errs((d) => (d.dialogues.hello.lines[1].choices = [""])), /choices\[0\]: 빈 글/);
  assert.match(errs((d) => (d.dialogues = { "Bad-Name": { lines: [{ text: "x" }] } })), /dialogues\.Bad-Name: 이름은/);
  const cyc = errs((d) => ((d.prefabs.a = { extends: "b" }), (d.prefabs.b = { extends: "a" })));
  assert.match(cyc, /prefabs\.a\.extends: .*순환/, "프리팹 순환이 있어도 검증이 멈추지 않고 순환을 알린다");
  const plain = withTag();
  plain.systems[1].with = { advance: "ok", endEvent: "ended" };
  assert.throws(() => run(plain, [[], ["ok"], []]), /선택지가 있는 대사 "hello" 에는 choice/, "choice 설정 없이 선택지 줄에 닿으면 알려 준다");
  assert.match(errs((d) => (d.systems[1].with = { advance: "ok", endEvent: "ended", choice: "pick" })), /함께 적는다/);
});
