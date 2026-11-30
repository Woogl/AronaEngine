// 업적: 저장되는 변수가 달성 값에 닿은 틱에 achieved 이벤트가 한 번 나고, 목록 HUD·알림이 그 변수로 그려진다.
import assert from "node:assert/strict";
import { test } from "node:test";
import { achieved, achievementListCmds, achievementToastCmds, newlyAchieved, TOAST_SECONDS } from "./achievements.ts";
import { buildFrame } from "./draw.ts";
import { emits, ref, system } from "./params.ts";
import { builtinSystems } from "./systems.ts";
import { validateDef } from "./validate.ts";
import { createState, step } from "./world.ts";
import type { DrawCmd, MeasureText } from "./draw.ts";
import type { GameDef, SystemRegistry } from "./types.ts";
import { numVar } from "./vars.ts";

const systems: SystemRegistry = {
  ...builtinSystems,
  count: system({ var: ref("numberVar") }, "테스트: 매 틱 var 를 1 올린다", (ctx, p) => void (ctx.game.vars[p.var] = numVar(ctx.game.vars, p.var) + 1)),
  win: system({}, "테스트: w 를 누르면 cleared 를 켠다", (ctx) => {
    if (ctx.pressed.has("w")) ctx.game.vars.cleared = true;
  }),
  shout: system({ event: emits() }, "테스트: 이벤트를 낸다", (ctx, p) => ctx.emit(p.event)),
};

const def = (): GameDef => ({
  id: "t",
  title: "t",
  description: "t",
  tickRate: 10,
  world: { width: 200, height: 200, background: "#123" },
  actions: { w: { keys: ["w"] } },
  vars: { coins: 0, cleared: false, run: 0 },
  components: {},
  prefabs: {},
  initial: [],
  systems: [{ use: "count", with: { var: "coins" } }, { use: "win" }],
  save: { vars: ["coins", "cleared"] },
  achievements: [
    { title: "첫 걸음", text: "동전 3개", var: "coins", goal: 3 },
    { title: "끝", text: "깨기", var: "cleared", hidden: true },
  ],
  hud: [{ x: 10, y: 10, achievements: { w: 180 } }],
});

test("정의 검증: 업적 변수는 save.vars 의 참거짓·숫자, 숫자는 goal 필요, hud achievements 는 업적이 있어야", () => {
  assert.deepEqual(validateDef(def(), systems), []);
  const bad = (a: GameDef["achievements"], hud = def().hud) => validateDef({ ...def(), achievements: a, hud }, systems);
  assert.ok(bad([{ title: "x", text: "", var: "run", goal: 1 }]).some((e) => e.includes("achievements[0].var")), "저장되지 않는 변수");
  assert.ok(bad([{ title: "x", text: "", var: "coins" }]).some((e) => e.includes("achievements[0].goal")), "숫자 업적에 goal 없음");
  assert.ok(bad([{ title: "x", text: "", var: "cleared", goal: 1 }]).some((e) => e.includes("achievements[0].goal")), "참거짓 업적에 goal");
  assert.ok(bad([{ title: "x", text: "", var: "cleared", icon: "nope" }]).some((e) => e.includes("achievements[0].icon")), "없는 아이콘");
  assert.ok(bad([{ title: "{nope}", text: "", var: "cleared" }]).some((e) => e.includes("없는 변수 {nope}")), "글 속 없는 변수");
  assert.ok(bad(undefined).some((e) => e.includes("hud: achievements")), "업적 없이 목록 HUD");
  assert.ok(bad(def().achievements, [{ x: 0, y: 0, achievements: { w: 0 } }]).some((e) => e.includes("hud: achievements")), "너비 0");
  // 게임은 achieved 를 직접 낼 수 없다
  const loud: GameDef = { ...def(), systems: [{ use: "shout", with: { event: "achieved" } }] };
  assert.ok(validateDef(loud, systems).some((e) => e.includes("업적 달성이 쓰는 이벤트")));
  assert.throws(() => step(loud, systems, createState(loud, 1), []), /업적 달성이 쓰는 이벤트/);
});

test("변수가 달성 값에 닿은 틱에만 achieved 이벤트(a = 업적 번호)가 난다", () => {
  const d = def();
  let s = createState(d, 1);
  const seen: [number, number][] = [];
  for (let i = 0; i < 6; i++) {
    s = step(d, systems, s, i === 4 ? ["w"] : []);
    for (const e of s.events) if (e.type === "achieved") seen.push([s.tick, e.a]);
  }
  assert.deepEqual(seen, [[3, 0], [5, 1]]); // coins 가 3 이 된 틱, cleared 가 켜진 틱
  // 저장된 값으로 시작한 판에서는 이미 달성한 것이 다시 나지 않는다
  let again = createState(d, 1, { coins: 10, cleared: true });
  for (let i = 0; i < 3; i++) {
    again = step(d, systems, again, ["w"]);
    assert.ok(!again.events.some((e) => e.type === "achieved"));
  }
  // 순수 함수: 줄었다 다시 넘으면 다시 달성 (그래서 최고 기록·누적 수를 쓴다)
  assert.deepEqual(newlyAchieved(d, { coins: 5 }, { coins: 2 }), []);
  assert.deepEqual(newlyAchieved(d, { coins: 2 }, { coins: 4 }), [0]);
  assert.equal(achieved(d.achievements![1], { cleared: "yes" }), false);
});

const measure: MeasureText = (t, size) => t.length * size * 0.5;
const texts = (cmds: DrawCmd[]) => cmds.flatMap((c) => (c.k === "text" ? [c.text] : []));

test("목록 HUD: 달성 못 한 것은 흐리게, 숫자 업적은 진행, hidden 은 ???", () => {
  const d = def();
  const out: DrawCmd[] = [];
  achievementListCmds(out, d, createState(d, 1, { coins: 1 }), d.hud![0], measure);
  assert.deepEqual(texts(out), ["첫 걸음", "동전 3개", "1/3", "???"]);
  assert.ok(out.some((c) => c.k === "text" && c.text === "첫 걸음" && c.alpha !== undefined && c.alpha < 1));
  const done: DrawCmd[] = [];
  achievementListCmds(done, d, createState(d, 1, { coins: 3, cleared: true }), d.hud![0], measure);
  assert.deepEqual(texts(done), ["첫 걸음", "동전 3개", "끝", "깨기"]);
  assert.ok(done.every((c) => c.k !== "text" || c.alpha === 1));
  // 화면 그리기(buildFrame)의 HUD 로도 나온다
  assert.ok(texts(buildFrame(d, createState(d, 1)).cmds).includes("???"));
});

test("달성 알림: 위에서 내려왔다 올라가고, 다 지나면 없다", () => {
  const d = def(), s = createState(d, 1);
  const top = (age: number) => {
    const c = achievementToastCmds(d, s, 1, age, 400);
    return c.length ? (c[0] as { y: number }).y : undefined;
  };
  const life = TOAST_SECONDS.in + TOAST_SECONDS.stay + TOAST_SECONDS.out;
  assert.ok(top(0)! < 0, "처음에는 화면 위 밖");
  assert.ok(top(TOAST_SECONDS.in + 1)! > 0, "머무는 동안 보인다");
  assert.equal(top(life), undefined);
  assert.deepEqual(texts(achievementToastCmds(d, s, 1, 1, 400)), ["끝", "깨기"], "hidden 이어도 알림에는 제목이 나온다");
  assert.deepEqual(achievementToastCmds(d, s, 9, 1, 400), [], "없는 번호");
});
