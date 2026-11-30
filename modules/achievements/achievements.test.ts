// achievements 모듈 테스트: 데이터 검증, 달성한 틱에만 이벤트·알림, 씬 첫 틱은 기록만, 목록 칸 채우기(흐리게·???·진행).
import assert from "node:assert/strict";
import { test } from "node:test";
import { withSystemComponents } from "../../engine/sim/components.ts";
import { entities } from "../../engine/sim/ecs.ts";
import { ref, system } from "../../engine/sim/params.ts";
import { builtinSystems } from "../../engine/sim/systems.ts";
import type { GameDef, State, SystemRegistry } from "../../engine/sim/types.ts";
import { validateDef } from "../../engine/sim/validate.ts";
import { createState, step } from "../../engine/sim/world.ts";
import { numVar } from "../../engine/sim/vars.ts";
import { systems as mod } from "./index.ts";

interface Ach {
  title: string;
  text: string;
  var: string;
  goal?: number;
  icon?: string;
  hidden?: boolean;
}
/** game.json 의 achievements 는 모듈 데이터라 GameDef 타입에 없다 */
type AchDef = GameDef & { achievements: Record<string, Ach> };

const systems: SystemRegistry = {
  ...builtinSystems,
  ...mod,
  count: system({ var: ref("numberVar") }, "테스트: 매 틱 var 를 1 올린다", (ctx, p) => void (ctx.game.vars[p.var] = numVar(ctx.game.vars, p.var) + 1)),
  win: system({}, "테스트: w 를 누르면 cleared 를 켠다", (ctx) => {
    if (ctx.pressed.has("w")) ctx.game.vars.cleared = true;
  }),
};

const part = (kind: string) => ({ collider: { w: 100, h: 12 }, color: "#0000", components: { achievement_part: { part: kind }, label: {} } });
const base = (): AchDef => ({
  id: "t",
  title: "t",
  description: "t",
  tickRate: 10,
  world: { width: 400, height: 300, background: "#000" },
  actions: { w: { keys: ["w"] } },
  vars: { coins: 0, cleared: false, run: 0, seen: "" },
  save: { vars: ["coins", "cleared"] },
  sprites: { star: { pixels: ["#"], palette: { "#": "#ff0" } } },
  achievements: {
    first: { title: "첫 걸음", text: "동전 3개", var: "coins", goal: 3, icon: "star" },
    end: { title: "끝", text: "깨기", var: "cleared", hidden: true },
  },
  prefabs: {
    toast: { collider: { w: 200, h: 40 }, color: "#111", components: { achievement: {}, screen: {} }, children: [{ prefab: "t_title", offset: { x: 0, y: -6 } }, { prefab: "t_icon", offset: { x: -80, y: 0 } }] },
    t_title: part("title"),
    t_icon: { collider: { w: 16, h: 16 }, color: "#0000", components: { achievement_part: { part: "icon" } } },
    row: { collider: { w: 180, h: 40 }, color: "#111", components: { achievement: {}, parent: { flip: false } }, children: [{ prefab: "t_title", offset: { x: 0, y: -6 } }, { prefab: "r_text", offset: { x: 0, y: 8 } }] },
    r_text: part("text"),
    box: { extends: "ui_list", collider: { w: 380, h: 120 }, components: { achievement_list: {} } },
  },
  initial: [],
  systems: [
    { use: "count", with: { var: "coins" } },
    { use: "win" },
    { use: "achievements", with: { event: "achieved", seen: "seen", toast: "toast", toastAt: { x: 200, y: 30 }, row: "row" } },
    { use: "followParent" },
  ],
});
/** 조립처럼 모듈 전용 컴포넌트를 넣는다 */
const assembled = (d: GameDef) => withSystemComponents(d, systems).def;
const of = (s: State, prefab: string) => entities(s).filter((e) => e.prefab === prefab);

test("achievements: 정의 검증 (저장되는 참거짓·숫자 변수, 숫자는 goal, 아이콘, 프리팹 컴포넌트)", () => {
  assert.deepEqual(validateDef(assembled(base()), systems), []);
  const bad = (edit: (d: AchDef) => void) => {
    const d = base();
    edit(d);
    return validateDef(assembled(d), systems);
  };
  assert.ok(bad((d) => (d.achievements.first.var = "run")).some((e) => e.includes("save.vars")), "저장되지 않는 변수");
  assert.ok(bad((d) => delete d.achievements.first.goal).some((e) => e.includes("goal")), "숫자 업적에 goal 없음");
  assert.ok(bad((d) => (d.achievements.end.goal = 1)).some((e) => e.includes("goal")), "참거짓 업적에 goal");
  assert.ok(bad((d) => (d.achievements.first.icon = "nope")).some((e) => e.includes("icon")), "없는 아이콘");
  assert.ok(bad((d) => (d.achievements.first.title = "{nope}")).some((e) => e.includes("nope")), "글 속 없는 변수");
  assert.ok(bad((d) => d.save!.vars.push("seen")).some((e) => e.includes("seen")), "seen 은 저장하지 않는 변수");
  assert.ok(bad((d) => (d.vars.seen = 0)).some((e) => e.includes("seen")), "seen 은 문자열");
  assert.ok(bad((d) => (d.prefabs.row.components = { achievement: {} })).some((e) => e.includes("parent")), "목록 칸은 parent");
  assert.ok(bad((d) => (d.prefabs.toast.components = { screen: {}, button: {} })).some((e) => e.includes("screen")), "screen 엔티티에 button");
});

