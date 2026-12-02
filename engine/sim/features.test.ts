// 엔진 기능 단위 테스트: 씬 전환, tag 여럿·countdown·move 검증, 애니메이션 프레임, 포인터 입력, 저장, 음표 파서, 이벤트 위치.
import assert from "node:assert/strict";
import { test } from "node:test";
import { core, entities } from "./ecs.ts";
import { runHeadless } from "./headless.ts";
import { parseNotes } from "./music.ts";
import { currentSprite } from "./draw.ts";
import { arr, emits, num, ref, system } from "./params.ts";
import { builtinSystems } from "./systems.ts";
import { paramNameErrors, validateDef } from "./validate.ts";
import { createState, parseInput, sceneDef, step, hashState } from "./world.ts";
import type { FrameAnimDef, GameDef, ParticleDef, SpriteDef, SystemRegistry, Vec } from "./types.ts";
import { numVar } from "./vars.ts";

// 테스트 전용 게임 시스템 (게임 규칙은 게임마다 TS 로 쓴다)
const systems = {
  ...builtinSystems,
  scoreTick: system({}, "테스트: 매 틱 score+1, best=max(best,score)", (ctx) => {
    const v = ctx.game.vars;
    v.score = numVar(v, "score") + 1;
    v.best = Math.max(numVar(v, "best"), numVar(v, "score"));
  }),
  touch: system({ tag: ref("component"), event: emits() }, "테스트: tag 엔티티마다 event(a=그 엔티티)", (ctx, p) => {
    for (const { t, row } of ctx.rows(p.tag)) ctx.emit(p.event, t.ids[row]);
  }),
  winAt: system({ var: ref("numberVar"), gte: num() }, "테스트: vars[var] >= gte 이면 승리", (ctx, p) => {
    if (numVar(ctx.game.vars, p.var) >= p.gte) ctx.game.status = "won";
  }),
  mark: system({ event: ref("event"), field: ref("field") }, "테스트: event 의 a 에 field=4", (ctx, p) => {
    for (const ev of ctx.game.events) if (ev.type === p.event && ev.a) ctx.setField(ev.a, p.field, 4);
  }),
  edges: system({}, "테스트: 새로 눌림·뗌 횟수를 vars 에", (ctx) => {
    if (ctx.pressed.has("right")) ctx.game.vars.pressed = numVar(ctx.game.vars, "pressed") + 1;
    if (ctx.released.has("right")) ctx.game.vars.released = numVar(ctx.game.vars, "released") + 1;
  }),
  walk: system({ tag: ref("component") }, "테스트: right 를 누르면 tag 엔티티 vx=50·fsm 상태 run, 아니면 0·idle", (ctx, p) => {
    for (const t of ctx.tables(p.tag)) for (let r = 0; r < t.ids.length; r++) {
      core(t).vx[r] = ctx.input.has("right") ? 50 : 0;
      ctx.setFsm(t.ids[r], ctx.input.has("right") ? "run" : "idle");
    }
  }),
  toPointer: system(
    { tag: ref("component") },
    "테스트: tag 엔티티를 포인터 위치로",
    (ctx, p) => {
      const pt = ctx.pointer;
      for (const { t, row } of ctx.rows(p.tag)) {
        const l = ctx.locate(t.ids[row]);
        if (pt && l) [core(l.t).x[l.row], core(l.t).y[l.row]] = [pt.x, pt.y];
      }
    },
    { pointer: true },
  ),
};

const px = (c: string) => ({ pixels: [c], palette: { a: "#f00", b: "#0f0", c: "#00f" } });

const base = (): GameDef => ({
  id: "t",
  title: "t",
  description: "t",
  tickRate: 10,
  world: { width: 100, height: 100, background: "#000" },
  actions: { start: { keys: ["Enter"] }, right: { keys: ["ArrowRight"] }, steer: { keys: [], mouse: ["left"] } },
  vars: { score: 0, best: 0, time: 5 },
  save: { vars: ["best"] },
  pointer: true,
  sprites: { a: px("a"), b: px("b"), c: px("c") },
  animations: { run: { frames: ["a", "b", "c"], frameMs: 200 }, once: { frames: ["a", "b"], frameMs: 100, loop: false }, beat: { frames: ["a", "b", "c"], frameMs: [100, 300, 200] } },
  components: { hero: {} },
  prefabs: { hero: { components: { hero: {} }, sprite: "a" } },
  initial: [{ prefab: "hero", pos: { x: 50, y: 50 } }],
  systems: [
    { use: "toPointer", with: { tag: "hero" } },
    { use: "walk", with: { tag: "hero" } },
    { use: "move" },
    { use: "animate", with: { tag: "hero", state: "fsm.state", pictures: { idle: "a", run: "run" } } },
    { use: "scoreTick" },
    { use: "winAt", with: { var: "score", gte: 3 } },
  ],
  startScene: "menu",
  scenes: {
    menu: { initial: [], systems: [{ use: "sceneChange", with: { action: "start", scene: "play", afterTicks: 2 } }] },
    play: { vars: { score: 0 }, onWin: "end" },
    end: { initial: [], systems: [{ use: "sceneChange", with: { afterTicks: 3, scene: "menu" } }] },
  },
});

test("기능 테스트용 정의가 유효하다", () => assert.deepEqual(validateDef(base(), systems), []));

test("검증: 없는 씬/애니메이션 프레임/패드 버튼을 잡는다", () => {
  const d = base();
  d.scenes!.menu.onWin = "nope";
  (d.animations!.run as FrameAnimDef).frames.push("zzz");
  d.actions.start.pad = ["Q"];
  d.scenes!.menu.readyTicks = 1.5;
  const errs = validateDef(d, systems).join("\n");
  assert.match(errs, /readyTicks: 0 이상 정수 \(1\.5\)/);
  assert.match(errs, /onWin: 없는 씬 "nope"/);
  assert.match(errs, /없는 스프라이트 "zzz"/);
  assert.match(errs, /없는 버튼 "Q"/);
});

test("검증: 벡터 그림은 size+shapes, 모양마다 line 또는 circle 하나", () => {
  const d = base();
  d.sprites!.v = { size: { x: 8, y: 8 }, shapes: [{ line: [0, 0, 1], color: "#fff" }, { line: [0, 0, 1, 1], circle: [1, 1, 1], color: "#fff" }, { circle: [1, 1, 0], color: "#fff" }] };
  d.sprites!.w = { size: { x: 0, y: 8 }, shapes: [] };
  d.sprites!.p = { size: { x: 8, y: 8 }, shapes: [{ poly: [0, 0, 8, 0], color: "#fff" }, { poly: [0, 0, 8, 0, 8, 8], color: "#fff", width: 2 }, { line: [0, 0, 8, 8], color: "#fff", color2: "#000" }, { poly: [0, 0, 8, 0, 8, 8], color: "#fff", color2: "#000" }, { poly: [0, 0, 8, 0, 4, 4, 8, 8, 0, 8, 4, 4], color: "#fff" }, { poly: [0, 0, 0, 0, 8, 0, 8, 8, 0, 0], color: "#fff" }] };
  const errs = validateDef(d, systems).join("\n");
  assert.match(errs, /shapes\[0\]\.line: \[x1,y1,x2,y2,...\] 점 2개 이상/);
  assert.match(errs, /shapes\[1\]: line·circle·poly 중 하나만/);
  assert.match(errs, /shapes\[2\]\.circle: \[cx,cy,r\]/);
  assert.match(errs, /sprites\.w: 벡터 그림은 size\(양수\)/);
  assert.match(errs, /sprites\.p\.shapes\[0\]\.poly: \[x1,y1,x2,y2,...\] 점 3개 이상/);
  assert.match(errs, /sprites\.p\.shapes\[1\]\.poly: .*width·closed 없음/);
  assert.match(errs, /sprites\.p\.shapes\[2\]\.color2: poly 와 함께만/);
  assert.match(errs, /sprites\.p\.shapes\[4\]\.poly: 이어지지 않은 두 점이 같은 자리/);
  assert.doesNotMatch(errs, /sprites\.p\.shapes\[5\]/, "이어서 겹친 점(처음·끝 포함)은 괜찮다");
  assert.doesNotMatch(errs, /sprites\.p\.shapes\[3\]/);
});

