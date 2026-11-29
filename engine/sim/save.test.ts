// 진행 저장: ctx.save·ctx.load 가 판 전체(엔티티·깔린 씬·vars)를 슬롯에 담고 꺼낸다. 옛 저장은 지금 정의에 맞추거나 빈 슬롯으로 본다.
import assert from "node:assert/strict";
import { test } from "node:test";
import { scenario } from "../test/scenario.ts";
import { entities, entitiesWith } from "./ecs.ts";
import { runHeadless } from "./headless.ts";
import { emits, ref, system } from "./params.ts";
import { replayRound } from "./playlog.ts";
import { applySaves, BELOW_KEYS, loadState, memorySaves, readSave, SAVE_FORMAT, SAVE_MIGRATIONS, saveData, saveInfo, STATE_KEYS, type SaveData } from "./save.ts";
import { builtinSystems } from "./systems.ts";
import { validateDef } from "./validate.ts";
import { createState, hashState, step } from "./world.ts";
import type { GameDef, State, SystemRegistry } from "./types.ts";
import { numVar } from "./vars.ts";

const systems: SystemRegistry = {
  ...builtinSystems,
  count: system({ var: ref("numberVar") }, "테스트: 매 틱 var 를 1 올린다", (ctx, p) => void (ctx.game.vars[p.var] = numVar(ctx.game.vars, p.var) + 1)),
  roll: system({}, "테스트: 매 틱 난수로 동전을 하나 만든다", (ctx) => void ctx.spawn("coin", { pos: { x: ctx.rng.int(0, 99), y: ctx.rng.int(0, 99) } })),
  hear: system({}, "테스트: loaded 이벤트를 읽으면 heard 를 낸다", (ctx) => {
    if (ctx.events("loaded").length) ctx.emit("heard");
  }),
  slots: system({}, "테스트: sa·sb 를 새로 누르면 1·2번 슬롯에 저장, la·lb 는 불러오기, keep 은 저장하며 내린다", (ctx) => {
    for (const [n, k] of [[1, "a"], [2, "b"]] as const) {
      if (ctx.pressed.has(`s${k}`)) ctx.save(n);
      if (ctx.pressed.has(`l${k}`)) ctx.load(n);
    }
    if (ctx.pressed.has("keep")) {
      ctx.save(1);
      ctx.pop();
    }
  }),
};

const key = (k: string) => ({ keys: [k] });
const base = (): GameDef => ({
  id: "t",
  title: "t",
  description: "t",
  tickRate: 10,
  world: { width: 100, height: 100, background: "#123" },
  actions: { sa: key("1"), sb: key("2"), la: key("3"), lb: key("4"), keep: key("k"), pause: key("p") },
  vars: { play: 0, best: 0, name: "a" },
  components: { hero: { hp: 3 }, coin: {} },
  prefabs: { hero: { components: { hero: {} }, vel: { x: 10 } }, coin: { components: { coin: {} }, collider: { w: 0, h: 0 } } }, // 크기 0 인 엔티티(빛·표시)도 저장된다
  initial: [],
  systems: [],
  save: { vars: ["best"], slots: 2 },
  startScene: "play",
  scenes: {
    play: {
      initial: [{ prefab: "hero", pos: { x: 10, y: 50 } }],
      systems: [{ use: "move" }, { use: "roll" }, { use: "count", with: { var: "play" } }, { use: "slots" }, { use: "hear" }, { use: "scenePush", with: { scene: "pause", action: "pause" } }],
    },
    pause: { initial: [{ prefab: "coin", pos: { x: 50, y: 50 } }], systems: [{ use: "slots" }] },
  },
});

/** 틱 하나: step 뒤에 저장소를 잇는다 (브라우저·헤드리스가 하는 것과 같다) */
const tick = (def: GameDef, s: State, store: ReturnType<typeof memorySaves>, input: string[] = []) => applySaves(def, step(def, systems, s, input), store);
const run = (def: GameDef, s: State, store: ReturnType<typeof memorySaves>, n: number) => {
  for (let i = 0; i < n; i++) s = tick(def, s, store);
  return s;
};
const stored = (store: ReturnType<typeof memorySaves>, slot: number) => structuredClone(store.read(slot)) as SaveData;

