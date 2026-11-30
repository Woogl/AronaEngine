// 목록 상자(list): 칸 늘어놓기·넘기기(휠·포커스 따라가기), 상자 밖 칸 숨기기(그리기·탭), UI 감사, 위젯 검증.
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildFrame } from "./draw.ts";
import { entities } from "./ecs.ts";
import { listHidden } from "./list.ts";
import { builtinSystems } from "./systems.ts";
import { uiProblems } from "./ui.ts";
import { validateDef } from "./validate.ts";
import { createState, step } from "./world.ts";
import type { GameDef, State } from "./types.ts";

// 상자 100×60 (가운데 100,100), 2칸씩, 칸 50×20, 간격 0 → 8칸 = 4줄 (80px) 중 3줄이 보이고 20px 넘길 수 있다
const base = (n = 8): GameDef => ({
  id: "t",
  title: "t",
  description: "t",
  tickRate: 10,
  world: { width: 200, height: 200, background: "#000" },
  pointer: true,
  vars: {},
  actions: { left: { keys: [] }, right: { keys: [] }, up: { keys: [] }, down: { keys: [] }, ok: { keys: [] }, tap: { keys: [], mouse: ["left"] }, wheelup: { keys: [] }, wheeldown: { keys: [] } },
  prefabs: { item: { collider: { w: 50, h: 20 }, color: "#333", components: { button: {}, parent: { id: n + 1, flip: false } } } },
  initial: Array.from({ length: n }, () => ({ prefab: "item", pos: { x: 0, y: 0 } })),
  widgets: [{ x: 100, y: 100, list: { w: 100, h: 60, cols: 2, gap: 0, pad: 0 } }],
  systems: [
    { use: "focus", with: { confirm: "ok", event: "select", tap: "tap" } },
    { use: "list", with: { scrollUp: "wheelup", scrollDown: "wheeldown" } },
  ],
});
const run = (d: GameDef, inputs: string[][]) => {
  let s = createState(d, 1);
  const seen: State[] = [];
  for (const i of inputs) seen.push((s = step(d, builtinSystems, s, i)));
  return seen;
};
const box = (s: State) => entities(s).find((e) => "list" in e.components)!;
const items = (s: State) => entities(s).filter((e) => "parent" in e.components);

test("list: 정의가 유효하고, 자식을 상자 왼쪽 위부터 cols 칸씩 늘어놓는다", () => {
  const d = base();
  assert.deepEqual(validateDef(d, builtinSystems), []);
  const [, s] = run(d, [[], []]);
  assert.equal(box(s).id, 9, "위젯은 initial 다음에 만들어진다 (칸의 parent.id)");
  assert.deepEqual(items(s).map((e) => [e.pos.x, e.pos.y]), [[75, 80], [125, 80], [75, 100], [125, 100], [75, 120], [125, 120], [75, 140], [125, 140]]);
  // 넷째 줄(y 140)은 상자(70~130) 밖이라 숨는다
  assert.deepEqual([...listHidden(s.ecs.tables)].sort(), items(s).slice(6).map((e) => e.id));
});

test("list: 휠(scrollDown·scrollUp)이 한 줄씩 넘기고 끝에서 멈춘다, 넘기면 숨는 칸이 바뀐다", () => {
  const seen = run(base(), [[], [], ["wheeldown"], [], ["wheeldown"], ["wheelup"]]);
  assert.deepEqual(seen.map((s) => box(s).components.list.scroll), [0, 0, 20, 20, 20, 0]);
  const s = seen[3];
  assert.deepEqual(items(s).map((e) => e.pos.y), [60, 60, 80, 80, 100, 100, 120, 120]);
  assert.deepEqual([...listHidden(s.ecs.tables)].sort(), items(s).slice(0, 2).map((e) => e.id), "첫 줄이 위로 넘어가 숨는다");
});

test("list: 방향 키로 포커스가 상자 밖 칸으로 가면 그 칸이 보이게 넘긴다", () => {
  const seen = run(base(), [[], [], ["down"], [], ["down"], [], ["down"], [], ["up"], [], ["up"], [], ["up"]]);
  assert.deepEqual(seen.map((s) => box(s).components.list.scroll), [0, 0, 0, 0, 0, 0, 20, 20, 20, 20, 20, 20, 0]);
  const last = seen[6], kid = items(last).find((e) => e.components.button.focused === true)!;
  assert.equal(kid.id, items(last)[6].id, "넷째 줄 첫 칸");
  assert.ok(!listHidden(last.ecs.tables).has(kid.id));
});

test("list: 숨은 칸은 그리지 않고 탭도 받지 않는다, UI 감사는 숨은 칸의 화면 밖·겹침을 보지 않는다", () => {
  const d = base();
  const seen = run(d, [[], [], ["tap", "@75,140"], [], ["tap", "@125,120"]]);
  assert.deepEqual(seen[2].events.filter((e) => e.type === "select"), [], "숨은 넷째 줄은 눌리지 않는다");
  assert.deepEqual(seen[4].events.filter((e) => e.type === "select").map((e) => e.a), [items(seen[4])[5].id]);
  const s = seen[1];
  const rects = buildFrame(d, s).cmds.filter((c) => c.k === "rect" && c.color === "#333");
  assert.equal(rects.length, 6, "보이는 세 줄 여섯 칸만");
  assert.deepEqual(uiProblems(s, d), []);
});

test("list: 위젯 list 는 systems 에 list 가 필요하고 크기는 양수", () => {
  const d = base();
  d.systems = d.systems!.filter((x) => x.use !== "list");
  assert.ok(validateDef(d, builtinSystems).some((e) => e.includes("systems 에 list")));
  const e = base();
  e.widgets = [{ x: 100, y: 100, list: { w: 0, h: 60 } }];
  assert.ok(validateDef(e, builtinSystems).some((m) => m.includes("list: w·h 양수")));
});