test("검증: PNG 조각 그림은 있는 이미지의 안쪽 frame 정수 4개", () => {
  const d = base();
  d.images = { sheet: { src: "data:image/png;base64,AAAA", width: 32, height: 16 } };
  d.sprites!.ok = { image: "sheet", frame: [16, 0, 16, 16] };
  d.sprites!.soft = { image: "sheet", frame: [0, 0, 16, 16], smooth: true };
  assert.deepEqual(validateDef(d, systems), []);
  d.sprites!.out = { image: "sheet", frame: [24, 0, 16, 16] };
  d.sprites!.typo = JSON.parse('{ "image": "sheet", "frame": [0, 0, 16, 16], "smooth": "false" }') as SpriteDef; // 글자 "false" 는 참으로 읽힌다 (손으로 쓴 JSON)
  d.sprites!.zero = { image: "sheet", frame: [0, 0, 0, 16] };
  d.sprites!.half = { image: "sheet", frame: [0.5, 0, 8, 8] };
  d.sprites!.none = { image: "nope", frame: [0, 0, 8, 8] };
  d.images.bad = { src: "http://example.com/a.png", width: 8, height: 8 };
  d.sprites!.stray = Object.assign({ pixels: ["a"], palette: { a: "#fff" } }, { frame: [0, 0, 8, 8] }); // image 없는 frame
  d.sprites!.crisp = Object.assign({ pixels: ["a"], palette: { a: "#fff" } }, { smooth: true }); // 픽셀아트는 늘 선명
  const errs = validateDef(d, systems).join("\n");
  assert.match(errs, /sprites\.out\.frame: 이미지 "sheet" \(32×16\) 밖으로 나간다/);
  assert.match(errs, /sprites\.zero\.frame: \[x, y, w, h\] 정수/);
  assert.match(errs, /sprites\.half\.frame: \[x, y, w, h\] 정수/);
  assert.match(errs, /sprites\.none\.image: 없는 이미지 "nope"/);
  assert.match(errs, /images\.bad: 조립이/);
  assert.match(errs, /sprites\.stray\.frame: image 와 함께만 쓴다/);
  assert.match(errs, /sprites\.crisp\.smooth: image 와 함께만 쓴다/);
  assert.doesNotMatch(errs, /sprites\.soft/);
  assert.match(errs, /sprites\.typo\.smooth: true·false/);
});

test("검증기: look.blend·파티클 blend 는 normal·add·multiply·screen 중 하나", () => {
  const d = base();
  d.prefabs.glow = { components: { look: { blend: "add" } } };
  assert.deepEqual(validateDef(d, systems), []);
  d.prefabs.bad = { components: { look: { blend: "lighten" } } };
  d.particles = { spark: { count: 1, speed: [1, 2], lifespan: 1, colors: ["#fff"], blend: "add" }, haze: JSON.parse('{ "count": 1, "speed": [1, 2], "lifespan": 1, "colors": ["#fff"], "blend": "lighten" }') as ParticleDef };
  const errs = validateDef(d, systems).join("\n");
  assert.match(errs, /prefabs\.bad\.components\.look\.blend: normal·add·multiply·screen 중 하나 \("lighten"\)/);
  assert.match(errs, /particles\.haze\.blend: normal·add·multiply·screen 중 하나 \("lighten"\)/);
  assert.doesNotMatch(errs, /particles\.spark/);
});

test("검증: circle collider 는 w = h (extends 로 합친 값으로)", () => {
  const d = base();
  d.prefabs.ball = { collider: { shape: "circle", w: 6, h: 8 } };
  d.prefabs.round = { collider: { shape: "circle", w: 6, h: 6 } };
  d.prefabs.wide = { extends: "round", collider: { w: 10 } };
  const errs = validateDef(d, systems).join("\n");
  assert.match(errs, /prefabs\.ball\.collider: circle 은 w = h = 지름/);
  assert.match(errs, /prefabs\.wide\.collider: circle 은 w = h = 지름/);
  assert.doesNotMatch(errs, /prefabs\.round\./);
});

test("검증: 시스템 파라미터를 정의(params.ts)대로 검사한다", () => {
  const d = base();
  d.systems = [
    { use: "outside", with: { tagg: "hero" } }, // 오타 + 필수 누락
    { use: "move", with: { tag: 3 } }, // 타입
    { use: "animate", with: { tag: "hero", state: "fsm.state", pictures: { idle: "nope" } } }, // 없는 스프라이트
    { use: "winAt", with: { var: "scor", gte: 1 } },
    { use: "mark", with: { event: "boom", field: "hero.x" } },
    { use: "sceneChange", with: { action: ["start", "jmp"], scene: "play" } },
    { use: "outside", with: { tag: "hero", bounds: "c" } },
  ];
  const errs = validateDef(d, systems).join("\n");
  assert.match(errs, /systems\[0\]\.with\.tag: 필수 파라미터/);
  assert.match(errs, /systems\[0\]\.with\.tagg: 모르는 파라미터 \(가능: tag, sides, margin, bounds, event, destroy\)/);
  assert.match(errs, /systems\[1\]\.with\.tag: component 또는 component\[\] 이어야 함/);
  assert.match(errs, /systems\[2\]\.with\.pictures\.idle: 없는 스프라이트\/애니메이션 "nope"/);
  assert.match(errs, /systems\[3\]\.with\.var: 숫자 vars 가 아님 \(없는 변수이거나 처음 값이 number 가 아님\) "scor"/);
  assert.match(errs, /systems\[4\]\.with\.field: 없는 컴포넌트 필드.*"hero\.x"/);
  assert.match(errs, /systems\[4\]\.with\.event: "boom" 를 발생시키는 시스템이 없음/);
  assert.match(errs, /systems\[5\]\.with\.action\[1\]: 없는 액션 "jmp"/);
  assert.match(errs, /systems\[6\]\.with\.bounds: .* 중 하나여야 함 \(실제 "c"\)/);
});

test("시스템 파라미터 기본값이 run 에 채워진다 (outside margin=32)", () => {
  const d = base();
  delete d.scenes;
  delete d.startScene;
  d.initial = [{ prefab: "hero", pos: { x: -31, y: 50 } }];
  d.systems = [{ use: "outside", with: { tag: "hero", destroy: true } }];
  let s = step(d, systems, createState(d, 1), []);
  assert.equal(entities(s).length, 1);
  d.systems[0].with!.margin = 10; // 정의를 제자리에서 고쳐도 다음 스텝에 반영된다
  s = step(d, systems, s, []);
  assert.equal(entities(s).length, 0);
});

