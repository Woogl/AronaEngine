// jump 모듈 테스트: 한 번만 점프, 코요테 타임, 점프 버퍼, 가변 점프, 공중 점프
import assert from "node:assert/strict";
import { test } from "node:test";
import { has, withSystemComponents } from "../../engine/sim/components.ts";
import { entities } from "../../engine/sim/ecs.ts";
import { builtinSystems } from "../../engine/sim/systems.ts";
import type { GameDef, State } from "../../engine/sim/types.ts";
import { validateDef } from "../../engine/sim/validate.ts";
import { createState, step } from "../../engine/sim/world.ts";
import { systems as mod } from "./index.ts";

// 5x4 타일(32px) 바닥 한 줄짜리 월드
const world = (rows: string[], extra: Partial<GameDef> = {}): GameDef => ({
  id: "g",
  title: "g",
  description: "g",
  tickRate: 60,
  world: { width: rows[0].length * 32, height: rows.length * 32, background: "#000" },
  actions: { left: { keys: [] }, right: { keys: [] }, jump: { keys: [] } },
  vars: { lives: 3 },
  components: { hero: {}, enemy: {} },
  prefabs: {
    hero: { components: { hero: {} }, collider: { w: 20, h: 28 } },
    slime: { components: { enemy: {} }, collider: { w: 26, h: 20 }, facing: 1 },
  },
  initial: [],
  tilemap: { tileSize: 32, legend: { "#": { solid: true }, P: { prefab: "hero" }, e: { prefab: "slime" } }, rows },
  systems: [],
  ...extra,
});
const systems = { ...builtinSystems, ...mod };
const run = (raw: GameDef, inputs: string[][], s?: State) => {
  const def = withSystemComponents(raw, systems).def; // 조립처럼 jumper 를 넣는다
  s ??= createState(def, 1);
  for (const i of inputs) s = step(def, systems, s, i);
  return s;
};
const hero = (s: State) => entities(s).find((e) => has(e, "hero"))!;
const idle = (n: number) => Array(n).fill([]);
const physics = (p: Record<string, unknown> = {}) => [
  { use: "jump", with: { tag: "hero", jump: 600, jumpEvent: "jump", ...p } },
  { use: "gravity", with: { tag: "hero", g: 1500 } },
  { use: "moveAndCollide", with: { tag: "hero" } },
];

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
  def.prefabs.hero.vel = { x: 200, y: 0 }; // 오른쪽으로 미끄러져 발판 끝을 벗어남 (좌우 조작은 inputMove 몫)
  let s = run(def, idle(5)); // 착지
  assert.equal(hero(s).onGround, true);
  while (hero(s).onGround) s = run(def, idle(1), s);
  s = run(def, [[], ["jump"]], s);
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

test("전용 컴포넌트 jumper: 조립(withSystemComponents)이 넣고, 없거나 게임이 직접 선언하면 거부한다", () => {
  const raw = world([".....", "..P..", "#####"], { systems: physics() });
  assert.match(validateDef(raw, systems).join("\n"), /jump 의 전용 컴포넌트 components\.jumper 가 없거나 다르다/);
  const { def, errors } = withSystemComponents(raw, systems);
  assert.deepEqual(errors, []);
  assert.deepEqual(def.components?.jumper, { coyote: 0, jumpBuf: 0, air: 0 });
  assert.deepEqual(validateDef(def, systems), []);
  assert.match(withSystemComponents(def, systems).errors.join("\n"), /components\.jumper: 시스템 jump 의 전용 컴포넌트다/);
});

test("pawn: 그 플레이어가 jump 를 누를 때만 뛴다", () => {
  const def = world([".....", ".....", "..P..", "#####"], { systems: physics(), players: { count: 2 } });
  def.prefabs.hero.components = { hero: {}, pawn: { player: 2 } };
  assert.deepEqual(validateDef(withSystemComponents(def, systems).def, systems), []);
  const grounded = run(def, idle(5));
  assert.equal(run(def, [["jump"]], grounded).events.filter((e) => e.type === "jump").length, 0, "1번이 눌러도 뛰지 않는다");
  assert.equal(run(def, [["2:jump"]], grounded).events.filter((e) => e.type === "jump").length, 1);
});