test("정의 검증: save.slots 는 1~9 정수, save.version 은 1 이상 정수", () => {
  assert.deepEqual(validateDef(base(), systems), []);
  for (const slots of [0, 10, 1.5]) assert.ok(validateDef({ ...base(), save: { vars: [], slots } }, systems).some((e) => e.includes("save.slots")));
  for (const version of [0, 1.5]) assert.ok(validateDef({ ...base(), save: { vars: [], slots: 1, version } }, systems).some((e) => e.includes("save.version")));
});

test("슬롯 요약: 처음엔 모두 빈 슬롯이고, 저장하면 그 판의 vars 가 들어가며 save 이벤트가 난다", () => {
  const def = base(), store = memorySaves();
  let s = createState(def, 1);
  assert.deepEqual(s.saves, [null, null]);
  s = run(def, s, store, 5);
  s = tick(def, s, store, ["sb"]);
  assert.deepEqual(s.saves, [null, { play: 6, best: 0, name: "a" }]);
  assert.deepEqual(s.events.filter((e) => e.type === "save"), [{ tick: 5, type: "save", a: 2, b: 0 }]);
  assert.equal(store.read(1), undefined);
  // 슬롯이 없는 게임은 빈 배열
  assert.deepEqual(createState({ ...base(), save: { vars: [] } }, 1).saves, []);
});

test("불러오기: 저장한 틱의 판(엔티티·난수·시계)으로 돌아가 같은 입력에 같은 결과가 이어진다", () => {
  const def = base(), store = memorySaves();
  const at = tick(def, run(def, createState(def, 1), store, 7), store, ["sa"]);
  const later = run(def, at, store, 20);
  assert.equal(entitiesWith(later, "coin").length, 28);
  const back = tick(def, later, store, ["la"]);
  // 저장한 순간과 같은 판 (이번 틱 이벤트만 다르다)
  assert.equal(hashState({ ...back, events: [], held: [] }), hashState({ ...at, events: [], held: [] }));
  // 불러온 판의 첫 틱에 시스템이 loaded 이벤트를 읽는다 (그 틱의 것으로 미리 적혀 있다)
  assert.deepEqual(back.events, [{ tick: at.tick, type: "loaded", a: 1, b: 0 }]);
  assert.deepEqual(tick(def, back, store).events.map((e) => e.type), ["loaded", "heard"]);
  assert.deepEqual(tick(def, tick(def, back, store), store).events, []);
  assert.equal(hashState(run(def, back, store, 20)), hashState({ ...later, held: [] }));
});

test("저장 데이터는 JSON 을 거쳐도 같은 판으로 읽힌다", () => {
  const def = base(), store = memorySaves();
  const at = tick(def, run(def, createState(def, 3), store, 4), store, ["sa"]);
  const data = stored(store, 1);
  assert.deepEqual({ format: data.format, game: data.game, version: data.version }, { format: SAVE_FORMAT, game: "t", version: 1 });
  assert.deepEqual(readSave(def, JSON.parse(JSON.stringify(data))), { ...at, events: [], held: [], saves: [] });
});

test("animSprite 열이 없는 옛 저장: 지금 그림으로 채워 불러온 뒤 애니메이션을 처음부터 다시 돌리지 않는다", () => {
  const def = base(), store = memorySaves();
  def.sprites = { a: { pixels: ["a"], palette: { a: "#f00" } }, b: { pixels: ["a"], palette: { a: "#0f0" } } };
  def.animations = { die: { frames: ["a", "b"], frameMs: 100, loop: false } };
  def.prefabs.hero.sprite = "die";
  const at = tick(def, run(def, createState(def, 3), store, 6), store, ["sa"]);
  const old = JSON.parse(JSON.stringify(stored(store, 1)));
  for (const t of old.state.ecs.tables) delete t.cols.animSprite; // 이 열이 생기기 전의 저장
  const s = readSave(def, old);
  assert.ok(s);
  const hero = (x: State) => entitiesWith(x, "hero")[0];
  assert.equal(hero(step(def, systems, s, [])).animStart, hero(at).animStart, "불러온 뒤 틱이 지나도 animStart 그대로");
});

test("깔린 씬도 함께 저장된다: 일시정지 화면에서 저장하고 불러오면 그 화면과 아래 씬이 그대로다", () => {
  const def = base(), store = memorySaves();
  let s = run(def, createState(def, 1), store, 3);
  s = tick(def, s, store, ["pause"]);
  assert.equal(s.scene, "pause");
  s = tick(def, tick(def, s, store), store, ["sa"]);
  const far = run(def, tick(def, s, store, ["pause"]), store, 3); // 저장 뒤 다른 길로 간다 (pause 를 한 번 더 눌러도 올린 씬엔 scenePop 이 없어 그대로)
  const back = tick(def, far, store, ["la"]);
  assert.equal(back.scene, "pause");
  assert.deepEqual(back.below.map((b) => b.scene), ["play"]);
  assert.deepEqual(back.below[0].ecs, s.below[0].ecs);
  assert.deepEqual(entities(back), entities(s));
});

