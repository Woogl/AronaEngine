// moveAndCollide 의 경사 타일·움직이는 발판 시나리오 테스트.
import assert from "node:assert/strict";
import { test } from "node:test";
import { has } from "./components.ts";
import { core, entities } from "./ecs.ts";
import { system } from "./params.ts";
import { builtinSystems } from "./systems.ts";
import { validateDef } from "./validate.ts";
import { createState, step } from "./world.ts";
import type { Entity, GameDef, State, SystemRef } from "./types.ts";

const TS = 32;
const world = (rows: string[], extra: Partial<GameDef> = {}): GameDef => ({
  id: "g",
  title: "g",
  description: "g",
  thumbnail: {},
  tickRate: 60,
  world: { width: rows[0].length * TS, height: rows.length * TS, background: "#000" },
  actions: {},
  vars: {},
  components: { hero: {}, plat: {} },
  prefabs: {
    hero: { components: { hero: {} }, size: { x: 20, y: 28 } },
    plat: { components: { plat: {} }, size: { x: 64, y: 8 } },
  },
  initial: [],
  tilemap: { tileSize: TS, legend: { "#": { solid: true }, "/": { slope: "up" }, "\\": { slope: "down" } }, rows },
  systems: [],
  ...extra,
});
const hero = (s: State): Entity => {
  const e = entities(s).find((x) => has(x, "hero"));
  assert.ok(e, "hero 가 있다");
  return e;
};
const bottom = (e: Entity) => e.pos.y + e.size.y / 2;
const physics: SystemRef[] = [
  { use: "gravity", with: { tag: "hero", g: 1500 } },
  { use: "moveAndCollide", with: { tag: "hero", platforms: "plat" } },
];
const HILL = ["........", "........", "../##\\..", "########"];

/** 가로 속도를 매 틱 vx 로 두고 n 틱 진행하며 hero 를 기록 */
function walk(def: GameDef, vx: number, n: number) {
  let s = createState(def, 1);
  const seen: Entity[] = [];
  const keep = { use: "keep", with: {} };
  const systems = {
    ...builtinSystems,
    keep: system({}, "hero 가로 속도를 vx 로", (ctx) => {
      for (const t of ctx.tables("hero")) for (let r = 0; r < t.ids.length; r++) core(t).vx[r] = vx;
    }),
  };
  const d = { ...def, systems: [keep, ...def.systems] };
  for (let i = 0; i < n; i++) {
    s = step(d, systems, s, []);
    seen.push(hero(s));
  }
  return seen;
}

test("경사: 언덕을 오르고 내려가는 내내 땅에 붙어 막히지 않는다 (오른쪽으로)", () => {
  const def = world(HILL, { initial: [{ prefab: "hero", pos: { x: 16, y: 3 * TS - 14 } }], systems: physics });
  const seen = walk(def, 120, 90);
  for (let i = 1; i < seen.length; i++) assert.ok(seen[i].pos.x > seen[i - 1].pos.x, `틱 ${i}: 앞으로 간다 (x ${seen[i].pos.x})`);
  for (const [i, e] of seen.entries()) assert.equal(e.onGround, true, `틱 ${i}: 땅에 붙어 있다 (x ${e.pos.x}, 발 ${bottom(e)})`);
  const top = Math.min(...seen.map(bottom));
  assert.equal(top, 2 * TS, "꼭대기는 언덕 윗면");
  // 오르막 한가운데(x=80)에서는 발이 경사 표면(칸 바닥에서 16px 위)에 있다
  const mid = seen.reduce((a, b) => (Math.abs(b.pos.x - 80) < Math.abs(a.pos.x - 80) ? b : a));
  assert.ok(Math.abs(bottom(mid) - (3 * TS - (mid.pos.x - 2 * TS))) < 0.01, `오르막 표면 (x ${mid.pos.x}, 발 ${bottom(mid)})`);
  const last = seen[seen.length - 1];
  assert.ok(last.pos.x > 6 * TS && bottom(last) === 3 * TS, "언덕을 넘어 바닥으로 내려왔다");
});

test("경사: 왼쪽으로도 같은 언덕을 넘는다", () => {
  const def = world(HILL, { initial: [{ prefab: "hero", pos: { x: 7 * TS + 16, y: 3 * TS - 14 } }], systems: physics });
  const seen = walk(def, -120, 90);
  for (let i = 1; i < seen.length; i++) assert.ok(seen[i].pos.x < seen[i - 1].pos.x, `틱 ${i}: 앞으로 간다`);
  for (const [i, e] of seen.entries()) assert.equal(e.onGround, true, `틱 ${i}: 땅에 붙어 있다 (x ${e.pos.x})`);
  assert.equal(Math.min(...seen.map(bottom)), 2 * TS);
});