test("공중 점프: airJumps 필드 값만큼 공중에서 더 뛰고, 땅에 닿으면 다시 채워진다", () => {
  const def = world([".....", ".....", ".....", ".....", "..P..", "#####"], {
    systems: physics({ airJumps: "wings.n" }),
    components: { hero: {}, enemy: {}, wings: { n: 0 } },
  });
  def.prefabs.hero.components = { hero: {}, wings: { n: 1 } };
  let s = run(def, idle(5));
  let jumps = 0;
  const press = (n: number) => {
    for (let t = 0; t < n; t++) {
      s = run(def, [t === 0 ? ["jump"] : []], s);
      jumps += s.events.filter((e) => e.type === "jump").length;
    }
  };
  press(10); // 땅 점프
  s = run(def, [["jump"]], s); // 공중 점프 (n = 1)
  jumps += s.events.filter((e) => e.type === "jump").length;
  assert.ok(hero(s).vel.y < -500, `공중 점프로 다시 위로 (vy ${hero(s).vel.y})`);
  press(9);
  assert.equal(jumps, 2);
  press(10); // 더는 못 뛴다
  assert.equal(jumps, 2, "n 번 다 쓰면 공중에서 더 뛰지 않는다");
  for (let t = 0; t < 90; t++) s = run(def, [[]], s);
  assert.equal(hero(s).onGround, true);
  press(10);
  press(10);
  assert.equal(jumps, 4, "착지하면 공중 점프가 다시 채워진다");
});

test("공중 점프: 필드가 0 이면 (능력이 없으면) 공중에서 뛰지 않는다", () => {
  const def = world([".....", ".....", ".....", "..P..", "#####"], {
    systems: physics({ airJumps: "wings.n" }),
    components: { hero: {}, enemy: {}, wings: { n: 0 } },
  });
  def.prefabs.hero.components = { hero: {}, wings: { n: 0 } };
  let s = run(def, idle(5));
  let jumps = 0;
  for (const i of [["jump"], ...idle(9), ["jump"], ...idle(9)]) {
    s = run(def, [i], s);
    jumps += s.events.filter((e) => e.type === "jump").length;
  }
  assert.equal(jumps, 1);
});

test("axis z: 3D 에서는 위로(height.vz) 뛰고, 땅(move3d)에 다시 서면 또 뛸 수 있다", () => {
  const def = world(["....", "...."], {
    tilemap: undefined,
    prefabs: { hero: { components: { hero: {}, height: { tall: 30 } }, collider: { w: 20, h: 20 } } },
    initial: [{ prefab: "hero", pos: { x: 50, y: 30 } }],
    camera: { follow: "hero", orbit: { distance: 200 } },
    systems: [
      { use: "jump", with: { tag: "hero", jump: 600, jumpEvent: "jump", jumpCut: 0.5, axis: "z" } },
      { use: "gravity", with: { tag: "hero", g: 1500, axis: "z" } },
      { use: "move3d", with: { tag: "hero" } },
    ],
  });
  assert.deepEqual(validateDef(withSystemComponents(def, systems).def, systems), []);
  const z = (s: State) => (hero(s).components.height as { z: number; vz: number }).z;
  let s = run(def, idle(3));
  assert.ok(hero(s).onGround && z(s) === 0);
  s = run(def, [["jump"], ["jump"]], s);
  assert.ok(z(s) > 0 && !hero(s).onGround && hero(s).pos.y === 30, "바닥 평면의 y 는 그대로다");
  const full = run(def, Array(20).fill(["jump"]), s), cut = run(def, idle(20), s);
  assert.ok(z(cut) < z(full), "올라가는 중에 떼면 낮게 뛴다");
  s = run(def, idle(120), s);
  assert.ok(hero(s).onGround && z(s) === 0);
  s = run(def, [["jump"]], s);
  assert.equal(s.events.filter((e) => e.type === "jump").length, 1);
});

test("jump: skipIf 필드 > 0 인 엔티티는 뛰지 않는다", () => {
  const raw = world(["     ", "     ", "  P  ", "#####"], { components: { hero: { hold: 0 }, enemy: {} }, systems: physics({ skipIf: "hero.hold", jumpCut: 0.5 }) });
  raw.prefabs.hero.components = { hero: { hold: 1 } };
  const still = run(raw, [...idle(5), ["jump"]]);
  assert.equal(hero(still).vel.y, 0, "막혀서 뛰지 않는다");
  raw.prefabs.hero.components = { hero: { hold: 0 } };
  const up = run(raw, [...idle(5), ["jump"]]);
  assert.ok(hero(up).vel.y < 0, "막지 않으면 뛴다");
});