test("저장되는 것은 씬 전환까지 끝난 상태다: 저장하며 내리면 게임 화면으로 돌아온 판이 담긴다", () => {
  const def = base(), store = memorySaves();
  let s = tick(def, run(def, createState(def, 1), store, 3), store, ["pause"]);
  s = tick(def, tick(def, s, store), store, ["keep"]);
  assert.equal(s.scene, "play");
  const data = stored(store, 1);
  assert.equal(data.state.scene, "play");
  assert.deepEqual(data.state.below, []);
});

test("불러와도 save.vars 변수와 슬롯 요약·눌린 키는 지금 것이 남는다", () => {
  const def = base(), store = memorySaves();
  let s = tick(def, run(def, createState(def, 1), store, 2), store, ["sa"]);
  s = run(def, s, store, 3);
  s = { ...tick(def, s, store, ["sb"]), vars: { ...s.vars, best: 99, name: "b" } };
  const back = tick(def, s, store, ["la", "pause"]);
  assert.equal(back.vars.best, 99); // 남는 변수
  assert.equal(back.vars.name, "a"); // 그 밖의 변수는 저장된 값
  assert.equal(back.vars.play, 3);
  assert.deepEqual(back.saves.map((v) => v?.play), [3, 7]);
  assert.deepEqual(back.held, ["la", "pause"]);
  // 누른 채 넘어온 키는 불러온 판에서 새로 눌린 것이 아니다 (일시정지가 열리지 않는다)
  assert.equal(tick(def, back, store, ["pause"]).scene, "play");
});

test("빈 슬롯·없는 슬롯은 오류다", () => {
  const def = base();
  const s = createState(def, 1);
  assert.throws(() => step(def, systems, s, ["la"]), /load: 슬롯 1 은 비어 있다/);
  // 게임이 진행 저장의 이벤트 이름을 직접 낼 수 없다 (이벤트가 저장소를 움직이므로)
  for (const type of ["save", "load", "loaded"]) assert.throws(() => step(def, { ...systems, slots: system({}, "테스트: 이벤트를 직접 낸다", (ctx) => ctx.emit(type, 1)) }, s, []), /진행 저장이 쓰는 이벤트/);
  // 정의 검증도 그 이름을 내는 시스템 파라미터·버튼을 막는다
  const loud: SystemRegistry = { ...systems, shout: system({ event: emits() }, "테스트: 이벤트를 낸다", (ctx, p) => ctx.emit(p.event)) };
  const withShout = (event: string): GameDef => ({ ...def, scenes: { ...def.scenes, pause: { ...def.scenes!.pause, systems: [{ use: "shout", with: { event } }] } } });
  assert.deepEqual(validateDef(withShout("ping"), loud), []);
  for (const type of ["save", "load", "loaded"]) assert.ok(validateDef(withShout(type), loud).some((e) => e.includes("진행 저장이 쓰는 이벤트")), type);
  const withButton: GameDef = { ...def, scenes: { ...def.scenes, pause: { ...def.scenes!.pause, widgets: [{ button: { text: "x", emit: "save" }, x: 50, y: 50 }], systems: [{ use: "focus", with: { confirm: "keep", event: "pick" } }] } } };
  assert.ok(validateDef(withButton, systems).some((e) => e.includes("진행 저장이 쓰는 이벤트")));
  const bad: SystemRegistry = { ...systems, slots: system({}, "테스트: 없는 슬롯", (ctx) => ctx.save(3)) };
  assert.throws(() => step(def, bad, s, []), /save: 없는 슬롯 3 \(game.json save.slots 는 2\)/);
});

test("저장소에서 사라진 슬롯을 불러오면 판은 그대로 가고 그 슬롯 요약만 빈다", () => {
  const def = base(), store = memorySaves();
  const s = tick(def, createState(def, 1), store, ["sa"]);
  const next = tick(def, s, memorySaves(), ["la"]);
  assert.deepEqual(next.saves, [null, null]);
  assert.equal(next.tick, 2);
  assert.equal(next.vars.play, 2);
});