test("tag 파라미터: 여럿이면 그중 하나라도 가진 엔티티를, 둘 다 가져도 한 번만", () => {
  const d = base();
  delete d.scenes;
  delete d.startScene;
  d.components = { hero: {}, foe: {} };
  d.prefabs = { hero: { components: { hero: {} } }, foe: { components: { foe: {} } }, both: { components: { hero: {}, foe: {} } }, other: {} };
  d.initial = ["hero", "foe", "both", "other"].map((prefab) => ({ prefab, pos: { x: 50, y: 50 } }));
  d.systems = [{ use: "gravity", with: { tag: ["hero", "foe"], g: 10 } }];
  assert.deepEqual(validateDef(d, systems), []);
  const s = step(d, systems, createState(d, 1), []);
  assert.deepEqual(entities(s).map((e) => e.vel.y), [1, 1, 1, 0]);
});

test("countdown: 필드 배열은 각 필드를 가진 모든 엔티티, tag 는 그중 일부만", () => {
  const d = base();
  delete d.scenes;
  delete d.startScene;
  d.components = { hero: {}, fuse: { ticks: 0 }, buff: { left: 0 } };
  d.prefabs = { a: { components: { fuse: { ticks: 5 }, buff: { left: 5 } } }, b: { components: { hero: {}, fuse: { ticks: 5 } } } };
  d.initial = [{ prefab: "a", pos: { x: 50, y: 50 } }, { prefab: "b", pos: { x: 50, y: 50 } }];
  const ticks = (sys: GameDef["systems"]) => {
    d.systems = sys;
    assert.deepEqual(validateDef(d, systems), []);
    return entities(step(d, systems, createState(d, 1), [])).map((e) => [e.components.fuse.ticks, e.components.buff?.left]);
  };
  assert.deepEqual(ticks([{ use: "countdown", with: { field: ["fuse.ticks", "buff.left"] } }]), [[4, 4], [4, undefined]]);
  assert.deepEqual(ticks([{ use: "countdown", with: { field: "fuse.ticks", tag: "hero" } }]), [[5, 5], [4, undefined]]);
  d.systems = [{ use: "countdown", with: { field: ["fuse.ticks", "buff.left"] } }, { use: "countdown", with: { field: "fuse.ticks", tag: "hero" } }];
  assert.match(validateDef(d, systems).join("\n"), /systems\[1\]: countdown 이 fuse\.ticks 를 두 번 줄인다/);
});

test("검증: 한 엔티티를 move 와 moveAndCollide 가 둘 다 움직이면 거부한다", () => {
  const d = base();
  delete d.scenes;
  delete d.startScene;
  d.components = { hero: {}, foe: {} };
  d.prefabs = { hero: { components: { hero: {} } }, foe: { components: { foe: {} } } };
  d.systems = [{ use: "moveAndCollide", with: { tag: "hero" } }, { use: "move", with: { tag: "foe" } }];
  assert.deepEqual(validateDef(d, systems), []);
  d.systems[1] = { use: "move" };
  assert.match(validateDef(d, systems).join("\n"), /systems\[1\]: tag 없는 move 는 모든 엔티티를 움직이는데 moveAndCollide/);
  d.systems[1] = { use: "move", with: { tag: ["foe", "hero"] } };
  assert.match(validateDef(d, systems).join("\n"), /systems\[1\]: 프리팹 hero 를 move 와 moveAndCollide 가 둘 다 움직인다/);
});

test("clampToWorld: sides 만 가두고, bounce 면 안쪽으로 튕기며 event", () => {
  const d = base();
  delete d.scenes;
  delete d.startScene;
  d.prefabs.hero.collider = { w: 10, h: 10 };
  d.initial = [{ prefab: "hero", pos: { x: 2, y: 2 } }, { prefab: "hero", pos: { x: 50, y: 99 } }];
  d.systems = [{ use: "clampToWorld", with: { tag: "hero", sides: ["left", "right", "top"], bounce: true, event: "wall" } }];
  assert.deepEqual(validateDef(d, systems), []);
  const s0 = createState(d, 1);
  for (const t of s0.ecs.tables) for (let r = 0; r < t.ids.length; r++) [core(t).vx[r], core(t).vy[r]] = [-30, -40];
  const s = step(d, systems, s0, []);
  const [a, b] = entities(s);
  assert.deepEqual([a.pos, a.vel], [{ x: 5, y: 5 }, { x: 30, y: 40 }]);
  assert.deepEqual([b.pos, b.vel], [{ x: 50, y: 99 }, { x: -30, y: -40 }], "아래쪽은 열려 있다");
  assert.deepEqual(s.events.filter((e) => e.type === "wall").map((e) => e.a), [a.id]);
});

test("ctx.events: 고른 종류만 난 순서대로, spawn at: 그 엔티티 자리·방향에", () => {
  const d = base();
  delete d.scenes;
  delete d.startScene;
  d.prefabs.hero.facing = -1;
  d.prefabs.puff = { components: {} };
  d.initial = [{ prefab: "hero", pos: { x: 30, y: 40 } }];
  let seen: string[] = [];
  const sys = {
    ...systems,
    fire: system({}, "테스트", (ctx) => ["b", "a", "c", "b"].forEach((t) => ctx.emit(t))),
    read: system({}, "테스트", (ctx) => {
      seen = ctx.events("b", "c").map((e) => e.type);
      for (const { t, row } of ctx.rows("hero")) {
        ctx.spawn("puff", { at: t.ids[row] });
        ctx.spawn("puff", { at: t.ids[row], pos: { y: 0 }, facing: 1 });
      }
    }),
  };
  d.systems = [{ use: "fire" }, { use: "read" }];
  const s = step(d, sys, createState(d, 1), []);
  assert.deepEqual(seen, ["b", "c", "b"]);
  const puffs = entities(s).filter((e) => e.prefab === "puff");
  assert.deepEqual(puffs.map((e) => [e.pos, e.facing]), [[{ x: 30, y: 40 }, -1], [{ x: 30, y: 0 }, 1]]);
  const late = { ...sys, read: system({}, "테스트", (ctx) => ctx.rows("hero").forEach(({ t, row }) => (ctx.destroy(t.ids[row]), ctx.spawn("puff", { at: t.ids[row] })))) };
  assert.throws(() => step(d, late, createState(d, 1), []), /at 엔티티 .* 가 없다/, "지운 뒤 at 은 조용히 엉뚱한 자리에 만들지 않는다");
});

test("ctx.spawn: 애니메이션 그림은 태어난 틱부터 재생한다 (한 번만 도는 효과가 마지막 칸으로 나오지 않게)", () => {
  const d = base();
  delete d.scenes;
  delete d.startScene;
  d.tickRate = 10; // 한 틱 100ms
  d.sprites = { ...d.sprites, f0: { pixels: ["a"], palette: { a: "#f00" } }, f1: { pixels: ["a"], palette: { a: "#0f0" } } };
  d.animations = { ...d.animations, burst: { frames: ["f0", "f1"], frameMs: 100, loop: false } };
  d.prefabs.burst = { components: {}, sprite: "burst" };
  d.initial = [];
  const sys = { ...systems, pop: system({}, "테스트", (ctx) => void (ctx.game.sceneTick === 5 && ctx.spawn("burst", { pos: { x: 1, y: 1 } }))) };
  d.systems = [{ use: "pop" }];
  let s = createState(d, 1);
  for (let i = 0; i < 6; i++) s = step(d, sys, s, []);
  const b = entities(s).find((e) => e.prefab === "burst");
  assert.ok(b);
  assert.equal(b.animStart, 5);
  assert.equal(currentSprite(d, "burst", b.animStart ?? null, 5), d.sprites.f0, "태어난 틱에는 첫 칸");
  assert.equal(currentSprite(d, "burst", b.animStart ?? null, 6), d.sprites.f1);
});

