// 게임플레이 빌트인 단위 테스트: 플랫포머 조작감, 순찰, 밟기, 카운트다운/무적, 결과 화면 씬.
import assert from "node:assert/strict";
import { test } from "node:test";
import { runHeadless } from "./headless.ts";
import { system } from "./params.ts";
import { builtinSystems } from "./systems.ts";
import { createState, step } from "./world.ts";
import { has } from "./components.ts";
import { entities, insertEntity } from "./ecs.ts";
import type { GameDef, State } from "./types.ts";

// 5x4 타일(32px) 바닥 한 줄짜리 월드
const world = (rows: string[], extra: Partial<GameDef> = {}): GameDef => ({
  id: "g",
  title: "g",
  description: "g",
  thumbnail: {},
  tickRate: 60,
  world: { width: rows[0].length * 32, height: rows.length * 32, background: "#000" },
  actions: { left: { keys: [] }, right: { keys: [] }, jump: { keys: [] } },
  vars: { lives: 3 },
  components: { hero: {}, enemy: {} },
  prefabs: {
    hero: { components: { hero: {} }, size: { x: 20, y: 28 } },
    slime: { components: { enemy: {} }, size: { x: 26, y: 20 }, facing: 1 },
  },
  initial: [],
  tilemap: { tileSize: 32, legend: { "#": { solid: true }, P: { prefab: "hero" }, e: { prefab: "slime" } }, rows },
  systems: [],
  ...extra,
});
// 테스트 전용 게임 규칙: hit 이면 lives-1, a 에 3틱 무적
const systems = {
  ...builtinSystems,
  hurtBlink: system({}, "test", (ctx) => {
    for (const ev of ctx.state.events)
      if (ev.type === "hit" && ev.a !== undefined) {
        ctx.state.vars.lives -= 1;
        ctx.setField(ev.a, "blink.ticks", 3);
      }
  }),
};
const run = (def: GameDef, inputs: string[][], s: State = createState(def, 1)) => {
  for (const i of inputs) s = step(def, systems, s, i);
  return s;
};
const hero = (s: State) => entities(s).find((e) => has(e, "hero"))!;
const physics = (p: Record<string, unknown> = {}) => [
  { use: "platformerControl", with: { tag: "hero", speed: 200, jump: 600, ...p } },
  { use: "gravity", with: { tag: "hero", g: 1500 } },
  { use: "moveAndCollide", with: { tag: "hero" } },
];
const idle = (n: number) => Array(n).fill([]);

test("점프: 누르고 있으면 한 번만 뛴다 (매 틱 재점프 없음)", () => {
  const def = world([".....", ".....", "..P..", "#####"], { systems: physics() });
  let s = run(def, idle(5));
  assert.equal(hero(s).onGround, true);
  let jumps = 0;
  for (let t = 0; t < 120; t++) {
    s = run(def, [["jump"]], s);
    jumps += s.events.filter((e) => e.type === "jump").length;
  }
  assert.equal(jumps, 1, "120틱 동안 계속 눌러도 착지 후 다시 뛰지 않음");
  assert.equal(hero(s).onGround, true);
});

test("코요테 타임: 발판을 벗어난 직후에도 점프할 수 있다", () => {
  const def = world(["......", "......", "P.....", "#....."], { systems: physics({ coyoteTicks: 6 }) });
  let s = run(def, idle(5));
  // 오른쪽으로 걸어서 발판 끝을 벗어남
  while (hero(s).onGround) s = run(def, [["right"]], s);
  s = run(def, [["right"], ["right", "jump"]], s);
  assert.ok(hero(s).vel.y < -500, `점프 안 됨 vel.y=${hero(s).vel.y}`);
});

test("점프 버퍼: 착지 직전에 누른 점프가 착지 순간 실행된다", () => {
  const def = world([".....", ".....", ".....", "..P..", "#####"], { systems: physics({ bufferTicks: 6 }) });
  let s = run(def, idle(5));
  s = run(def, [["jump"]], s); // 점프
  while (hero(s).vel.y < 0) s = run(def, [[]], s);
  // 떨어지는 중, 땅에 닿기 직전 3틱 전에 누름
  let t = 0;
  while (hero(s).pos.y < 4 * 32 - 14 - 8 && t++ < 200) s = run(def, [[]], s);
  s = run(def, [["jump"], [], [], [], []], s);
  assert.ok(hero(s).vel.y < 0 || !hero(s).onGround, "버퍼된 점프가 실행되어야 함");
});

