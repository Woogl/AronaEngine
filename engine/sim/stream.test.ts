// 월드 스트리밍(stream.ts) 테스트: 가까운 칸만 올리기, 멀어지면 내리고 다시 오면 처음 값으로, 게임이 지운 것은 그대로, 결정론, 씬 올리기·저장, 검증.
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildFrame } from "./draw.ts";
import { core, entities, entitiesWith, numCol } from "./ecs.ts";
import { system } from "./params.ts";
import { readSave, saveData } from "./save.ts";
import { builtinSystems } from "./systems.ts";
import { validateDef } from "./validate.ts";
import { createState, hashState, sceneDef, step, streamFar } from "./world.ts";
import type { GameDef, State, SystemRegistry } from "./types.ts";

const SPEED = 600; // 주인공이 달리는 빠르기 (px/초, 한 틱에 10)

const systems: SystemRegistry = {
  ...builtinSystems,
  run: system({}, "테스트: right·left 를 누르는 동안 주인공이 그쪽으로 달린다", (ctx) => {
    for (const t of ctx.tables("hero")) for (let r = 0; r < t.ids.length; r++) core(t).vx[r] = ctx.input.has("right") ? SPEED : ctx.input.has("left") ? -SPEED : 0;
  }),
  take: system({}, "테스트: take 를 누르면 가장 번호가 작은 동전을 지운다", (ctx) => {
    if (ctx.pressed.has("take")) ctx.destroy(ctx.rows("coin")[0].t.ids[ctx.rows("coin")[0].row]);
  }),
  shove: system({}, "테스트: shove 를 누르면 모든 상자를 오른쪽으로 30 옮기고 hp 를 1 깎는다", (ctx) => {
    if (!ctx.pressed.has("shove")) return;
    for (const { t, row } of ctx.rows("crate")) {
      core(t).x[row] += 30;
      ctx.setField(t.ids[row], "crate.hp", 1);
    }
  }),
  drop: system({}, "테스트: drop 을 누르면 주인공 자리에 표시를 만든다", (ctx) => {
    if (ctx.pressed.has("drop")) ctx.spawn("mark", { at: ctx.rows("hero")[0].t.ids[ctx.rows("hero")[0].row] });
  }),
};

/** 가로로 긴 월드 (10,000 × 200): 100 마다 동전, 1,000 마다 상자 (깃발 자식이 딸렸다). 칸 500, range 800 */
function strip(): GameDef {
  const initial: GameDef["initial"] = [{ prefab: "hero", pos: { x: 250, y: 100 } }];
  for (let x = 50; x < 10000; x += 100) initial.push({ prefab: "coin", pos: { x, y: 50 } });
  for (let x = 600; x < 10000; x += 1000) initial.push({ prefab: "crate", pos: { x, y: 150 } });
  return {
    id: "t",
    title: "t",
    description: "t",
    tickRate: 60,
    world: { width: 10000, height: 200, background: "#000" },
    view: { width: 400, height: 200 },
    actions: { right: { keys: ["d"] }, left: { keys: ["a"] }, take: { keys: ["e"] }, shove: { keys: ["f"] }, drop: { keys: ["g"] }, pause: { keys: ["p"] }, back: { keys: ["o"] } },
    vars: {},
    components: { hero: {}, coin: {}, crate: { hp: 3 }, flag: {}, mark: {} },
    prefabs: {
      hero: { components: { hero: {} } },
      coin: { components: { coin: {} } },
      crate: { components: { crate: {} }, children: [{ prefab: "flag", offset: { x: 0, y: -20 } }] },
      flag: { components: { flag: {} } },
      mark: { components: { mark: {} } },
    },
    initial: [],
    systems: [],
    hud: [],
    startScene: "play",
    scenes: {
      play: {
        camera: { follow: "hero" },
        stream: { cell: 500, range: 800 },
        initial,
        systems: [{ use: "run" }, { use: "take" }, { use: "shove" }, { use: "drop" }, { use: "move" }, { use: "followParent" }, { use: "scenePush", with: { scene: "pause", action: "pause" } }],
      },
      pause: { initial: [{ prefab: "mark", pos: { x: 0, y: 0 } }], systems: [{ use: "scenePop", with: { action: "back" } }] },
    },
  };
}

/** comp 를 가진 엔티티들의 x (작은 것부터) */
const xs = (s: State, comp: string) => entitiesWith(s, comp).map((e) => e.pos.x).sort((a, b) => a - b);
const hero = (s: State) => entitiesWith(s, "hero")[0];
function run(def: GameDef, s: State, ticks: number, input: string[] = []): State {
  for (let i = 0; i < ticks; i++) s = step(def, systems, s, input);
  return s;
}