test("애니메이션 시계: 그림을 바꾼 시스템이 무엇이든 바뀐 틱부터, 한 틱에 두 시스템이 덮어써도 매 틱 다시 시작하지 않는다", () => {
  const d = base();
  delete d.scenes;
  delete d.startScene;
  d.sprites = { ...d.sprites, f0: { pixels: ["a"], palette: { a: "#f00" } }, f1: { pixels: ["a"], palette: { a: "#0f0" } } };
  d.animations = { ...d.animations, base: { frames: ["f0", "f1"], frameMs: 100 }, aim: { frames: ["f0", "f1"], frameMs: 100 } };
  d.prefabs.man = { components: {}, sprite: "base" };
  d.initial = [{ prefab: "man", pos: { x: 1, y: 1 } }];
  // animate 처럼 매 틱 기본 그림을 쓰고, 뒤의 자세 시스템이 sceneTick 3 부터 다른 그림으로 덮는다 (Iron Lizard 의 pose)
  const paint = (pic: (tick: number) => string | undefined) =>
    system({}, "테스트", (ctx) => {
      const name = pic(ctx.game.sceneTick);
      if (name) for (const t of ctx.tables()) for (let r = 0; r < t.ids.length; r++) core(t).sprite[r] = name;
    });
  const sys = { ...systems, basePic: paint(() => "base"), posePic: paint((k) => (k >= 3 ? "aim" : undefined)) };
  d.systems = [{ use: "basePic" }, { use: "posePic" }];
  let s = createState(d, 1);
  const starts: (number | undefined)[] = [];
  for (let i = 0; i < 7; i++) {
    s = step(d, sys, s, []);
    starts.push(entities(s)[0].animStart);
  }
  assert.deepEqual(starts, [0, 0, 0, 3, 3, 3, 3], "base 는 첫 틱부터, aim 은 바뀐 틱(3)부터 이어 돈다");
});

test("outside bounds: view 면 카메라 화면(state.camera) 밖에서 지운다", () => {
  const d = base();
  delete d.scenes;
  delete d.startScene;
  d.world = { width: 1000, height: 100, background: "#000" };
  d.view = { width: 200, height: 100 };
  d.components = { ...d.components, cam: {}, rock: {} };
  d.prefabs.cam = { components: { cam: {} }, collider: { w: 2, h: 2 } };
  d.prefabs.rock = { components: { rock: {} }, collider: { w: 2, h: 2 } };
  d.camera = { follow: "cam" };
  // 카메라는 x 500 중심 → 화면 [400, 600]. 380·620 은 margin 10 밖, 405·595 는 안
  d.initial = [{ prefab: "cam", pos: { x: 500, y: 50 } }, ...[380, 405, 595, 620].map((x) => ({ prefab: "rock", pos: { x, y: 50 } }))];
  d.systems = [{ use: "outside", with: { tag: "rock", margin: 10, bounds: "view", destroy: true } }];
  assert.deepEqual(validateDef(d, systems), []);
  const s = step(d, systems, createState(d, 1), []);
  assert.deepEqual(entities(s).filter((e) => "rock" in e.components).map((e) => e.pos.x), [405, 595]);
  d.systems = [{ use: "outside", with: { tag: "rock", margin: 10, destroy: true } }];
  assert.equal(entities(step(d, systems, createState(d, 1), [])).length, 5, "기본(world)은 월드 안이면 남긴다");
});

test("검증: 컴포넌트 선언·프리팹 값·필드 참조를 검사한다", () => {
  const d = base();
  d.components = { hero: {}, health: { hp: 3 }, blink: {} };
  d.prefabs.hero.components = { hero: {}, health: { hp: "lots", mana: 1 }, shield: {} };
  d.prefabs.hero.facing = 2;
  d.systems = [
    { use: "move", with: { tag: "heros" } },
    { use: "countdown", with: { tag: "hero", field: "health.hpp" } },
  ];
  const errs = validateDef(d, systems).join("\n");
  assert.match(errs, /components\.blink: 빌트인 컴포넌트 이름과 겹침/);
  assert.match(errs, /prefabs\.hero\.components\.health\.hp: number 이어야 함/);
  assert.match(errs, /prefabs\.hero\.components\.health\.mana: 없는 필드 \(가능: hp\)/);
  assert.match(errs, /prefabs\.hero\.components\.shield: 선언되지 않은 컴포넌트/);
  assert.match(errs, /prefabs\.hero\.facing: 1 또는 -1/);
  assert.match(errs, /systems\[0\]\.with\.tag: 어떤 프리팹에도 없는 컴포넌트 "heros"/);
  assert.match(errs, /systems\[1\]\.with\.field: 숫자 컴포넌트 필드가 아님.*"health\.hpp"/);
});

test("검증: 예약어 이름, 객체가 아닌 컴포넌트 값, 숫자가 아닌 countdown 필드를 거부한다", () => {
  const d = base();
  d.components = { hero: {}, constructor: {}, label: { on: true }, bad: true as unknown as Record<string, number> };
  d.prefabs.hero.components = { hero: {}, label: 5 as unknown as Record<string, number> };
  d.systems = [{ use: "countdown", with: { tag: "hero", field: "label.on" } }];
  const errs = validateDef(d, systems).join("\n");
  assert.match(errs, /components\.constructor: 쓸 수 없는 이름/);
  assert.match(errs, /components\.bad: \{ 필드: 기본값 \} 객체여야 함/);
  assert.match(errs, /prefabs\.hero\.components\.label: 객체여야 함/);
  assert.match(errs, /systems\[0\]\.with\.field: 숫자 컴포넌트 필드가 아님.*"label\.on"/);
});

test("컴포넌트: 프리팹 값이 기본값을 덮어쓰고, ctx.setField 는 없는 컴포넌트를 기본값으로 붙인다", () => {
  const d = base();
  delete d.scenes;
  delete d.startScene;
  d.components = { hero: {}, health: { hp: 3, armor: 1 } };
  d.prefabs.hero.components = { hero: {}, health: { hp: 5 } };
  d.initial.push({ prefab: "hero", pos: { x: 50, y: 50 } });
  d.systems = [
    { use: "touch", with: { tag: "hero", event: "touch" } },
    { use: "mark", with: { event: "touch", field: "blink.ticks" } },
  ];
  const s = createState(d, 1);
  assert.deepEqual(entities(s)[0].components, { hero: {}, health: { hp: 5, armor: 1 } });
  assert.deepEqual(validateDef(d, systems), []);
  assert.deepEqual(entities(step(d, systems, s, []))[0].components.blink, { ticks: 4 });
});

test("검증: Object.prototype 이름(constructor 등)을 파라미터·시스템 이름으로 받지 않는다", () => {
  const d = base();
  d.systems = [{ use: "move", with: { constructor: 5 } }, { use: "toString" }];
  const errs = validateDef(d, systems).join("\n");
  assert.match(errs, /with\.constructor: 모르는 파라미터/);
  assert.match(errs, /systems\[1\]\.use: 없는 시스템 "toString"/);
});

