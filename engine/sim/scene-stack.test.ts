// 씬 겹치기: ctx.push 로 올리고 ctx.pop 으로 내린다 (아래 씬은 멈춘 채 보존, 화면은 아래부터 덧그린다).
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildFrame } from "./draw.ts";
import { core, entities } from "./ecs.ts";
import { ref, system } from "./params.ts";
import { builtinSystems } from "./systems.ts";
import { validateDef } from "./validate.ts";
import { createState, hashState, sceneBgm, step } from "./world.ts";
import type { GameDef, State, SystemRegistry } from "./types.ts";
import { numVar } from "./vars.ts";

const systems: SystemRegistry = {
  ...builtinSystems,
  count: system({ var: ref("numberVar") }, "테스트: 매 틱 var 를 1 올린다", (ctx, p) => void (ctx.game.vars[p.var] = numVar(ctx.game.vars, p.var) + 1)),
  on: system({ action: ref("action"), do: ref("scene") }, "테스트: action 을 새로 누르면 do 씬으로 goto", (ctx, p) => {
    if (ctx.pressed.has(p.action)) ctx.goto(p.do);
  }),
  winOn: system({ action: ref("action") }, "테스트: action 을 새로 누르면 승리", (ctx, p) => {
    if (ctx.pressed.has(p.action)) ctx.game.status = "won";
  }),
  edges: system({}, "테스트: 새로 누른·뗀 액션을 이벤트로 낸다", (ctx) => {
    for (const a of ctx.pressed) ctx.emit(`down_${a}`);
    for (const a of ctx.released) ctx.emit(`up_${a}`);
  }),
  pushLose: system({ scene: ref("scene") }, "테스트: 올리면서 같은 틱에 패배", (ctx, p) => {
    ctx.push(p.scene);
    ctx.game.status = "lost";
  }),
  popNow: system({}, "테스트: 무조건 내린다", (ctx) => ctx.pop()),
  pushNow: system({ scene: ref("scene") }, "테스트: 무조건 올린다", (ctx, p) => ctx.push(p.scene)),
};

const px = (c: string) => ({ pixels: [c], palette: { [c]: "#fff" } });
const base = (): GameDef => ({
  id: "t",
  title: "t",
  description: "t",
  tickRate: 10,
  world: { width: 400, height: 100, background: "#123" },
  view: { width: 100, height: 100 },
  camera: { follow: "hero" },
  actions: { pause: { keys: ["Escape"] }, bag: { keys: ["i"] }, quit: { keys: ["q"] }, win: { keys: ["w"] }, jump: { keys: [" "] } },
  vars: { play: 0, menu: 0, picked: 0 },
  sprites: { a: px("a"), b: px("b") },
  animations: { run: { frames: ["a", "b"], frameMs: 100 } },
  music: { calm: { bpm: 100, voices: [{ wave: "sine", notes: "C4" }] }, shop: { bpm: 100, voices: [{ wave: "sine", notes: "C4" }] } },
  bgm: "calm",
  components: { hero: {}, card: {} },
  prefabs: { hero: { components: { hero: {} }, sprite: "run", vel: { x: 10 } }, card: { components: { card: {} }, color: "#f00", collider: { w: 20, h: 20 } } },
  initial: [],
  systems: [],
  hud: [{ text: "GAME {play}", x: 0, y: 10 }],
  startScene: "play",
  scenes: {
    play: {
      initial: [{ prefab: "hero", pos: { x: 300, y: 50 } }],
      systems: [{ use: "move" }, { use: "count", with: { var: "play" } }, { use: "scenePush", with: { scene: "pause", action: "pause" } }],
      onWin: "end",
    },
    pause: {
      initial: [{ prefab: "card", pos: { x: 50, y: 50 } }],
      vars: { picked: 7 },
      hud: [{ text: "PAUSED", x: 50, y: 50 }],
      onWin: "end",
      systems: [
        { use: "count", with: { var: "menu" } },
        { use: "scenePop", with: { action: "pause" } },
        { use: "scenePush", with: { scene: "bag", action: "bag" } },
        { use: "on", with: { action: "quit", do: "end" } },
        { use: "winOn", with: { action: "win" } },
      ],
    },
    bag: { initial: [], bgm: "shop", systems: [{ use: "scenePop", with: { action: ["bag", "pause"] } }] },
    end: { initial: [], hud: [], systems: [] },
  },
});

const run = (d: GameDef, s: State, inputs: string[][]) => inputs.reduce((st, i) => step(d, systems, st, i), s);
const hero = (s: State) => entities(s).find((e) => e.prefab === "hero");

test("씬 겹치기: 테스트 정의가 유효하다", () => assert.deepEqual(validateDef(base(), systems), []));