test("씬에 들어가면 따라갈 엔티티 둘레(range 안에 걸친 칸)의 것만 State 에 있다", () => {
  const def = strip();
  assert.deepEqual(validateDef(def, systems), []);
  const s = createState(def, 1);
  // 주인공 250, range 800 → x 1050 까지 걸친 칸은 0~2 (0..1500)
  assert.deepEqual(xs(s, "coin"), Array.from({ length: 15 }, (_, i) => 50 + i * 100));
  assert.deepEqual(xs(s, "crate"), [600]);
  assert.equal(entitiesWith(s, "flag").length, 1);
  assert.equal(entities(s).length, 1 + 15 + 2);
  assert.ok(entitiesWith(s, "coin").every((e) => Object.hasOwn(e.components, "streamed")));
  assert.deepEqual(s.stream, { gone: [] });
});

test("달려가면 앞쪽 칸이 올라오고 뒤쪽은 내려간다: 엔티티 수가 월드 크기와 상관없이 일정하다", () => {
  const def = strip();
  let s = createState(def, 1), most = 0;
  for (let i = 0; i < 800; i++) {
    s = step(def, systems, s, ["right"]);
    most = Math.max(most, entities(s).length);
    const at = hero(s).pos.x;
    // 보이는 곳(주인공 ±range)의 동전은 빠짐없이 있다
    const need = Array.from({ length: 100 }, (_, k) => 50 + k * 100).filter((x) => Math.abs(x - at) <= 800);
    const have = new Set(xs(s, "coin"));
    assert.ok(need.every((x) => have.has(x)), `틱 ${i}: 주인공 ${at} 둘레에 빠진 동전`);
  }
  assert.equal(hero(s).pos.x, 250 + 8000);
  assert.ok(most <= 40, `한꺼번에 가장 많이 올라온 엔티티 ${most}`);
  // 주인공에서 range + 칸의 절반(1050) 보다 먼 칸의 것은 없다
  assert.ok(xs(s, "coin").every((x) => x >= 7000), `${xs(s, "coin")}`);
  assert.equal(entitiesWith(s, "flag").length, entitiesWith(s, "crate").length); // 상자를 내리면 딸린 깃발도 내린다
});

test("내렸다 다시 올리면 옮긴 것은 처음 자리·처음 값으로, 게임이 지운 것은 없는 채로", () => {
  const def = strip();
  let s = step(def, systems, createState(def, 1), ["take", "shove"]);
  assert.deepEqual(xs(s, "crate"), [630]);
  assert.equal(xs(s, "coin")[0], 150);
  assert.deepEqual(s.stream, { gone: [1] });
  s = run(def, s, 400, ["right"]);
  assert.ok(xs(s, "crate").every((x) => x > 2000));
  s = run(def, s, 400, ["left"]);
  assert.equal(hero(s).pos.x, 250);
  assert.deepEqual(xs(s, "crate"), [600]);
  assert.equal(entitiesWith(s, "crate")[0].components.crate.hp, 3);
  assert.equal(xs(s, "coin")[0], 150); // 지운 50 은 돌아오지 않는다
  assert.deepEqual(xs(s, "coin").slice(0, 3), [150, 250, 350]);
  assert.equal(entitiesWith(s, "flag").length, 1);
});

test("게임이 만든 것(ctx.spawn)은 멀어져도 내리지 않는다", () => {
  const def = strip();
  let s = step(def, systems, createState(def, 1), ["drop"]);
  s = run(def, s, 600, ["right"]);
  assert.deepEqual(xs(s, "mark"), [250]);
});

test("경계를 오가도 올렸다 내렸다 하지 않는다 (칸의 절반만큼 더 멀어져야 내린다)", () => {
  const def = strip();
  // 주인공이 700 을 넘으면 칸 3 (1500..2000) 이 올라온다. 그 둘레를 오가도 엔티티 번호가 늘지 않는다
  let s = run(def, createState(def, 1), 50, ["right"]);
  const ids = s.nextId;
  assert.ok(xs(s, "coin").includes(1950));
  for (let i = 0; i < 20; i++) s = run(def, run(def, s, 10, ["left"]), 10, ["right"]);
  assert.equal(s.nextId, ids);
});