test("씬: 메뉴 → 플레이 → (승리) 엔딩 → 메뉴", () => {
  const d = base();
  let s = createState(d, 1);
  assert.equal(s.scene, "menu");
  assert.equal(entities(s).length, 0);
  s = step(d, systems, s, ["start"]); // afterTicks 전이라 무시
  assert.equal(s.scene, "menu");
  s = step(d, systems, s, []);
  s = step(d, systems, s, ["start"]);
  assert.equal(s.scene, "play");
  assert.equal(s.sceneTick, 0);
  assert.equal(entities(s).length, 1);
  assert.ok(s.events.some((e) => e.type === "scene"));
  for (let i = 0; i < 3; i++) s = step(d, systems, s, []);
  assert.equal(s.scene, "end", "승리 + onWin 으로 엔딩 씬");
  assert.equal(s.status, "playing");
  for (let i = 0; i < 3; i++) s = step(d, systems, s, []);
  assert.equal(s.scene, "end", "아직 3틱이 안 지남");
  s = step(d, systems, s, []);
  assert.equal(s.scene, "menu");
});

test("씬: 유효 정의는 씬 값을 덮어쓴다", () => {
  const d = base();
  assert.equal(sceneDef(d, "menu").initial.length, 0);
  assert.equal(sceneDef(d, "play").initial.length, 1);
  assert.equal(sceneDef(d, "nope"), d);
});

test("애니메이션: animate 가 sprite 를 바꾸고 프레임은 틱으로 결정", () => {
  const d = { ...base(), scenes: undefined, startScene: undefined };
  let s = createState(d, 1);
  s = step(d, systems, s, ["right"]);
  const e = entities(s)[0];
  assert.equal(e.sprite, "run");
  assert.equal(e.components.fsm.state, "run");
  const start = Number(e.animStart);
  // 프레임당 200ms, tickRate 10 → 2틱마다 다음 프레임
  assert.equal(currentSprite(d, "run", start, start), d.sprites!.a);
  assert.equal(currentSprite(d, "run", start, start + 2), d.sprites!.b);
  assert.equal(currentSprite(d, "run", start, start + 4), d.sprites!.c);
  assert.equal(currentSprite(d, "run", start, start + 6), d.sprites!.a, "루프");
  assert.equal(currentSprite(d, "once", start, start + 100), d.sprites!.b, "loop:false 는 마지막 프레임에서 멈춤");
  // 프레임마다 다른 길이 [100, 300, 200]ms = 1틱·3틱·2틱, 6틱마다 되풀이
  assert.deepEqual([0, 1, 3, 4, 5, 6, 7].map((t) => currentSprite(d, "beat", start, start + t)), ["a", "b", "b", "c", "c", "a", "b"].map((k) => d.sprites![k]));
  d.animations!.beat.loop = false;
  assert.equal(currentSprite(d, "beat", start, start + 60), d.sprites!.c, "프레임별 길이도 loop:false 면 마지막에서 멈춤");
  (d.animations!.beat as FrameAnimDef).frameMs = [100, 300];
  const rejected = () => validateDef(d, systems).some((e) => e.includes("animations.beat") && e.includes("frameMs"));
  assert.ok(rejected(), "길이가 frames 와 다르면 거부");
  for (const bad of [0, -1, Infinity, [100, 0, 200]]) {
    (d.animations!.beat as FrameAnimDef).frameMs = bad;
    assert.ok(rejected(), `frameMs ${JSON.stringify(bad)} 는 거부`);
  }
  (d.animations!.beat as FrameAnimDef).frameMs = [100, 300, 200];
  assert.ok(!rejected());
});

test("포인터: '@x,y' 토큰은 ctx.pointer 가 되고 액션이 아니다", () => {
  assert.deepEqual(parseInput(["steer", "@30,40"])[0], { actions: new Set(["steer"]), pointer: { x: 30, y: 40 }, stick: undefined, mouseLook: undefined });
  const d = { ...base(), scenes: undefined, startScene: undefined };
  let s = createState(d, 1);
  s = step(d, systems, s, ["@30,10"]);
  assert.deepEqual(entities(s)[0].pos, { x: 30, y: 10 });
  assert.match(validateDef({ ...d, pointer: undefined }, systems).join("\n"), /systems\[0\]: toPointer 는 game.json\(또는 이 씬\)에 "pointer": true 필요/);
});

test("스틱: '~x,y' 토큰은 ctx.stick(길이 0~1, 넘으면 1 로 묶음)이 되고 액션이 아니다", () => {
  assert.deepEqual(parseInput(["left", "~-60,80"])[0], { actions: new Set(["left"]), pointer: undefined, stick: { x: -0.6, y: 0.8 }, mouseLook: undefined });
  const far = parseInput(["~300,400"])[0].stick!;
  assert.ok(Math.abs(far.x - 0.6) < 1e-9 && Math.abs(far.y - 0.8) < 1e-9, `끝을 넘으면 길이 1: ${JSON.stringify(far)}`);
  for (const bad of ["~x,1", "~,", "~0,0", "~0.5,0", "~5,5,9"]) assert.equal(parseInput([bad])[0].stick, undefined, `정수 둘이 아니거나 0,0 인 토큰은 무시: ${bad}`);
  assert.match(validateDef({ ...base(), actions: { ...base().actions, "~go": { keys: [] } } }, systems).join("\n"), /actions\.~go: "@"·"~"·"\^" 로 시작하는 이름은/);
});

test("마우스 시점: '^x,y' 토큰은 mouseLook 게임에서만 ctx.mouseLook(민 화면 px)이 되고 액션이 아니다", () => {
  assert.deepEqual(parseInput(["fire", "^-12,5"])[0], { actions: new Set(["fire"]), pointer: undefined, stick: undefined, mouseLook: { x: -12, y: 5 } });
  for (const bad of ["^x,1", "^,", "^0,0", "^1.5,0", "^5,5,9"]) assert.equal(parseInput([bad])[0].mouseLook, undefined, `정수 둘이 아니거나 0,0 인 토큰은 무시: ${bad}`);
  assert.deepEqual(parseInput(["2:^3,4"], 2)[1].mouseLook, { x: 3, y: 4 }, "2번 플레이어의 것");
  const seen: (Vec | undefined)[] = [];
  const look: SystemRegistry = { look: system({}, "본 값을 적는다", (ctx) => void seen.push(ctx.mouseLook, ctx.player(1).mouseLook)) };
  const d = { ...base(), scenes: undefined, startScene: undefined, systems: [{ use: "look" }] };
  step({ ...d, mouseLook: true }, look, createState(d, 1), ["^7,-2"]);
  step(d, look, createState(d, 1), ["^7,-2"]);
  assert.deepEqual(seen, [{ x: 7, y: -2 }, { x: 7, y: -2 }, undefined, undefined], "mouseLook 이 없는 게임에는 들어가지 않는다");
  assert.match(validateDef({ ...base(), actions: { ...base().actions, "^go": { keys: [] } } }, systems).join("\n"), /actions\.\^go/);
});

test("마우스 시점과 포인터는 함께 켜면 검증기가 막는다", () => {
  const errs = validateDef({ ...base(), mouseLook: true, pointer: true }, systems);
  assert.ok(errs.some((e) => e.includes("mouseLook")), errs.join("\n"));
});