test("게임이 바뀐 뒤의 옛 저장: 없어진 컴포넌트·필드·변수는 버리고 새것은 기본값, 없어진 프리팹의 엔티티는 뺀다", () => {
  const def = base(), store = memorySaves();
  tick(def, run(def, createState(def, 1), store, 3), store, ["sa"]);
  const data = stored(store, 1);
  const next: GameDef = {
    ...base(),
    vars: { play: 0, best: 0, name: 5, gold: 7 }, // name 은 타입이 바뀌고 gold 가 생겼다
    components: { hero: { hp: 3, mp: 9 } }, // 필드가 생기고 coin 컴포넌트는 없어졌다
    prefabs: { hero: { components: { hero: {} } } },
  };
  next.scenes = { play: { ...def.scenes!.play, systems: [{ use: "move" }] }, pause: { initial: [], systems: [] } };
  const s = readSave(next, data);
  assert.ok(s);
  assert.deepEqual(s.vars, { play: 4, best: 0, name: 5, gold: 7 });
  assert.deepEqual(entities(s).map((e) => [e.prefab, e.components]), [["hero", { hero: { hp: 3, mp: 9 } }]]);
  assert.equal(step(next, systems, s, []).tick, s.tick + 1); // 맞춘 판은 그대로 돈다
});

test("음악 시계도 저장된다: 같은 곡이면 저장한 때의 자리에서 잇고, 곡이 바뀌었거나 깨진 값이면 불러온 틱부터 다시 센다", () => {
  const song = { bpm: 120, voices: [{ wave: "square" as const, notes: "C4" }] };
  const def: GameDef = { ...base(), music: { a: song, b: song }, bgm: "a" };
  const store = memorySaves();
  const at = tick(def, run(def, createState(def, 1), store, 7), store, ["sa"]);
  assert.deepEqual(at.music, { name: "a", start: 0 });
  const data = stored(store, 1);
  assert.deepEqual(readSave(def, data)?.music, { name: "a", start: 0 });
  assert.deepEqual(readSave({ ...def, bgm: "b" }, data)?.music, { name: "b", start: at.tick });
  assert.equal(readSave({ ...def, bgm: undefined }, data)?.music, undefined);
  for (const music of [undefined, 3, { name: "a", start: at.tick + 1 }, { name: "a", start: "0" }]) assert.deepEqual(readSave(def, { ...data, state: { ...data.state, music } })?.music, { name: "a", start: at.tick });
});

test("맞출 수 없는 저장은 빈 슬롯이다: 다른 게임·다른 save.version·없어진 씬·모르는 형식·깨진 값", () => {
  const def = base(), store = memorySaves();
  tick(def, createState(def, 1), store, ["sa"]);
  const data = stored(store, 1);
  assert.ok(saveInfo(def, data));
  assert.equal(saveInfo({ ...def, id: "other" }, data), null);
  assert.equal(saveInfo({ ...def, save: { vars: ["best"], slots: 2, version: 2 } }, data), null);
  assert.equal(saveInfo({ ...def, startScene: "pause", scenes: { pause: def.scenes!.pause } }, data), null);
  assert.equal(saveInfo(def, { ...data, format: SAVE_FORMAT + 1 }), null);
  for (const broken of [undefined, null, 3, "x", [], {}, { ...data, state: null }, { ...data, state: { ...data.state, ecs: { tables: [{ key: "", components: [], ids: [1], cols: {} }] } } }, { ...data, state: { ...data.state, nextId: 1 } }, { ...data, state: { ...data.state, rng: "1" } }, { ...data, state: { ...data.state, camera: { x: 0, y: 0, zoom: 0 } } }, { ...data, state: { ...data.state, ecs: { tables: data.state.ecs.tables.map((t) => ({ ...t, components: [...t.components, ...t.components] })) } } }]) {
    assert.equal(saveInfo(def, broken), null);
    assert.equal(loadState(def, broken, createState(def, 1), 1), undefined);
  }
});

test("옛 형식의 저장은 한 버전씩 올려 읽고, 올릴 길이 없으면 빈 슬롯이다", () => {
  const def = base(), store = memorySaves();
  tick(def, run(def, createState(def, 1), store, 2), store, ["sa"]);
  const data = stored(store, 1);
  const { rng, ...old } = data.state;
  const steps = { [SAVE_FORMAT]: (s: Record<string, unknown>) => ({ ...s, rng: s.dice }) };
  const read = readSave(def, { ...data, state: { ...old, dice: rng } }, steps, SAVE_FORMAT + 1);
  assert.equal(read?.rng, rng);
  assert.equal(readSave(def, data, {}, SAVE_FORMAT + 1), undefined);
  // 형식 1 (stream 이 생기기 전) 의 저장은 그대로 읽힌다
  assert.equal(readSave(def, { ...data, format: 1 })?.rng, rng);
});