test("한 틱에 칸 하나씩 가까운 칸부터 올린다", () => {
  const def = strip();
  const play = def.scenes?.play;
  assert.ok(play?.initial);
  play.initial[0] = { prefab: "hero", pos: { x: 5250, y: 100 } };
  let s = createState(def, 1);
  const count = entities(s).length;
  // 주인공을 한 번에 멀리 옮기면 (순간 이동) 새 둘레의 칸이 틱마다 하나씩 찬다
  s = step({ ...def, scenes: { ...def.scenes, play: { ...play, systems: [{ use: "warp" }] } } }, { ...systems, warp: system({}, "테스트: 주인공을 x 250 으로", (ctx) => void (core(ctx.rows("hero")[0].t).x[ctx.rows("hero")[0].row] = 250)) }, s, []);
  assert.deepEqual(xs(s, "coin"), [50, 150, 250, 350, 450]); // 주인공이 든 칸부터
  assert.ok(entities(s).length < count);
});

test("결정론: 같은 입력이면 틱마다 같은 해시, 저장했다 읽은 State 에서 이어 가도 같다", () => {
  const def = strip();
  const inputs = Array.from({ length: 500 }, (_, i) => [i < 300 ? "right" : "left", ...(i % 97 === 5 ? ["take"] : []), ...(i === 120 ? ["shove"] : [])]);
  let a = createState(def, 7), b = createState(def, 7);
  for (const [i, input] of inputs.entries()) {
    a = step(def, systems, a, input);
    b = step(def, systems, b, input);
    if (i === 250) {
      const read = readSave(def, JSON.parse(JSON.stringify(saveData(def, b))));
      assert.ok(read);
      b = { ...read, held: b.held, saves: b.saves };
    }
    assert.equal(hashState(a), hashState(b), `틱 ${i}`);
  }
  assert.ok((a.stream?.gone.length ?? 0) >= 4);
});

test("씬을 올렸다 내려도 지운 기억이 이어진다 (올린 씬은 따라갈 것이 없어 모두 올린다)", () => {
  const def = strip();
  let s = step(def, systems, createState(def, 1), ["take"]);
  s = step(def, systems, s, ["pause"]);
  assert.equal(s.scene, "pause");
  assert.equal(s.stream, undefined);
  assert.deepEqual(s.below[0].stream, { gone: [1] });
  s = step(def, systems, s, ["back"]);
  assert.equal(s.scene, "play");
  assert.deepEqual(s.stream, { gone: [1] });
  // stream 을 게임에서 물려받은, 따라갈 것이 없는 씬은 모두 올린다
  const whole: GameDef = { ...def, camera: { follow: "hero" }, stream: { cell: 500, range: 800 }, startScene: "pause" };
  assert.equal(entities(createState(whole, 1)).length, 1);
});

test("변이 딱 range 에 닿은 칸은 어느 쪽이든 올린다", () => {
  const def = strip();
  const play = def.scenes?.play;
  assert.ok(play?.initial);
  // 주인공 1300, range 800: 왼쪽 칸 0 (0..500) 의 오른쪽 변과 오른쪽 칸 4 (2100 부터 = 칸 2000..2500 은 안쪽) 를 본다
  play.initial[0] = { prefab: "hero", pos: { x: 1300, y: 100 } };
  const s = createState(def, 1);
  assert.equal(xs(s, "coin")[0], 50); // 칸 0 의 오른쪽 변 500 이 딱 800 떨어져 있다
  const right: GameDef = { ...def, scenes: { ...def.scenes, play: { ...play, initial: [{ prefab: "hero", pos: { x: 1200, y: 100 } }, ...play.initial.slice(1)] } } };
  assert.equal(xs(createState(right, 1), "coin").at(-1), 2450); // 칸 4 의 왼쪽 변 2000 이 딱 800 떨어져 있다
});