test("씬마다 마우스 쓰는 법: mouseLook 게임의 메뉴 씬은 mouseLook false + pointer true 로 ctx.pointer 를 받고 ctx.mouseLook 은 받지 않는다. 한 씬에 둘 다 켜면 막는다", () => {
  const seen: unknown[] = [];
  const look: SystemRegistry = { look: system({}, "본 값을 적는다", (ctx) => void seen.push(ctx.mouseLook, ctx.pointer)) };
  const d: GameDef = { ...base(), mouseLook: true, pointer: false, startScene: "menu", scenes: { menu: { mouseLook: false, pointer: true, systems: [{ use: "look" }] } }, systems: [{ use: "look" }] };
  assert.deepEqual(validateDef(d, look).filter((e) => e.includes("mouseLook")), []);
  step(d, look, createState(d, 1), ["^7,-2", "@10,20"]);
  assert.deepEqual(seen, [undefined, { x: 10, y: 20 }], "메뉴 씬에서는 포인터만");
  const both: GameDef = { ...d, scenes: { menu: { pointer: true } } };
  assert.ok(validateDef(both, look).some((e) => e.includes("scenes.menu") && e.includes("mouseLook")), "게임의 mouseLook 을 이어받은 씬에 pointer 만 켜면 막는다");
});

test("저장: saved 값으로 시작하고 리플레이에 기록된다", () => {
  const d = { ...base(), scenes: undefined, startScene: undefined };
  assert.equal(createState(d, 1, { best: 42, score: 999 }).vars.best, 42);
  assert.equal(createState(d, 1, { score: 999 }).vars.score, 0, "save.vars 에 없는 변수는 무시");
  const r = runHeadless(d, systems, { seed: 1, maxTicks: 10, saved: { best: 42 } });
  assert.equal(r.vars.best, 42, "max 는 더 큰 값 유지");
  assert.deepEqual(r.replay.saved, { best: 42 });
  const again = runHeadless(d, systems, { seed: 1, maxTicks: 10, inputs: r.replay.inputs, saved: r.replay.saved });
  assert.equal(again.hash, r.hash);
});

test("이벤트: emit 은 a 엔티티 위치를 기록 (파티클용)", () => {
  const d: GameDef = {
    ...base(),
    scenes: undefined,
    startScene: undefined,
    components: { hero: {}, coin: {} },
    prefabs: { hero: { components: { hero: {} } }, coin: { components: { coin: {} } } },
    initial: [{ prefab: "hero", pos: { x: 20, y: 30 } }, { prefab: "coin", pos: { x: 20, y: 30 } }],
    systems: [{ use: "overlap", with: { a: "hero", b: "coin", event: "got" } }],
  };
  const s = step(d, systems, createState(d, 1), []);
  assert.deepEqual(
    s.events.map(({ type, x, y }) => ({ type, x, y })),
    [{ type: "got", x: 20, y: 30 }],
  );
});

test("음표: 파싱과 오류", () => {
  const n = parseNotes("A4 _ - C5");
  assert.ok(!("error" in n));
  assert.equal(n.length, 3);
  assert.ok("midi" in n[0] && n[0].midi === 69 && n[0].steps === 2);
  assert.ok("midi" in n[2] && n[2].midi === 72);
  assert.ok("error" in parseNotes("H4"));
  assert.ok("error" in parseNotes("_ C4"));
});

/** 가로로 긴 월드 (1000x100) 에 화면 200x100, cam 컴포넌트 엔티티를 따라가는 카메라 */
const wide = (camAt: number, camVel = 0): GameDef => {
  const d = base();
  delete d.scenes;
  delete d.startScene;
  d.world = { width: 1000, height: 100, background: "#000" };
  d.view = { width: 200, height: 100 };
  d.components = { ...d.components, cam: {} };
  d.prefabs.cam = { components: { cam: {} }, collider: { w: 2, h: 2 }, vel: { x: camVel, y: 0 } };
  d.camera = { follow: "cam" };
  d.initial = [{ prefab: "cam", pos: { x: camAt, y: 50 } }, { prefab: "hero", pos: { x: 50, y: 50 } }];
  return d;
};

test("카메라: State 에 있고, 씬에 들어가면 대상에 바로 맞추고 씬 첫 틱 끝에도 바로 맞추며, 그 뒤 대상이 움직이면 매 틱 남은 거리의 일정 비율씩 따라간다", () => {
  const d = wide(500, 100);
  d.systems = [{ use: "move", with: { tag: "cam" } }];
  let s = createState(d, 1);
  assert.deepEqual(s.camera, { x: 400, y: 0, zoom: 1 }, "시작하면 바로 맞춘다");
  const r = 10 / d.tickRate, k = r / (1 + r);
  let expect = 400;
  for (let i = 1; i <= 5; i++) {
    s = step(d, systems, s, []);
    const target = 500 + 10 * i - 100; // 100px/s × 0.1s
    expect = i === 1 ? target : expect + (target - expect) * k; // 씬 첫 틱은 그 틱에 옮긴 자리에 바로 (게임 규칙이 시작 위치를 옮길 수 있다)
    assert.ok(Math.abs(s.camera.x - expect) < 1e-9, `틱 ${i}: ${s.camera.x} ≈ ${expect}`);
    if (i > 1) assert.ok(s.camera.x < target, "목표보다 늦게 따라간다");
  }
  assert.equal(hashState(step(d, systems, s, [])), hashState(step(d, systems, s, [])), "결정론");
});

test("포인터: @x,y 는 화면 좌표이고 sim 이 이번 틱 시작의 state.camera 를 더해 ctx.pointer(월드) 로 만든다", () => {
  const d = wide(500);
  d.systems = [{ use: "toPointer", with: { tag: "hero" } }];
  const s = step(d, systems, createState(d, 1), ["@30,10"]);
  assert.deepEqual(entities(s).find((e) => "hero" in e.components)?.pos, { x: 430, y: 10 });
});

test("카메라 줌: camera.zoom 변수 값으로 부드럽게 다가가고, 보이는 크기(view / zoom)에 맞춰 자리·화면 밖 판정·포인터가 함께 바뀐다", () => {
  const d = wide(500);
  d.vars = { ...d.vars, camZoom: 2 };
  d.camera = { follow: "cam", zoom: "camZoom" };
  d.components = { ...d.components, rock: {} };
  d.prefabs.rock = { components: { rock: {} }, collider: { w: 2, h: 2 } };
  d.initial.push(...[440, 460, 540, 560].map((x) => ({ prefab: "rock", pos: { x, y: 50 } })));
  d.systems = [
    { use: "outside", with: { tag: "rock", margin: 0, bounds: "view", destroy: true } },
    { use: "toPointer", with: { tag: "hero" } },
    { use: "zoomOut", with: {} },
  ];
  const sys = { ...systems, zoomOut: system({}, "테스트: 3틱째에 배율 변수를 1 로", (ctx) => void (ctx.game.tick === 2 && (ctx.game.vars.camZoom = 1))) };
  assert.deepEqual(validateDef(d, sys), []);
  let s = createState(d, 1);
  // 배율 2: 보이는 크기 100×50, 대상(500,50) 가운데 → 좌상단 (450, 25)
  assert.deepEqual(s.camera, { x: 450, y: 25, zoom: 2 }, "시작하면 배율도 바로 맞춘다");
  s = step(d, sys, s, ["@30,10"]);
  assert.deepEqual(entities(s).filter((e) => "rock" in e.components).map((e) => e.pos.x), [460, 540], "보이는 범위 [450, 550] 밖은 지운다");
  assert.deepEqual(entities(s).find((e) => "hero" in e.components)?.pos, { x: 465, y: 30 }, "포인터: 화면 (30,10) → 월드 450+30/2, 25+10/2");
  s = step(d, sys, s, []);
  s = step(d, sys, s, []); // 여기서 변수가 1 이 된다
  const r = 10 / d.tickRate, k = r / (1 + r);
  assert.ok(Math.abs(s.camera.zoom - (2 + (1 - 2) * k)) < 1e-9, `한 틱에 남은 차이의 일정 비율만큼: ${s.camera.zoom}`);
  const centerX = () => s.camera.x + d.view!.width / s.camera.zoom / 2;
  assert.ok(Math.abs(centerX() - 500) < 1e-9, `배율이 바뀌는 동안에도 대상은 화면 가운데에 머문다 (가운데 ${centerX()})`);
  for (let i = 0; i < 200; i++) {
    s = step(d, sys, s, []);
    assert.ok(Math.abs(centerX() - 500) < 1e-9, `틱 ${s.tick}: 가운데 ${centerX()}`);
  }
  assert.equal(s.camera.zoom, 1, "끝없이 다가가기만 하지 않고 정확히 1 로 돌아온다");
  assert.ok(Math.abs(s.camera.x - 400) < 1e-9 && Math.abs(s.camera.y) < 1e-9, "배율 1 로 돌아오면 자리도 화면 200×100 기준으로");
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, -3, 0]) {
    s.vars.camZoom = bad;
    for (let i = 0; i < 400; i++) s = step(d, sys, s, []);
    assert.ok(s.camera.zoom === (bad > 0 ? 10 : 0.1) && Number.isFinite(s.camera.x) && Number.isFinite(s.camera.y), `변수 ${bad}: 배율은 범위 [0.1, 10] 안 (${JSON.stringify(s.camera)})`);
  }
  d.camera = { follow: "cam", zoom: "nope" };
  assert.ok(validateDef(d, sys).some((e) => e.includes("camera.zoom")), "없는 변수는 거부");
  d.vars = { ...d.vars, mode: "far" };
  d.camera = { follow: "cam", zoom: "mode" };
  assert.ok(validateDef(d, sys).some((e) => e.includes("camera.zoom")), "문자열 변수는 거부");
});