test("SAVE_FORMAT 은 State 의 모양이다: State·SceneBelow 의 필드가 바뀌면 SAVE_FORMAT 을 올리고 SAVE_MIGRATIONS·STATE_KEYS·fitState 를 맞춘다", () => {
  // 있을 때만 생기는 필드(music·stream)도 나오도록 곡이 있고 월드 스트리밍을 쓰는 게임으로 본다
  const def: GameDef = { ...base(), music: { a: { bpm: 120, voices: [{ wave: "square", notes: "C4" }] } }, bgm: "a", camera: { follow: "hero" }, stream: { cell: 50, range: 100 } };
  const s = step(def, systems, run(def, createState(def, 1), memorySaves(), 2), ["pause"]);
  assert.deepEqual(Object.keys(s).sort(), [...STATE_KEYS].sort());
  assert.deepEqual(Object.keys(s.below[0]).sort(), [...BELOW_KEYS].sort());
  assert.deepEqual(Object.keys(SAVE_MIGRATIONS).map(Number).sort((a, b) => a - b), Array.from({ length: SAVE_FORMAT - 1 }, (_, i) => i + 1));
});

test("헤드리스·시나리오: 한 판 안에서 저장하고 불러올 수 있고, 같은 입력이면 같은 결과다", () => {
  const def = base();
  const inputs: string[][] = [[], [], ["sa"], [], [], [], ["la"], [], []];
  const a = runHeadless(def, systems, { seed: 5, maxTicks: inputs.length, inputs });
  assert.equal(a.final.vars.play, 5); // 3틱에 저장 → 7틱에 불러와 3 으로 → 두 틱 더
  assert.equal(runHeadless(def, systems, { seed: 5, maxTicks: inputs.length, inputs }).hash, a.hash);
  const s = scenario({ def, systems }, { seed: 5 }).wait(2).tap("sa");
  const fork = s.fork().wait(4).tap("la");
  assert.equal(fork.state.vars.play, 4);
  assert.equal(s.wait(1).state.vars.play, 5); // 갈라진 쪽이 원래 것을 바꾸지 않는다
});

test("리플레이: 시작할 때의 슬롯 요약(slots)이 판에 남아 같은 해시로 재현된다", () => {
  const def = base();
  const slots = [{ play: 40, best: 2, name: "a" }, null];
  let s = createState(def, 9, { best: 2 }, slots);
  assert.deepEqual(s.saves, slots);
  for (let i = 0; i < 5; i++) s = step(def, systems, s, []);
  const round = { build: "dev", seed: 9, saved: { best: 2 }, slots, runs: [[5]] as [number, ...string[]][], hash: hashState(s) };
  assert.equal(hashState(replayRound(def, systems, round)), round.hash);
  // 진행 저장이 생기기 전에 기록한 시작 상태(saves 없음)도 돌아간다
  const { saves: _saves, ...old } = createState({ ...def, save: { vars: ["best"] } }, 9);
  assert.equal(replayRound({ ...def, save: { vars: ["best"] } }, systems, { ...round, start: old as State }).tick, 5);
  assert.ok(validateDef({ ...def, players: { count: 2 }, online: "sa" }, systems).some((e) => e.includes("save.slots 와 함께")));
});

test("행이 번호 순이 아닌 저장은 빈 슬롯이다 (step 이 번호 순에 기대 엔티티를 찾는다)", () => {
  const def = base(), store = memorySaves();
  tick(def, run(def, createState(def, 1), store, 3), store, ["sa"]);
  const data = structuredClone(stored(store, 1));
  const t = data.state.ecs.tables.find((x) => x.ids.length > 1);
  assert.ok(t, "행이 둘 이상인 테이블이 있어야 한다");
  for (const col of [t.ids, ...Object.values(t.cols)]) col.splice(0, 2, col[1], col[0]); // 첫 두 행을 맞바꾼다
  assert.equal(saveInfo(def, data), null);
  assert.equal(loadState(def, data, createState(def, 1), 1), undefined);
});