test("씬 겹치기: 올리면 아래 씬은 멈춘 채 남고 올린 씬의 시스템만 돈다, 내리면 멈춘 자리에서 이어 간다", () => {
  const d = base();
  let s = run(d, createState(d, 1), [[], [], ["pause"]]);
  assert.equal(s.scene, "pause");
  assert.deepEqual(s.below.map((b) => b.scene), ["play"]);
  assert.equal(s.sceneTick, 0);
  assert.equal(s.vars.picked, 7, "올린 씬의 vars 덮어쓰기");
  assert.deepEqual(entities(s).map((e) => e.prefab), ["card"], "entities 는 현재(맨 위) 씬 것만");
  assert.deepEqual(s.camera, { x: 0, y: 0, zoom: 1 }, "올린 씬은 자기 카메라");
  assert.ok(!s.events.some((e) => e.type === "scene"), "올리기는 scene 이벤트(화면 전환)를 내지 않는다");
  const frozen = structuredClone(s.below[0]);
  assert.equal(frozen.sceneTick, 3);
  assert.equal(core(frozen.ecs.tables[0]).x[0], 303);

  s = run(d, s, [["pause"], [], []]); // 누른 채 넘어온 pause 는 새로 누른 게 아니다
  assert.equal(s.scene, "pause");
  assert.equal(s.vars.play, 3, "아래 씬의 시스템은 돌지 않는다");
  assert.equal(s.vars.menu, 3);
  assert.deepEqual(s.below[0], frozen, "멈춘 씬은 그대로");

  s = run(d, s, [["pause"]]);
  assert.equal(s.scene, "play");
  assert.deepEqual(s.below, []);
  assert.equal(s.sceneTick, 3, "멈춘 동안은 sceneTick 을 세지 않는다");
  assert.equal(s.vars.picked, 7, "vars 는 씬끼리 함께 쓴다 (올린 씬이 고른 값을 아래 씬이 읽는다)");
  assert.deepEqual(entities(s).map((e) => e.prefab), ["hero"], "올린 씬이 만든 엔티티는 사라진다");
  assert.equal(hero(s)!.pos.x, 303);
  assert.equal(s.camera.x, frozen.camera.x);
  s = run(d, s, [["pause"]]); // 내린 틱에 누르고 있던 키로 바로 다시 올라가지 않는다
  assert.equal(s.scene, "play");
  assert.equal(hero(s)!.pos.x, 304);
  assert.equal(s.vars.play, 4);
});

test("씬 겹치기: 여러 겹을 올리고, 음악은 bgm 을 적은 가장 위 씬의 것", () => {
  const d = base();
  let s = run(d, createState(d, 1), [["pause"]]);
  assert.equal(sceneBgm(d, s), "calm", "올린 씬에 bgm 이 없으면 아래 씬 음악이 이어진다");
  s = run(d, s, [["bag"]]);
  assert.equal(s.scene, "bag");
  assert.deepEqual(s.below.map((b) => b.scene), ["play", "pause"]);
  assert.equal(sceneBgm(d, s), "shop");
  s = run(d, s, [[], ["bag"]]);
  assert.equal(s.scene, "pause");
  assert.deepEqual(entities(s).map((e) => e.prefab), ["card"]);
  assert.equal(sceneBgm(d, s), "calm");
});

test("씬 겹치기: goto 는 깔린 씬을 모두 버리고, 올린 씬에서는 onWin 을 보지 않는다", () => {
  const d = base();
  let s = run(d, createState(d, 1), [["pause"], ["quit"]]);
  assert.equal(s.scene, "end");
  assert.deepEqual(s.below, []);
  assert.ok(s.events.some((e) => e.type === "scene"));

  s = run(d, createState(d, 1), [["pause"], ["win"]]);
  assert.equal(s.scene, "pause", "올린 씬의 onWin 은 따르지 않는다");
  assert.equal(s.status, "won");
});

test("씬 겹치기: 아래가 없는데 내리거나, 열려 있는 씬·없는 씬을 올리면 오류", () => {
  const withPlay = (sys: GameDef["systems"]) => {
    const d = base();
    d.scenes!.play.systems = sys;
    return d;
  };
  let d = withPlay([{ use: "popNow" }]);
  assert.throws(() => step(d, systems, createState(d, 1), []), /pop: 씬 "play" 아래에 깔린 씬이 없다/);
  d = withPlay([{ use: "pushNow", with: { scene: "play" } }]);
  assert.throws(() => step(d, systems, createState(d, 1), []), /push: 씬 "play" 은 이미 열려 있다/);
  d = base();
  d.scenes!.pause.systems = [{ use: "pushNow", with: { scene: "play" } }];
  assert.throws(() => run(d, createState(d, 1), [["pause"], []]), /push: 씬 "play" 은 이미 열려 있다/);
  d = withPlay([{ use: "pushNow", with: { scene: "nope" } }]);
  assert.throws(() => step(d, systems, createState(d, 1), []), /push: 없는 씬 "nope"/);
});