test("카메라: 씬을 다시 시작하면(ctx.goto) 새 대상 자리에 바로 맞춘다", () => {
  const d = wide(500, 300);
  d.systems = [
    { use: "move", with: { tag: "cam" } },
    { use: "restart", with: {} },
  ];
  const sys = { ...systems, restart: system({}, "테스트: 3틱째에 같은 씬 다시 시작", (ctx) => void (ctx.game.tick === 2 && ctx.goto(ctx.game.scene))) };
  let s = createState(d, 1);
  for (let i = 0; i < 3; i++) s = step(d, sys, s, []);
  assert.deepEqual(s.camera, { x: 400, y: 0, zoom: 1 }, "따라가던 중이었어도 다시 시작하면 시작 자리에 맞춘다");
});

test("입력: ctx.pressed 는 지난 틱에 안 눌렸던 액션만 (누르고 있어도 한 번), ctx.released 는 뗀 틱에", () => {
  const d: GameDef = { ...base(), vars: { pressed: 0, released: 0 }, save: undefined, startScene: undefined, scenes: undefined, systems: [{ use: "edges" }] };
  let s = createState(d, 1);
  for (const input of [["right"], ["right"], ["right"], [], ["right"]]) s = step(d, systems, s, input);
  assert.deepEqual(s.vars, { pressed: 2, released: 1 });
  assert.deepEqual(s.held, ["right"], "지난 틱 입력은 State 에 (스냅샷·리플레이 그대로)");
});

test("씬 초기 목록: vel·facing 으로 프리팹 값을 덮어쓴다", () => {
  const d: GameDef = { ...base(), startScene: undefined, scenes: undefined, systems: [], initial: [{ prefab: "hero", pos: { x: 1, y: 2 }, vel: { x: -30 }, facing: -1 }] };
  const [e] = entities(createState(d, 1));
  assert.deepEqual([e.vel, e.facing], [{ x: -30, y: 0 }, -1]);
});

test("검증: HUD 항목은 text·repeat·bar 중 하나, bar·repeat 의 변수는 숫자 vars 여야 한다", () => {
  const errs = validateDef({ ...base(), hud: [{ x: 0, y: 0 }, { x: 0, y: 0, bar: { value: "nope", max: "time", w: 1, h: 1 } }] }, systems);
  assert.ok(errs.some((e) => e.includes("text·repeat·bar")), errs.join());
  assert.ok(errs.some((e) => e.includes('bar 에 숫자 vars 가 아닌 "nope"')), errs.join());
  const d = base();
  d.vars = { ...d.vars, who: "elder" };
  d.sprites = { ...d.sprites, heart: { size: { x: 2, y: 2 }, shapes: [{ circle: [1, 1, 1], color: "#f00" }] } };
  d.hud = [{ x: 0, y: 0, bar: { value: "who", max: "time", w: 1, h: 1 } }, { x: 0, y: 0, repeat: "who", icon: "heart" }];
  const str = validateDef(d, systems).join("\n");
  assert.match(str, /bar 에 숫자 vars 가 아닌 "who"/, "문자열 변수는 막대로 그리지 않는다");
  assert.match(str, /repeat 는 숫자 vars 변수와 icon 필요 \("who"\)/);
  const scoped = base(); // 다른 씬에만 있는 숫자 변수는 이 씬의 HUD 가 쓸 수 없다
  scoped.scenes!.end.vars = { bossHp: 3 };
  scoped.scenes!.play.hud = [{ x: 0, y: 0, bar: { value: "bossHp", max: "time", w: 1, h: 1 } }];
  assert.match(validateDef(scoped, systems).join("\n"), /scenes\.play: hud: bar 에 숫자 vars 가 아닌 "bossHp"/);
});

test("검증: 변수 타입은 처음 값이 정하고, 씬이 다른 타입으로 덮어쓰면 거부한다. 숫자 자리(numberVar)에 문자열 변수는 안 된다", () => {
  const d = base();
  d.vars = { ...d.vars, who: "", on: false };
  assert.deepEqual(validateDef(d, systems), []);
  d.scenes!.play.vars = { score: "high", who: "elder", on: true };
  assert.match(validateDef(d, systems).join("\n"), /scenes\.play\.vars\.score: 변수의 타입은 처음 값과 같아야 한다 \(number, 받은 값 "high"\)/);
  const n = base(); // sceneDef 는 정의마다 씬 정의를 기억하므로 새 정의로
  n.vars = { ...n.vars, who: "" };
  n.scenes!.play.systems = [{ use: "winAt", with: { var: "who", gte: 1 } }];
  assert.match(validateDef(n, systems).join("\n"), /with\.var: 숫자 vars 가 아님 .*"who"/);
});

test("vars: 저장 값은 같은 타입일 때만 쓰고, 문자열·참거짓 변수도 해시·리플레이에 그대로 들어간다", () => {
  const d = base();
  d.vars = { ...d.vars, who: "", on: false };
  d.save = { vars: ["who", "on", "best"] };
  const s = createState(d, 1, { who: "elder", on: true, best: "9" });
  assert.deepEqual([s.vars.who, s.vars.on, s.vars.best], ["elder", true, 0], "타입이 다른 저장 값(best)은 버린다");
  assert.notEqual(hashState(s), hashState(createState(d, 1)));
});