test("camera.focus 로 먼 곳을 봐도 주인공 둘레는 남고, 보는 곳 둘레도 올라온다", () => {
  const def = strip();
  const play = def.scenes?.play;
  assert.ok(play);
  const far: GameDef = { ...def, vars: { focus: "" }, scenes: { ...def.scenes, play: { ...play, camera: { follow: "hero", focus: "focus" }, systems: [...(play.systems ?? []), { use: "look" }] } } };
  const sys: SystemRegistry = {
    ...systems,
    look: system({}, "테스트: 10틱에 x 9000 에 표시를 만들고 그것을 보다가 200틱에 돌아온다", (ctx) => {
      if (ctx.game.sceneTick === 10) ctx.spawn("mark", { pos: { x: 9000, y: 100 } });
      ctx.game.vars.focus = ctx.game.sceneTick >= 10 && ctx.game.sceneTick < 200 ? "mark" : "";
    }),
  };
  let s = createState(far, 1);
  for (let i = 0; i < 100; i++) s = step(far, sys, s, []);
  assert.equal(hero(s).pos.x, 250);
  assert.ok(xs(s, "coin").includes(50) && xs(s, "coin").includes(8950));
  for (let i = 0; i < 200; i++) s = step(far, sys, s, []);
  assert.equal(hero(s).pos.x, 250);
  assert.ok(xs(s, "coin").every((x) => x < 2000), `${xs(s, "coin")}`);
  assert.equal(s.vars.focus, "");
});

test("해시는 지나온 길과 무관하다: 곡이 있는 씬에서 씬을 올렸다 내린 State 와 그것을 저장했다 읽은 State 가 같은 해시", () => {
  const def: GameDef = { ...strip(), music: { a: { bpm: 120, voices: [{ wave: "square", notes: "C4" }] } }, bgm: "a" };
  let s = step(def, systems, createState(def, 1), ["take"]);
  s = step(def, systems, step(def, systems, s, ["pause"]), ["back"]);
  s = step(def, systems, s, []);
  assert.equal(s.scene, "play");
  const read = readSave(def, JSON.parse(JSON.stringify(saveData(def, s))));
  assert.ok(read);
  assert.equal(hashState({ ...read, held: s.held, saves: s.saves, events: s.events }), hashState(s));
  assert.deepEqual(Object.keys(read), Object.keys(s));
});

test("저장: 스트리밍을 쓰기 전의 저장이나 처음 배치가 달라진 저장은 빈 슬롯으로 본다 (같은 것이 둘 생기지 않게)", () => {
  const def = strip();
  const play = def.scenes?.play;
  assert.ok(play?.initial);
  const { stream: _s, ...plain } = play;
  const old: GameDef = { ...def, scenes: { ...def.scenes, play: plain } };
  assert.equal(readSave(def, JSON.parse(JSON.stringify(saveData(old, createState(old, 1))))), undefined);
  const data = JSON.parse(JSON.stringify(saveData(def, createState(def, 1))));
  assert.ok(readSave(def, data));
  // 거꾸로: 스트리밍을 쓰던 때의 저장은 올라와 있던 것만 담겨 있어, 스트리밍을 뺀 정의로는 읽지 않는다
  assert.equal(readSave(old, data), undefined);
  const shifted: GameDef = { ...def, scenes: { ...def.scenes, play: { ...play, initial: [play.initial[0], { prefab: "crate", pos: { x: 300, y: 150 } }, ...play.initial.slice(1)] } } };
  assert.equal(readSave(shifted, data), undefined);
});

test("검증: cell·range 는 양수, camera.follow 가 있어야 한다, range 는 cell 의 16배까지, streamed 는 프리팹에 적지 않는다", () => {
  const def = strip();
  const play = def.scenes?.play;
  assert.ok(play);
  const errs = validateDef({ ...def, scenes: { ...def.scenes, play: { ...play, camera: undefined, stream: { cell: 0, range: -1 } } } }, systems);
  assert.equal(errs.filter((e) => e.includes("stream")).length, 3, errs.join("\n"));
  const more = validateDef({ ...def, prefabs: { ...def.prefabs, coin: { components: { coin: {}, streamed: {} } } }, scenes: { ...def.scenes, play: { ...play, stream: { cell: 10, range: 800 } } } }, systems);
  assert.equal(more.filter((e) => e.includes("stream")).length, 2, more.join("\n"));
});