test("경사: 위에서 떨어지면 표면에 내려앉고, 올라가는 중에는 통과한다", () => {
  const def = world(HILL, { initial: [{ prefab: "hero", pos: { x: 80, y: 20 } }], systems: physics });
  const seen = walk(def, 0, 60);
  const last = seen[seen.length - 1];
  assert.equal(last.onGround, true);
  assert.ok(Math.abs(bottom(last) - (3 * TS - 16)) < 0.01, `경사 표면 위 (발 ${bottom(last)})`);
  const up = world(HILL, { prefabs: { ...world(HILL).prefabs, hero: { components: { hero: {} }, size: { x: 20, y: 28 }, vel: { x: 0, y: -500 } } }, initial: [{ prefab: "hero", pos: { x: 80, y: 3 * TS - 14 } }], systems: physics });
  const rise = walk(up, 0, 4);
  assert.ok(rise.every((e) => e.vel.y < 0), "올라가는 동안 경사가 붙잡지 않는다");
});

test("검증: slope 는 up/down 이고 solid 와 함께 쓰지 않는다", () => {
  const def = world(HILL);
  def.tilemap!.legend["/"] = { slope: "up", solid: true };
  assert.match(validateDef(def, builtinSystems).join("\n"), /slope: "up" 또는 "down"/);
});

const platWorld = (platVel: { x: number; y: number }, heroAt: { x: number; y: number }, heroVel = { x: 0, y: 0 }) =>
  world(["..........", "..........", "..........", ".........."], {
    world: { width: 10 * TS, height: 8 * TS, background: "#000" },
    tilemap: undefined,
    prefabs: {
      hero: { components: { hero: {} }, size: { x: 20, y: 28 }, vel: heroVel },
      plat: { components: { plat: {} }, size: { x: 64, y: 8 }, vel: platVel },
    },
    initial: [{ prefab: "plat", pos: { x: 100, y: 150 } }, { prefab: "hero", pos: heroAt }],
    systems: [{ use: "move", with: { tag: "plat" } }, ...physics],
  });
const plat = (s: State) => entities(s).find((x) => has(x, "plat"))!;

test("발판: 위에 선 엔티티는 가로로 움직이는 발판을 따라간다", () => {
  const def = platWorld({ x: 60, y: 0 }, { x: 100, y: 150 - 4 - 14 });
  let s = step(def, builtinSystems, createState(def, 1), []); // 첫 틱: 내려앉아 onGround 가 된다
  const offset = hero(s).pos.x - plat(s).pos.x;
  for (let i = 0; i < 60; i++) s = step(def, builtinSystems, s, []);
  const h = hero(s), q = plat(s);
  assert.equal(h.onGround, true);
  assert.ok(q.pos.x > 150, "발판이 움직였다");
  assert.ok(Math.abs(h.pos.x - q.pos.x - offset) < 0.01, `발판과 같이 갔다 (hero ${h.pos.x}, 발판 ${q.pos.x})`);
  assert.ok(Math.abs(bottom(h) - (q.pos.y - 4)) < 0.01, "발판 윗면에 서 있다");
});

test("발판: 위아래로 움직이는 발판에 실려 오르내린다", () => {
  for (const vy of [-40, 40]) {
    const def = platWorld({ x: 0, y: vy }, { x: 100, y: 150 - 4 - 14 });
    let s = createState(def, 1);
    for (let i = 0; i < 60; i++) {
      s = step(def, builtinSystems, s, []);
      assert.equal(hero(s).onGround, true, `vy ${vy} 틱 ${i}: 발판 위`);
    }
    assert.ok(Math.abs(bottom(hero(s)) - (plat(s).pos.y - 4)) < 0.01, `vy ${vy}: 윗면에 붙어 있다`);
  }
});

test("발판: 위에서 떨어지면 내려앉고, 아래에서 뛰어오르면 통과한다", () => {
  const fall = platWorld({ x: 0, y: 0 }, { x: 110, y: 60 });
  let s = createState(fall, 1);
  for (let i = 0; i < 60; i++) s = step(fall, builtinSystems, s, []);
  assert.equal(hero(s).onGround, true);
  assert.ok(Math.abs(bottom(hero(s)) - 146) < 0.01, "윗면에 내려앉았다");

  const jump = platWorld({ x: 0, y: 0 }, { x: 100, y: 200 }, { x: 0, y: -700 });
  s = createState(jump, 1);
  let minY = Infinity;
  for (let i = 0; i < 20; i++) (s = step(jump, builtinSystems, s, [])), (minY = Math.min(minY, hero(s).pos.y));
  assert.ok(minY + 14 < 146, `발판 위로 뚫고 올라갔다 (가장 높을 때 발 ${minY + 14})`);
});