test("입력: 누른 채 씬을 넘어오면 새 씬에서 새로 눌린 것이 아니다 (State.held 가 이어짐)", () => {
  const d = base();
  d.vars = { ...d.vars, pressed: 0, released: 0 };
  d.scenes!.play.systems = [{ use: "edges" }];
  let s = createState(d, 1);
  for (let i = 0; i < 3; i++) s = step(d, systems, s, ["start", "right"]);
  assert.equal(s.scene, "play");
  for (let i = 0; i < 3; i++) s = step(d, systems, s, ["right"]);
  assert.equal(s.vars.pressed, 0, "메뉴에서부터 누르고 있던 right");
  s = step(d, systems, s, []);
  s = step(d, systems, s, ["right"]);
  assert.deepEqual([s.vars.pressed, s.vars.released], [1, 1]);
});

test("faceVelocity: 날아가는 쪽으로 look.angle (look 이 없으면 붙임), facing 1 로 좌우 반전 없이, 멈추면 그대로", () => {
  const d = base();
  delete d.scenes;
  delete d.startScene;
  d.components = { shot: {} };
  d.prefabs = { s: { components: { shot: {} } } };
  d.initial = [
    { prefab: "s", pos: { x: 50, y: 50 }, vel: { x: -100, y: 0 } },
    { prefab: "s", pos: { x: 50, y: 50 }, vel: { x: -70, y: -70 }, facing: -1 },
    { prefab: "s", pos: { x: 50, y: 50 } },
  ];
  d.systems = [{ use: "faceVelocity", with: { tag: "shot" } }];
  assert.deepEqual(validateDef(d, systems), []);
  let s = createState(d, 1);
  for (let i = 0; i < 2; i++) s = step(d, systems, s, []);
  assert.deepEqual(entities(s).map((e) => [e.components.look?.angle, e.facing]), [[180, 1], [-135, 1], [undefined, undefined]]);
});

/** 아이소: 바닥 200×200 (칸 20) 을 tileW 40·tileH 20 마름모로, 화면 200×100, cam 엔티티를 따라간다 */
const isoDef = (camAt: { x: number; y: number }): GameDef => {
  const d = base();
  delete d.scenes;
  delete d.startScene;
  d.world = { width: 200, height: 200, background: "#000" };
  d.view = { width: 200, height: 100 };
  d.drawOrder = "y";
  d.components = { ...d.components, cam: {} };
  d.prefabs.cam = { components: { cam: {} }, collider: { w: 2, h: 2 } };
  d.camera = { follow: "cam", iso: { cell: 20, tileW: 40, tileH: 20 } };
  d.initial = [{ prefab: "cam", pos: camAt }, { prefab: "hero", pos: { x: 0, y: 0 } }];
  d.systems = [{ use: "toPointer", with: { tag: "hero" } }];
  return d;
};

test("아이소 카메라: 따라가는 엔티티의 투영 자리를 가운데에 두고, 포인터 @x,y 는 바닥 좌표로 되돌려 ctx.pointer 가 된다", () => {
  const d = isoDef({ x: 100, y: 100 });
  assert.deepEqual(validateDef(d, systems), []);
  const s0 = createState(d, 1);
  // (100,100) 의 투영 = ((100−100)·1, (100+100)·0.5) = (0, 100) → 화면 200×100 의 가운데: 좌상단 (−100, 50)
  assert.deepEqual(s0.camera, { x: -100, y: 50, zoom: 1 });
  // 화면 (100, 50) = 평면 (0, 100) = 바닥 (100, 100). 화면 (120, 50) = 평면 (20, 100): u = 20, v = 200 → 바닥 (110, 90)
  const s = step(d, systems, s0, ["@120,50"]);
  assert.deepEqual(entities(s).find((e) => "hero" in e.components)?.pos, { x: 110, y: 90 });
});

test("아이소 카메라: 투영한 월드 마름모를 감싼 상자 밖으로 나가지 않는다", () => {
  // 바닥 (0,0) 모서리를 따라가도 화면 좌상단은 상자 [−200, 200]×[0, 200] 안: x ≥ −200, y ≥ 0
  const s = createState(isoDef({ x: 0, y: 0 }), 1);
  assert.deepEqual(s.camera, { x: -100, y: 0, zoom: 1 });
});

test("아이소 검증: drawOrder y 가 필요하고 orbit·tilemap·dark 와 함께 못 쓰며 칸 크기는 양수", () => {
  const d = isoDef({ x: 100, y: 100 });
  delete d.drawOrder;
  d.camera = { follow: "cam", iso: { cell: 0, tileW: 40, tileH: 20 } };
  const errs = validateDef(d, systems).join("\n");
  assert.match(errs, /drawOrder/);
  assert.match(errs, /양수/);
  const orbit = isoDef({ x: 100, y: 100 });
  orbit.camera = { follow: "cam", iso: { cell: 20, tileW: 40, tileH: 20 }, orbit: { distance: 10 } };
  assert.match(validateDef(orbit, systems).join("\n"), /orbit/);
  const tiles = isoDef({ x: 100, y: 100 });
  tiles.tilemap = { tileSize: 20, rows: ["          "].concat(Array(9).fill("          ")), legend: {} };
  assert.match(validateDef(tiles, systems).join("\n"), /tilemap/);
  const anchor = isoDef({ x: 100, y: 100 });
  anchor.sprites = { ...anchor.sprites, odd: { size: { x: 2, y: 2 }, shapes: [], anchor: [5] } };
  assert.match(validateDef(anchor, systems).join("\n"), /odd\.anchor/);
  const dark = isoDef({ x: 100, y: 100 });
  dark.dark = "#222";
  assert.match(validateDef(dark, systems).join("\n"), /dark/);
});

test("아이소 outside(bounds view): 화면 안팎은 투영한 자리로 잰다", () => {
  const d = isoDef({ x: 100, y: 100 }); // 화면 200×100, 좌상단 (−100, 50): 평면 x −100~100, y 50~150
  d.systems = [{ use: "outside", with: { tag: "hero", bounds: "view", margin: 0, event: "gone" } }];
  // hero (140, 140) → 평면 (0, 140): 화면 안. 바닥 좌표로 재면 x 140 > 100 이라 밖으로 잘못 본다
  d.initial = [{ prefab: "cam", pos: { x: 100, y: 100 } }, { prefab: "hero", pos: { x: 140, y: 140 } }];
  const s = step(d, systems, createState(d, 1), []);
  assert.equal(s.events.filter((e) => e.type === "gone").length, 0);
});

test("이름 규칙: 내는 이벤트(emits) 파라미터 이름은 event 나 xxxEvent (듣는 ref 이벤트는 자유)", () => {
  const ok = system({ event: emits(), hitEvent: emits(), on: ref("event") }, "ok", () => {});
  const bad = system({ buy: emits(), all: arr(emits()) }, "bad", () => {});
  assert.deepEqual(paramNameErrors({ ok }), []);
  const errs = paramNameErrors({ bad }).join("\n");
  assert.match(errs, /systems\.bad\.buy: 내는 이벤트/);
  assert.match(errs, /systems\.bad\.all: 내는 이벤트/);
});

test("이름 규칙: 시간 파라미터는 xxxTicks, 각도는 접미사 없이, 비율은 xxxRatio", () => {
  const ok = system({ cooldownTicks: num(), turn: num(), fillRatio: num() }, "ok", () => {});
  const bad = system({ delaySeconds: num(), waitMs: num(), spinDeg: num(), fillPercent: num() }, "bad", () => {});
  assert.deepEqual(paramNameErrors({ ok }), []);
  const errs = paramNameErrors({ bad }).join("\n");
  for (const k of ["delaySeconds", "waitMs", "spinDeg", "fillPercent"]) assert.match(errs, new RegExp(`systems\\.bad\\.${k}: `));
});