test("show: range 밖 show 안의 칸은 State 에 올리지 않고 처음 배치 그대로 그린다 (게임이 지운 것은 빼고, State·해시는 그대로)", () => {
  const def = strip();
  const play = def.scenes?.play;
  assert.ok(play);
  const shown: GameDef = { ...def, scenes: { ...def.scenes, play: { ...play, stream: { cell: 500, range: 800, show: 3000 } } } };
  assert.deepEqual(validateDef(shown, systems), []);
  // 화면 400 폭에는 가까운 것만 보이므로, 그릴 저장소를 바로 본다
  const far = (s: State) => ({ ...s, ecs: streamFar(sceneDef(shown, "play"), s) });
  let s = createState(shown, 1);
  const before = hashState(s);
  // 주인공 250: 올린 칸 0~2 (1500 까지), 그리기만 하는 칸은 3250 에 걸친 칸 6 (3500 까지)
  assert.deepEqual(xs(far(s), "coin"), Array.from({ length: 35 }, (_, i) => 50 + i * 100));
  assert.deepEqual(xs(far(s), "crate"), [600, 1600, 2600]);
  assert.equal(entitiesWith(far(s), "flag").length, 3); // 자식도 그린다
  assert.equal(xs(s, "coin").length, 15);
  assert.equal(hashState(s), before);
  assert.ok(buildFrame(shown, s).cmds.length > 0);
  // 지운 동전은 멀어져도 그리지 않는다: 50 을 지우고 오른쪽으로 2000 달린다 (칸 0 은 내려가고 show 안)
  s = step(shown, systems, s, ["take"]);
  s = run(shown, s, 200, ["right"]);
  assert.ok(!xs(s, "coin").includes(150));
  assert.equal(xs(far(s), "coin")[0], 150);
  // 주인공이 사라져도 (따라갈 것이 없다) 카메라가 보는 자리 둘레를 그대로 그린다
  const lost = { ...s, ecs: { tables: s.ecs.tables.filter((t) => !t.components.includes("hero")) } };
  assert.deepEqual(xs(far(lost), "coin"), xs(far(s), "coin"));
  // 같은 State 를 다시 그리면 같은 테이블을 다시 쓴다 (칸마다 한 번만 만든다)
  const a = far(s).ecs.tables, b = far(s).ecs.tables;
  assert.ok(a.length > s.ecs.tables.length && a.every((t, i) => t === b[i]));
  // 먼 칸들은 칸마다가 아니라 아키타입마다 테이블 하나로 합친다 (칸이 수백 개여도 테이블은 몇 개)
  const farTables = a.slice(s.ecs.tables.length), keys = farTables.map((t) => t.key);
  assert.equal(new Set(keys).size, keys.length);
  // 합친 번호는 겹치지 않고, 자식의 부모 번호(parent.id)는 합친 뒤의 부모를 가리킨다
  const farIds = farTables.flatMap((t) => t.ids);
  assert.equal(new Set(farIds).size, farIds.length);
  const crateIds = new Set(farTables.filter((t) => t.components.includes("crate")).flatMap((t) => t.ids));
  const parents = farTables.filter((t) => t.components.includes("flag")).flatMap((t) => [...(numCol(t, "parent.id") ?? [])]);
  assert.ok(parents.length > 0 && parents.every((id) => crateIds.has(id)));
});

test("검증: show 는 range 보다 크고 cell 의 32배까지", () => {
  const def = strip();
  const play = def.scenes?.play;
  assert.ok(play);
  const errs = (stream: { cell: number; range: number; show: number }) => validateDef({ ...def, scenes: { ...def.scenes, play: { ...play, stream } } }, systems).filter((e) => e.includes("stream"));
  assert.equal(errs({ cell: 500, range: 800, show: 800 }).length, 1);
  assert.equal(errs({ cell: 100, range: 800, show: 4000 }).length, 1);
  assert.equal(errs({ cell: 500, range: 800, show: 4000 }).length, 0);
  assert.equal(validateDef({ ...def, scenes: { ...def.scenes, play: { ...play, stream: { cell: 500, range: 800, always: ["crate", "nope"] } } } }, systems).filter((e) => e.includes("stream.always")).length, 1);
});

test("always: 그 컴포넌트를 가진 처음 배치는 멀리 있어도 처음부터 끝까지 올라와 있다 (게임이 지우면 없는 채로)", () => {
  const def = strip();
  const play = def.scenes?.play;
  assert.ok(play);
  const kept: GameDef = { ...def, scenes: { ...def.scenes, play: { ...play, stream: { cell: 500, range: 800, show: 3000, always: ["crate"] } } } };
  assert.deepEqual(validateDef(kept, systems), []);
  let s = createState(kept, 1);
  assert.equal(xs(s, "crate").length, 10);
  assert.equal(entitiesWith(s, "flag").length, 10);
  assert.equal(xs(s, "coin").length, 15);
  s = run(kept, s, 400, ["right"]);
  assert.deepEqual(xs(s, "crate"), Array.from({ length: 10 }, (_, i) => 600 + i * 1000));
  assert.equal(xs({ ...s, ecs: streamFar(sceneDef(kept, "play"), s) }, "crate").length, 10); // 그리기용으로 한 번 더 넣지 않는다
});