test("가변 점프: 일찍 떼면 낮게 뛴다", () => {
  const def = world([".....", ".....", ".....", ".....", "..P..", "#####"], { systems: physics({ jumpCut: 0.4 }) });
  const peak = (hold: number) => {
    let s = run(def, idle(5));
    let top = Infinity;
    for (let t = 0; t < 90; t++) {
      s = run(def, [t < hold ? ["jump"] : []], s);
      top = Math.min(top, hero(s).pos.y);
    }
    return top;
  };
  assert.ok(peak(4) > peak(40) + 30, `짧게 ${peak(4)} vs 길게 ${peak(40)}`);
});

test("순찰: 벽과 낭떠러지에서 돌아선다", () => {
  const def = world(["#.....#", "#.e....", "###.###"], {
    systems: [
      { use: "patrol", with: { tag: "enemy", speed: 60 } },
      { use: "gravity", with: { tag: "enemy", g: 1500 } },
      { use: "moveAndCollide", with: { tag: "enemy" } },
    ],
  });
  const s = run(def, idle(600));
  const e = entities(s)[0];
  assert.ok(e.pos.x > 32 && e.pos.x < 96, `낭떠러지(3번 칸)로 떨어지지 않음 x=${e.pos.x}`);
  assert.ok(e.pos.y < 64, "바닥 위에 있음");
});

test("밟기: 위에서 떨어지면 stomp, 옆에서 닿으면 hurt", () => {
  const sys = [{ use: "stomp", with: { a: "hero", b: "enemy", stompEvent: "stomp", hitEvent: "hurt", bounce: 400 } }];
  const def = world([".....", "....."], { systems: sys });
  const make = (hx: number, hy: number, vy: number) => {
    const s = createState(def, 1);
    insertEntity(s, def, { id: 90, prefab: "hero", components: { hero: {} }, pos: { x: hx, y: hy }, vel: { x: 0, y: vy }, size: { x: 20, y: 28 }, shape: "rect", color: "#fff" });
    insertEntity(s, def, { id: 91, prefab: "slime", components: { enemy: {} }, pos: { x: 80, y: 50 }, vel: { x: 0, y: 0 }, size: { x: 26, y: 20 }, shape: "rect", color: "#fff" });
    return step(def, builtinSystems, s, []);
  };
  const top = make(80, 50 - 10 - 14 + 4, 300);
  assert.deepEqual(top.events.map((e) => e.type), ["stomp"]);
  assert.equal(hero(top).vel.y, -400, "튕겨 오름");
  assert.deepEqual(make(62, 50, 0).events.map((e) => e.type), ["hurt"]);
});

test("무적: collide skipIf 와 countdown", () => {
  const def = world([".....", "....."], {
    initial: [{ prefab: "hero", pos: { x: 40, y: 40 } }, { prefab: "slime", pos: { x: 40, y: 40 } }],
    systems: [
      { use: "collide", with: { a: "hero", b: "enemy", event: "hit", skipIf: "blink.ticks" } },
      { use: "hurtBlink" },
      { use: "countdown", with: { tag: "hero", field: "blink.ticks" } },
    ],
  });
  const s = run(def, idle(8));
  // 틱0 피격(blink 3→2), 1·2 무시(→0), 3 피격 ... 8틱 동안 3번
  assert.equal(s.vars.lives, 0);
});

test("결과 화면 씬: 헤드리스는 result 씬에서 멈추고 그 값을 status 로 보고", () => {
  const def = world(["....."], {
    startScene: "a",
    scenes: { a: { systems: [{ use: "gotoAfter", with: { ticks: 5, scene: "end" } }] }, end: { result: "won", systems: [] } },
  });
  const r = runHeadless(def, builtinSystems, { seed: 1, maxTicks: 1000 });
  assert.equal(r.status, "won");
  assert.equal(r.ticks, 6);
});