test("achievements: 변수가 달성 값에 닿은 틱에만 이벤트(a = 업적 번호)와 알림이 나고, 다음 틱에 알림 칸이 채워진다", () => {
  const d = assembled(base());
  let s = createState(d, 1);
  const seen: [number, number][] = [];
  const states: State[] = [];
  for (let i = 0; i < 7; i++) {
    s = step(d, systems, s, i === 4 ? ["w"] : []);
    states.push(s);
    for (const e of s.events) if (e.type === "achieved") seen.push([s.tick, e.a]);
  }
  assert.deepEqual(seen, [[3, 0], [5, 1]]); // coins 가 3 이 된 틱, cleared 를 켠 틱
  assert.equal(of(states[2], "toast").length, 1);
  assert.deepEqual(of(states[3], "t_title").map((e) => e.components.label.text), ["첫 걸음"]);
  assert.equal(of(states[3], "t_icon")[0].sprite, "star");
  const toasts = of(states[4], "toast").map((e) => e.pos.y);
  assert.deepEqual(toasts, [30, 30 + 48], "떠 있는 알림 아래에 쌓인다");
  assert.deepEqual(of(states[5], "t_title").map((e) => e.components.label.text), ["첫 걸음", "끝"], "알림에는 hidden 이어도 제목이 나온다");
});

test("achievements: 저장된 값으로 시작하면 다시 알리지 않고, 판의 첫 틱에 달성된 것은 기록만 한다", () => {
  const d = assembled(base());
  let s = createState(d, 1, { coins: 10, cleared: true });
  for (let i = 0; i < 3; i++) {
    s = step(d, systems, s, ["w"]);
    assert.ok(!s.events.some((e) => e.type === "achieved"));
  }
  let first = createState(d, 1, { coins: 2 }); // 첫 틱에 3 이 된다
  first = step(d, systems, first, []);
  assert.ok(!first.events.some((e) => e.type === "achieved"));
});

test("achievements: 목록 상자에 업적마다 칸을 넣고, 달성 못 한 칸은 흐리게·숫자는 진행·hidden 은 ???", () => {
  const d = assembled({ ...base(), initial: [{ prefab: "box", pos: { x: 200, y: 150 } }], systems: [{ use: "list" }, { use: "achievements", with: { event: "achieved", seen: "seen", row: "row" } }, { use: "followParent" }] });
  let s = createState(d, 1, { coins: 1 });
  for (let i = 0; i < 3; i++) s = step(d, systems, s, []);
  assert.equal(of(s, "row").length, 2);
  assert.deepEqual(of(s, "t_title").map((e) => e.components.label.text), ["첫 걸음", "???"]);
  assert.deepEqual(of(s, "r_text").map((e) => e.components.label.text), ["동전 3개  1/3", ""]);
  assert.ok(of(s, "row").every((e) => e.components.look.alpha === 0.4));
  let done = createState(d, 1, { coins: 3, cleared: true });
  for (let i = 0; i < 3; i++) done = step(d, systems, done, []);
  assert.deepEqual(of(done, "t_title").map((e) => e.components.label.text), ["첫 걸음", "끝"]);
  assert.deepEqual(of(done, "r_text").map((e) => e.components.label.text), ["동전 3개", "깨기"]);
  assert.ok(of(done, "row").every((e) => e.components.look.alpha === 1));
});

test("achievements: 승패가 난 틱(뒤 시스템이 돌지 않는다)에 달성된 것은 다음 씬에서 알린다", () => {
  const d = base();
  d.systems = [];
  d.startScene = "play";
  d.scenes = {
    play: { systems: [{ use: "finish" }, { use: "achievements", with: { event: "achieved", seen: "seen" } }], onWin: "done" },
    done: { systems: [{ use: "achievements", with: { event: "achieved", seen: "seen", toast: "toast" } }, { use: "followParent" }] },
  };
  const sys: SystemRegistry = {
    ...systems,
    finish: system({}, "테스트: 2틱째에 cleared 를 켜고 이긴다", (ctx) => {
      if (ctx.game.sceneTick === 2) (ctx.game.vars.cleared = true), (ctx.game.status = "won");
    }),
  };
  const a = withSystemComponents(d, sys).def;
  assert.deepEqual(validateDef(a, sys), []);
  let s = createState(a, 1);
  const seen: string[] = [];
  for (let i = 0; i < 6; i++) {
    s = step(a, sys, s, []);
    for (const e of s.events) if (e.type === "achieved") seen.push(`${s.scene}:${e.a}`);
  }
  assert.deepEqual(seen, ["done:1"]);
  assert.equal(of(s, "toast").length, 1);
});

test("achievements: 새 알림은 떠 있는 알림이 비워 둔 가장 위 줄에 선다 (겹치지 않는다)", () => {
  const d = assembled(base());
  let s = createState(d, 1);
  for (let i = 0; i < 4; i++) s = step(d, systems, s, []); // coins 3 → 첫 알림 0번 줄
  const [first] = of(s, "toast");
  s = step(d, systems, s, ["w"]); // 두 번째 알림은 1번 줄
  const second = of(s, "toast").find((e) => e.id !== first.id)!;
  assert.equal(second.pos.y, 30 + 48);
  // 0번 줄 알림이 사라진 뒤 새 알림은 0번 줄로 (1번 줄과 겹치지 않게)
  const store = s.ecs;
  for (const t of store.tables) {
    const r = t.ids.indexOf(first.id);
    if (r >= 0) (t.ids as number[]).splice(r, 1), Object.values(t.cols).forEach((c) => (c as unknown[]).splice(r, 1));
  }
  s = { ...s, vars: { ...s.vars, seen: "00" } };
  s = step(d, systems, s, []);
  const ys = of(s, "toast").map((e) => e.pos.y).sort((x, y) => x - y);
  assert.ok(ys.includes(30) && ys.includes(30 + 48), JSON.stringify(ys));
});