test("씬 겹치기: step 은 입력 State 를 바꾸지 않고, 같은 입력은 같은 해시", () => {
  const d = base();
  const inputs = [[], ["pause"], [], ["bag"], [], ["bag"], [], ["pause"], [], []];
  let s = createState(d, 1);
  for (const i of inputs) {
    const before = structuredClone(s);
    const next = step(d, systems, s, i);
    assert.deepEqual(s, before);
    s = next;
  }
  assert.equal(s.scene, "play");
  assert.equal(hashState(s), hashState(run(d, createState(d, 1), inputs)));
  assert.deepEqual(JSON.parse(JSON.stringify(s)), s, "State 는 JSON 왕복이 된다");
});

test("씬 겹치기: 멈춘 씬의 애니메이션은 멈춘 프레임에 서 있고, 내리면 거기서 이어진다", () => {
  const d = base();
  const sprites = (s: State) => buildFrame(d, s).cmds.flatMap((c) => (c.k === "sprite" && "pixels" in c.sprite ? [c.sprite.pixels[0]] : []));
  let s = run(d, createState(d, 1), [[]]); // tick 1 = 100ms → 프레임 b
  assert.deepEqual(sprites(s), ["b"]);
  s = run(d, s, [["pause"]]); // tick 2 에 멈춤 → 프레임 a
  assert.deepEqual(sprites(s), ["a"]);
  s = run(d, s, [[], [], []]);
  assert.deepEqual(sprites(s), ["a"], "올린 씬이 도는 동안 아래 씬 그림은 그대로");
  s = run(d, s, [["pause"]]);
  assert.equal(s.scene, "play");
  assert.deepEqual(sprites(s), ["a"], "내린 직후는 멈췄던 프레임");
  assert.deepEqual(sprites(run(d, s, [[]])), ["b"]);
});

test("씬 겹치기: 화면은 아래 씬부터 덧그린다 (씬마다 자기 카메라, 올린 씬은 바탕·물려받은 HUD 를 그리지 않는다)", () => {
  const d = base();
  const s = run(d, createState(d, 1), [["pause"]]);
  const cmds = buildFrame(d, s).cmds;
  const kinds = cmds.map((c) => (c.k === "text" ? c.text : c.k === "rect" ? `rect ${c.color}` : c.k));
  assert.deepEqual(kinds, ["rect #123", "sprite", "GAME 1", "rect #f00", "PAUSED"]);
  const heroCmd = cmds[1], card = cmds[3];
  assert.equal(s.below[0].camera.x, 251);
  assert.equal(heroCmd.k === "sprite" && heroCmd.x, 50, "아래 씬은 멈춘 순간의 자기 카메라로 (화면 가운데)");
  assert.equal(card.k === "rect" && card.x, 40, "올린 씬은 자기 카메라(0,0)로");
});

test("씬 겹치기: 멈춘 동안 뗀 키는 내린 뒤 released 가 나고, 누른 채 돌아온 키는 새로 눌린 게 아니다", () => {
  const d = base();
  d.scenes!.play.systems = [{ use: "edges" }, ...d.scenes!.play.systems!];
  const types = (s: State) => s.events.map((e) => e.type);
  let s = run(d, createState(d, 1), [["win"], ["win", "pause"]]); // win 을 누른 채 멈춘다
  assert.equal(s.scene, "pause");
  s = run(d, s, [["jump"], ["jump", "pause"]]); // 멈춘 동안 win 을 떼고 jump 를 누른 채 내린다
  assert.equal(s.scene, "play");
  s = run(d, s, [["jump", "pause"]]);
  assert.deepEqual(types(s), ["up_win"], "win 은 뗀 것으로, 누른 채 돌아온 jump·pause 는 새로 눌린 게 아니다");
  assert.equal(s.scene, "play");
  s = run(d, s, [[]]);
  assert.deepEqual(types(s).sort(), ["up_jump", "up_pause"]);
});

test("씬 겹치기: 승패가 난 틱의 올리기는 버린다 (승패가 사라지지 않는다)", () => {
  const d = base();
  d.scenes!.play.systems = [{ use: "pushLose", with: { scene: "pause" } }];
  d.scenes!.play.onLose = "end";
  const s = step(d, systems, createState(d, 1), []);
  assert.equal(s.scene, "end");
  assert.deepEqual(s.below, []);
});