test("경사: 높은 쪽 옆면으로 걸어 들어가면 끌어올리지 않고 지나간다 (옆에서는 통과)", () => {
  const def = world(["........", "........", "...../..", "########"], { initial: [{ prefab: "hero", pos: { x: 7 * TS + 16, y: 3 * TS - 14 } }], systems: physics });
  const seen = walk(def, -120, 60);
  // 경사 칸 안에서 표면이 발보다 높으면 받치지 않는다 (낮은 끝에서 이번 틱 이동만큼만 올라설 수 있다)
  for (let i = 1; i < seen.length; i++) assert.ok(Math.abs(bottom(seen[i]) - bottom(seen[i - 1])) <= 3, `틱 ${i}: 순간이동하지 않는다 (x ${seen[i].pos.x}, 발 ${bottom(seen[i])})`);
  assert.ok(seen.filter((e) => e.pos.x > 5 * TS + 8 && e.pos.x < 6 * TS).every((e) => bottom(e) === 3 * TS), "높은 쪽에서는 바닥 그대로");
  assert.ok(seen[seen.length - 1].pos.x < 5 * TS, "경사 칸을 지나갔다");
});

test("발판: 천장 아래로 올라가는 발판은 탄 엔티티를 천장 속으로 밀어 넣지 않는다", () => {
  const def = platWorld({ x: 0, y: -60 }, { x: 100, y: 150 - 4 - 14 });
  def.tilemap = { tileSize: TS, legend: { "#": { solid: true } }, rows: ["..........", "..####....", ...Array(6).fill("..........")] };
  let s = createState(def, 1);
  for (let i = 0; i < 120; i++) {
    s = step(def, builtinSystems, s, []);
    const h = hero(s);
    assert.ok(h.pos.y - h.size.y / 2 >= 2 * TS - 0.01, `틱 ${i}: 머리가 천장(y ${2 * TS}) 아래 (머리 ${h.pos.y - h.size.y / 2})`);
  }
});

// platform 타일: 발판 엔티티와 같은 규칙 (위에서만 밟힌다)
const oneWay = (rows: string[], at: { x: number; y: number }, vel = { x: 0, y: 0 }) =>
  world(rows, {
    tilemap: { tileSize: TS, legend: { "#": { solid: true }, "-": { platform: true } }, rows },
    prefabs: { ...world(rows).prefabs, hero: { components: { hero: {} }, size: { x: 20, y: 28 }, vel } },
    initial: [{ prefab: "hero", pos: at }],
    systems: physics,
  });

test("platform 타일: 위에서 떨어지면 윗면에 내려앉아 서 있는다", () => {
  const def = oneWay(["........", "........", "..----..", "........", "########"], { x: 100, y: 20 });
  const seen = walk(def, 0, 60);
  const last = seen[seen.length - 1];
  assert.equal(last.onGround, true);
  assert.equal(bottom(last), 2 * TS, `윗면에 섰다 (발 ${bottom(last)})`);
  assert.ok(seen.slice(-20).every((e) => e.onGround && bottom(e) === 2 * TS), "내려앉은 뒤에는 그대로 서 있다");
});

test("platform 타일: 아래에서 뛰어오르면 통과하고, 내려오며 윗면에 올라선다", () => {
  const def = oneWay(["........", "........", "..----..", "........", "########"], { x: 100, y: 4 * TS - 14 }, { x: 0, y: -700 });
  const seen = walk(def, 0, 90);
  const rise = seen.findIndex((e) => e.vel.y >= 0);
  assert.ok(seen.slice(0, rise).every((e) => !e.onGround), "올라가는 동안 붙잡지 않는다");
  assert.ok(Math.min(...seen.map(bottom)) < 2 * TS, `윗면 위로 뚫고 올라갔다 (가장 높을 때 발 ${Math.min(...seen.map(bottom))})`);
  const last = seen[seen.length - 1];
  assert.equal(last.onGround, true);
  assert.equal(bottom(last), 2 * TS, `내려오며 윗면에 섰다 (발 ${bottom(last)})`);
});

test("platform 타일: 옆에서 걸어 들어가면 막지 않고 지나간다", () => {
  const def = oneWay(["........", "........", "...--...", "########"], { x: 16, y: 3 * TS - 14 });
  const seen = walk(def, 120, 90);
  for (let i = 1; i < seen.length; i++) assert.ok(seen[i].pos.x > seen[i - 1].pos.x, `틱 ${i}: 앞으로 간다 (x ${seen[i].pos.x})`);
  assert.ok(seen.every((e) => bottom(e) === 3 * TS && e.onGround), "바닥 높이 그대로 (발판 위로 끌어올리지 않는다)");
  assert.ok(seen[seen.length - 1].pos.x > 5 * TS, "platform 칸을 지나갔다");
});

test("검증: platform 은 solid·slope·prefab 과 함께 쓰지 않는다", () => {
  for (const extra of [{ solid: true }, { slope: "up" as const }, { prefab: "hero" }]) {
    const def = world(HILL);
    def.tilemap!.legend["-"] = { platform: true, ...extra };
    assert.match(validateDef(def, builtinSystems).join("\n"), /platform: solid·slope·prefab/, JSON.stringify(extra));
  }
  const ok = world(HILL);
  ok.tilemap!.legend["-"] = { platform: true };
  assert.deepEqual(validateDef(ok, builtinSystems), []);
});
