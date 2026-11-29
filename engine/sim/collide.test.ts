// moveAndCollide 의 경사 타일·움직이는 발판 시나리오 테스트.
import assert from "node:assert/strict";
import { test } from "node:test";
import { has } from "./components.ts";
import { core, entities } from "./ecs.ts";
import { system } from "./params.ts";
import { builtinSystems } from "./systems.ts";
import { validateDef } from "./validate.ts";
import { createState, hashState, step } from "./world.ts";
import type { Entity, GameDef, State, SystemRef } from "./types.ts";

const TS = 32;
const world = (rows: string[], extra: Partial<GameDef> = {}): GameDef => ({
  id: "g",
  title: "g",
  description: "g",
  tickRate: 60,
  world: { width: rows[0].length * TS, height: rows.length * TS, background: "#000" },
  actions: {},
  vars: {},
  components: { hero: {}, plat: {} },
  prefabs: {
    hero: { components: { hero: {} }, collider: { w: 20, h: 28 } },
    plat: { components: { plat: {} }, collider: { w: 64, h: 8 } },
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
const bottom = (e: Entity) => e.pos.y + e.collider.h / 2;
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

test("경사: 꼭대기 옆 칸에 닿는 틱이 어디서 오든 (빠르기·출발 자리) 멈추거나 튀어 오르지 않고 올라선다", () => {
  for (const vx of [120, 200, 300, 400])
    for (const x of [16, 17, 19.5, 21]) {
      const def = world(HILL, { initial: [{ prefab: "hero", pos: { x, y: 3 * TS - 14 } }], systems: physics });
      const seen = walk(def, vx, 40);
      for (const [i, e] of seen.entries()) {
        if (e.pos.x > 5 * TS) break;
        assert.equal(e.onGround, true, `vx ${vx}, 출발 ${x}, 틱 ${i}: 땅에 붙어 있다 (x ${e.pos.x}, 발 ${bottom(e)})`);
        if (i > 0) assert.ok(e.pos.x > seen[i - 1].pos.x, `vx ${vx}, 출발 ${x}, 틱 ${i}: 앞으로 간다`);
      }
    }
});

test("경사: 왼쪽으로 내려오는 쪽 꼭대기에 닿을 때도 (빠르기·출발 자리) 멈추거나 튀어 오르지 않고 올라선다", () => {
  for (const vx of [120, 200, 300, 400])
    for (const x of [7 * TS + 16, 7 * TS + 15, 7 * TS + 12.5, 7 * TS + 11]) {
      const def = world(HILL, { initial: [{ prefab: "hero", pos: { x, y: 3 * TS - 14 } }], systems: physics });
      const seen = walk(def, -vx, 40);
      for (const [i, e] of seen.entries()) {
        if (e.pos.x < 3 * TS) break;
        assert.equal(e.onGround, true, `vx -${vx}, 출발 ${x}, 틱 ${i}: 땅에 붙어 있다 (x ${e.pos.x}, 발 ${bottom(e)})`);
        if (i > 0) assert.ok(e.pos.x < seen[i - 1].pos.x, `vx -${vx}, 출발 ${x}, 틱 ${i}: 앞으로 간다`);
      }
    }
});

test("경사: 경사 반대쪽(빈 공중)에서 꼭대기 칸 옆면에 부딪히면 윗면으로 끌어올리지 않고 막혀 떨어진다", () => {
  // 블록 왼쪽은 절벽, 오른쪽은 내리막. 블록 윗면보다 조금 아래에서 오른쪽으로 날아와 옆면에 부딪힌다
  const rows = ["........", "........", "........", "..#\\....", "########"];
  for (const [vx, vy] of [[300, 0], [700, 200], [400, 100]]) {
    const def = world(rows, { initial: [{ prefab: "hero", pos: { x: 20, y: 86.6 }, vel: { x: vx, y: vy } }], systems: physics });
    let s = createState(def, 1);
    for (let i = 0; i < 30; i++) {
      s = step(def, builtinSystems, s, []);
      const e = hero(s);
      assert.ok(!(e.pos.x + e.collider.w / 2 > 2 * TS && bottom(e) <= 3 * TS + 0.01 && e.pos.x < 4 * TS), `vx ${vx}, 틱 ${i}: 블록 윗면으로 올라서지 않는다 (x ${e.pos.x}, 발 ${bottom(e)})`);
    }
  }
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
  const up = world(HILL, { prefabs: { ...world(HILL).prefabs, hero: { components: { hero: {} }, collider: { w: 20, h: 28 }, vel: { x: 0, y: -500 } } }, initial: [{ prefab: "hero", pos: { x: 80, y: 3 * TS - 14 } }], systems: physics });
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
      hero: { components: { hero: {} }, collider: { w: 20, h: 28 }, vel: heroVel },
      plat: { components: { plat: {} }, collider: { w: 64, h: 8 }, vel: platVel },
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
    assert.ok(h.pos.y - h.collider.h / 2 >= 2 * TS - 0.01, `틱 ${i}: 머리가 천장(y ${2 * TS}) 아래 (머리 ${h.pos.y - h.collider.h / 2})`);
  }
});

// platform 타일: 발판 엔티티와 같은 규칙 (위에서만 밟힌다)
const oneWay = (rows: string[], at: { x: number; y: number }, vel = { x: 0, y: 0 }) =>
  world(rows, {
    tilemap: { tileSize: TS, legend: { "#": { solid: true }, "-": { platform: true }, "/": { slope: "up" } }, rows },
    prefabs: { ...world(rows).prefabs, hero: { components: { hero: {} }, collider: { w: 20, h: 28 }, vel } },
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

// 터널링: 한 틱 이동이 타일·몸보다 길어도 뚫지 않는다
test("터널링: 아주 빠르게 떨어져도 한 칸 두께 바닥·platform 타일을 뚫지 않는다", () => {
  for (const floor of ["#", "-"]) {
    const rows = ["........", "........", "........", "........", floor.repeat(8), "........", "........", "........"];
    const def = oneWay(rows, { x: 100, y: 4 * TS - 24 }, { x: 0, y: 6000 }); // 바닥 10px 위에서 한 틱 100px: 바닥(32px)+몸(28px)보다 길다
    const seen = walk(def, 0, 10);
    for (const [i, e] of seen.entries()) assert.ok(bottom(e) <= 4 * TS + 0.01, `${floor} 틱 ${i}: 바닥 아래로 빠지지 않는다 (발 ${bottom(e)})`);
    assert.equal(bottom(seen[seen.length - 1]), 4 * TS, `${floor}: 바닥 윗면에 섰다`);
    assert.equal(seen[seen.length - 1].onGround, true);
  }
});

test("터널링: 아주 빠르게 옆으로 달려도 한 칸 두께 벽을 뚫지 않는다", () => {
  for (const vx of [6000, -6000]) {
    const def = oneWay(["........", "....#...", "....#...", "########"], { x: vx > 0 ? 48 : 7 * TS - 16, y: 3 * TS - 14 });
    const seen = walk(def, vx, 10);
    for (const [i, e] of seen.entries()) assert.ok(vx > 0 ? e.pos.x + 10 <= 4 * TS + 0.01 : e.pos.x - 10 >= 5 * TS - 0.01, `vx ${vx} 틱 ${i}: 벽 앞에 멈춘다 (x ${e.pos.x})`);
  }
});

test("터널링: 아주 빠르게 떨어져도 경사를 뚫지 않고 표면에 내려앉는다", () => {
  const def = oneWay(["........", "........", "........", "........", "..../...", "########"], { x: 4 * TS + 16, y: 20 }, { x: 0, y: 6000 });
  const last = walk(def, 0, 10).at(-1)!;
  assert.equal(last.onGround, true);
  assert.ok(Math.abs(bottom(last) - (5 * TS - 16)) < 0.01, `경사 표면 위 (발 ${bottom(last)})`);
});

// overlap: 원·사각 정확 판정과 빠른 총알
const hits = (prefabs: GameDef["prefabs"], initial: GameDef["initial"], ticks = 1) => {
  const def = world(["........"], { world: { width: 2000, height: 2000, background: "#000" }, tilemap: undefined, components: { shot: {}, foe: {} }, prefabs, initial, systems: [{ use: "move" }, { use: "overlap", with: { a: "shot", b: "foe", event: "hit" } }] });
  let s = createState(def, 1);
  let n = 0;
  for (let i = 0; i < ticks; i++) (s = step(def, builtinSystems, s, [])), (n += s.events.filter((e) => e.type === "hit").length);
  return n;
};

test("overlap: 빠른 총알이 한 틱에 얇은 적을 건너뛰지 않는다", () => {
  const prefabs = {
    shot: { components: { shot: {} }, collider: { shape: "circle" as const, w: 4, h: 4 }, vel: { x: 1800, y: 0 } }, // 한 틱 30px
    foe: { components: { foe: {} }, collider: { w: 4, h: 40 } },
  };
  // 총알이 적 바로 앞(왼쪽 20px)에서 출발: 다음 틱 끝에는 적 오른쪽 10px 에 있다
  assert.equal(hits(prefabs, [{ prefab: "shot", pos: { x: 80, y: 100 } }, { prefab: "foe", pos: { x: 100, y: 100 } }], 3), 1, "지나가며 한 번 맞는다");
  // 비껴가는 총알은 맞지 않는다
  assert.equal(hits(prefabs, [{ prefab: "shot", pos: { x: 80, y: 125 } }, { prefab: "foe", pos: { x: 100, y: 100 } }], 3), 0, "비껴가면 안 맞는다");
});

test("overlap: 원과 사각형은 모서리 근처에서 정확히 판정한다", () => {
  const prefabs = {
    shot: { components: { shot: {} }, collider: { shape: "circle" as const, w: 20, h: 20 } }, // 반지름 10
    foe: { components: { foe: {} }, collider: { w: 40, h: 40 } }, // 모서리 (120, 120)
  };
  const at = (x: number, y: number) => hits(prefabs, [{ prefab: "shot", pos: { x, y } }, { prefab: "foe", pos: { x: 100, y: 100 } }]);
  assert.equal(at(128, 128), 0, "모서리에서 대각선 11.3px: AABB 로는 겹치지만 원은 닿지 않는다");
  assert.equal(at(127, 127), 1, "모서리에서 대각선 9.9px: 닿는다");
  assert.equal(at(129, 100), 1, "변 바로 옆 9px: 닿는다");
  assert.equal(at(131, 100), 0, "변에서 11px: 안 닿는다");
  assert.equal(at(100, 100), 1, "원 중심이 사각형 안");
  // 순서를 바꿔도 같다 (a 가 사각, b 가 원)
  const swapped = { shot: { components: { shot: {} }, collider: { w: 40, h: 40 } }, foe: { components: { foe: {} }, collider: { shape: "circle" as const, w: 20, h: 20 } } };
  assert.equal(hits(swapped, [{ prefab: "shot", pos: { x: 100, y: 100 } }, { prefab: "foe", pos: { x: 128, y: 128 } }]), 0);
  assert.equal(hits(swapped, [{ prefab: "shot", pos: { x: 100, y: 100 } }, { prefab: "foe", pos: { x: 127, y: 127 } }]), 1);
});

test("터널링: 조각으로 나눠 움직여도 바닥 위에서는 매 틱 onGround, 빠른 착지 틱에 landEvent", () => {
  // 한 칸 바닥 위를 틱당 50px 로 달린다 (조각 여러 개)
  const run = walk(oneWay(["................", "................", "################"], { x: 16, y: 2 * TS - 14 }), 3000, 8);
  for (const [i, e] of run.entries()) assert.equal(e.onGround, true, `틱 ${i}: 바닥 위 (x ${e.pos.x})`);
  // 바닥 16px 위에서 틱당 50px 로 떨어지면 첫 조각에서 착지: 그 틱에 onGround·land
  const def = oneWay(["........", "........", "........", "########"], { x: 100, y: 3 * TS - 14 - 16 }, { x: 0, y: 3000 });
  const d = { ...def, systems: [physics[0], { use: "moveAndCollide", with: { tag: "hero", platforms: "plat", landEvent: "land" } }] };
  const s = step(d, builtinSystems, createState(d, 1), []);
  assert.equal(hero(s).onGround, true, "착지한 틱에 땅 위");
  assert.equal(bottom(hero(s)), 3 * TS);
  assert.deepEqual(s.events.map((e) => e.type), ["land"], "착지 틱에 landEvent");
});

test("터널링: 내려가는 발판에 앞 조각에서 착지하면 남은 조각 동안 실려 가 틱 끝에도 발판 위", () => {
  const def = platWorld({ x: 0, y: 300 }, { x: 100, y: 150 - 4 - 14 - 10 }, { x: 0, y: 3000 });
  let s = createState(def, 1);
  for (let i = 0; i < 5; i++) {
    s = step(def, builtinSystems, s, []);
    assert.equal(hero(s).onGround, true, `틱 ${i}: 발판 위`);
    assert.ok(Math.abs(bottom(hero(s)) - (plat(s).pos.y - 4)) < 0.01, `틱 ${i}: 윗면에 붙어 있다 (발 ${bottom(hero(s))}, 윗면 ${plat(s).pos.y - 4})`);
  }
});

test("터널링: 조각으로 나눠 빠르게 언덕을 넘어도 내리막 표면에 붙고, 턱을 벗어난 틱에는 공중", () => {
  const hill = ["................", "................", "....../##\\......", "################"];
  for (const vx of [1500, -1500]) {
    const def = world(hill, { initial: [{ prefab: "hero", pos: { x: vx > 0 ? 16 : 15 * TS + 16, y: 3 * TS - 14 } }], systems: physics });
    const seen = walk(def, vx, 18); // 틱당 25px: 조각 2개
    // 언덕 위(오르막·꼭대기·내리막 칸)에 있는 동안 내내 표면에 붙어 있다 (내리막 끝에서 평지로 내려설 때 한 틱 뜨는 것은 조각과 상관없는 예전 동작)
    const onHill = seen.filter((e) => e.pos.x >= 6 * TS && e.pos.x <= 10 * TS);
    assert.ok(onHill.length >= 4, `언덕 위 틱이 충분하다 (${onHill.length})`);
    // 중심 아래 표면 높이: 오르막 칸(6)은 오른쪽으로 올라가고, 꼭대기(7·8)는 64, 내리막 칸(9)은 내려간다
    const surface = (x: number) => Math.min(x < 7 * TS ? 3 * TS - (x - 6 * TS) : x < 9 * TS ? 2 * TS : 2 * TS + (x - 9 * TS), 3 * TS);
    for (const e of onHill) {
      assert.equal(e.onGround, true, `vx ${vx}: 언덕 위에서 땅에 붙어 있다 (x ${e.pos.x}, 발 ${bottom(e)})`);
      assert.ok(Math.abs(bottom(e) - surface(e.pos.x)) < 0.01, `vx ${vx}: 발이 중심 아래 표면에 있다 (x ${e.pos.x}, 발 ${bottom(e)})`);
    }
    assert.equal(Math.min(...seen.map(bottom)), 2 * TS, `vx ${vx}: 언덕 꼭대기를 지났다`);
  }
  // 한 칸 높은 턱 위를 틱당 50px 로 달려 끝을 벗어나면 그 틱에 공중
  const ledge = world(["................", "................", "####............", "################"], { initial: [{ prefab: "hero", pos: { x: 16, y: 2 * TS - 14 } }], systems: physics });
  const off = walk(ledge, 3000, 4).find((e) => e.pos.x - 10 > 4 * TS);
  assert.ok(off, "턱을 벗어났다");
  assert.equal(off.onGround, false, `턱을 벗어난 틱에는 공중 (x ${off.pos.x})`);
});

// overlap 진입·이탈: 지난 틱 쌍을 state.touching 에 두고 비교한다
const zoneWorld = (heroVel: number, extra: Partial<GameDef> = {}) =>
  world(["........"], {
    world: { width: 400, height: 100, background: "#000" },
    tilemap: undefined,
    components: { hero: {}, zone: {} },
    prefabs: { hero: { components: { hero: {} }, collider: { w: 10, h: 10 }, vel: { x: heroVel, y: 0 } }, zone: { components: { zone: {} }, collider: { w: 40, h: 40 } } },
    initial: [{ prefab: "hero", pos: { x: 20, y: 50 } }, { prefab: "zone", pos: { x: 100, y: 50 } }],
    systems: [{ use: "move" }, { use: "overlap", with: { a: "hero", b: "zone", event: "inside", enterEvent: "enter", exitEvent: "exit" } }],
    ...extra,
  });
const timeline = (def: GameDef, ticks: number) => {
  let s = createState(def, 1);
  const out: string[] = [];
  for (let i = 0; i < ticks; i++) {
    s = step(def, builtinSystems, s, []);
    for (const e of s.events) out.push(`${i}:${e.type}`);
  }
  return { s, out };
};

test("overlap 진입·이탈: 들어간 틱에 enter 한 번, 겹친 동안 매 틱 event, 나간 틱에 exit 한 번", () => {
  const { out } = timeline(zoneWorld(600), 30); // 틱당 10px: x 75~125 구간(가장자리 포함 75 < x < 125)을 지난다
  const enters = out.filter((e) => e.endsWith(":enter")), exits = out.filter((e) => e.endsWith(":exit")), inside = out.filter((e) => e.endsWith(":inside"));
  assert.equal(enters.length, 1, out.join(" "));
  assert.equal(exits.length, 1, out.join(" "));
  assert.ok(inside.length >= 4, `안에 있는 동안 매 틱 (${inside.length})`);
  const tick = (e: string) => Number(e.split(":")[0]);
  assert.equal(tick(enters[0]), tick(inside[0]), "enter 는 처음 겹친 틱");
  assert.equal(tick(exits[0]), tick(inside[inside.length - 1]) + 1, "exit 는 처음 떨어진 틱");
});

test("overlap 진입·이탈: 한쪽이 사라져도 exit, 씬에 다시 들어가면 겹침을 잊고 다시 enter", () => {
  const still = zoneWorld(0, { initial: [{ prefab: "hero", pos: { x: 100, y: 50 } }, { prefab: "zone", pos: { x: 100, y: 50 } }] });
  const killer = { ...builtinSystems, kill: system({}, "3틱째 zone 삭제", (ctx) => { if (ctx.game.tick === 3) for (const { t, row } of ctx.rows("zone")) ctx.destroy(t.ids[row]); }) };
  const d = { ...still, systems: [{ use: "kill" }, ...still.systems] };
  let s = createState(d, 1);
  const types: string[] = [];
  for (let i = 0; i < 6; i++) (s = step(d, killer, s, [])), types.push(s.events.map((e) => e.type).join("+") || "-");
  assert.deepEqual(types, ["inside+enter", "inside", "inside", "exit", "-", "-"]);
  assert.deepEqual(s.touching, {}, "쌍이 없으면 키를 지운다");
  // 씬: 같은 씬으로 다시 들어가면 겹친 채 시작해도 다시 enter
  const scened: GameDef = { ...still, scenes: { a: {} }, startScene: "a", systems: [{ use: "again" }, ...still.systems] };
  const again = { ...builtinSystems, again: system({}, "2틱째 같은 씬 다시", (ctx) => { if (ctx.game.tick === 2) ctx.goto("a"); }) };
  s = createState(scened, 1);
  const seen: string[] = [];
  for (let i = 0; i < 5; i++) (s = step(scened, again, s, [])), seen.push(s.events.map((e) => e.type).join("+") || "-");
  assert.ok(seen[0].includes("enter") && seen.slice(3).some((x) => x.includes("enter")), `씬 다시 들어간 뒤 enter (${seen.join(" ")})`);
  assert.ok(!seen.some((x) => x.includes("exit")), "씬이 바뀌어도 exit 는 내지 않는다");
});

test("overlap 진입·이탈: state.touching 은 JSON 으로 저장했다 이어도 같은 결과 (스냅샷·리플레이)", () => {
  const def = zoneWorld(600);
  let s = createState(def, 1);
  for (let i = 0; i < 8; i++) s = step(def, builtinSystems, s, []);
  assert.ok(Object.keys(s.touching).length === 1, `겹친 채 멈춘다 (${JSON.stringify(s.touching)})`);
  let copy = JSON.parse(JSON.stringify(s)) as State;
  for (let i = 0; i < 10; i++) (s = step(def, builtinSystems, s, [])), (copy = step(def, builtinSystems, copy, []));
  assert.equal(hashState(copy), hashState(s));
});

test("검증: overlap 은 event·enterEvent·exitEvent 중 하나 이상", () => {
  const def = zoneWorld(0);
  def.systems = [{ use: "overlap", with: { a: "hero", b: "zone" } }];
  assert.match(validateDef(def, builtinSystems).join("\n"), /event·enterEvent·exitEvent 중 하나 이상/);
  def.systems = [{ use: "overlap", with: { a: "hero", b: "zone", enterEvent: "enter" } }];
  assert.deepEqual(validateDef(def, builtinSystems), []);
});

test("touchHazard: hazard 타일에 닿아 있는 동안 매 틱 이벤트, 떨어지면 없다", () => {
  const d = world(["....", "..^.", "####"]);
  d.tilemap!.legend["^"] = { hazard: true };
  d.systems = [{ use: "touchHazard", with: { tag: "hero", event: "spiked" } }];
  // 바닥 위(아래 변 64): x 40 은 가시 칸(64~96)과 떨어져 있고, x 60 은 오른쪽 변 70 이 걸친다
  d.initial = [{ prefab: "hero", pos: { x: 40, y: 50 } }];
  assert.deepEqual(validateDef(d, builtinSystems), []);
  assert.deepEqual(step(d, builtinSystems, createState(d, 1), []).events, []);
  d.initial = [{ prefab: "hero", pos: { x: 60, y: 50 } }];
  let s = step(d, builtinSystems, createState(d, 1), []);
  const id = hero(s).id;
  assert.deepEqual(s.events.map((e) => [e.type, e.a]), [["spiked", id]]);
  s = step(d, builtinSystems, s, []);
  assert.deepEqual(s.events.map((e) => [e.type, e.a]), [["spiked", id]], "닿아 있는 동안 매 틱");
});

test("outside: sides 로 고른 변으로 나간 것만, destroy 없이는 지우지 않고 매 틱 이벤트 (낙사)", () => {
  const d = world(["....", "....", "...."]); // 128×96
  d.systems = [{ use: "outside", with: { tag: "hero", sides: ["bottom"], margin: 14, event: "fell" } }];
  // 키 28: 중심이 96+14 를 넘으면 몸 전체가 월드 아래. 왼쪽으로 나간 것은 bottom 이 아니라 세지 않는다
  d.initial = [{ prefab: "hero", pos: { x: 50, y: 110 } }, { prefab: "hero", pos: { x: 50, y: 110.5 } }, { prefab: "hero", pos: { x: -100, y: 50 } }];
  assert.deepEqual(validateDef(d, builtinSystems), []);
  let s = step(d, builtinSystems, createState(d, 1), []);
  const fallen = entities(s).find((e) => e.pos.y === 110.5);
  assert.deepEqual(s.events.map((e) => [e.type, e.a]), [["fell", fallen?.id]]);
  s = step(d, builtinSystems, s, []);
  assert.equal(s.events.length, 1, "남아 있으니 다음 틱에도");
  assert.equal(entities(s).length, 3, "destroy 가 없으면 지우지 않는다");
  d.systems = [{ use: "outside", with: { tag: "hero", sides: ["left"], destroy: true } }];
  assert.deepEqual(entities(step(d, builtinSystems, createState(d, 1), [])).map((e) => e.pos.x), [50, 50], "left 로 나간 것만 지운다");
});

test("검증: outside 는 event 나 destroy 중 하나 이상", () => {
  const d = world(["....", "####"]);
  d.initial = [{ prefab: "hero", pos: { x: 50, y: 10 } }];
  d.systems = [{ use: "outside", with: { tag: "hero" } }];
  assert.match(validateDef(d, builtinSystems).join("\n"), /systems\[0\]: outside 의 event 나 destroy: true 중 하나 이상이 필요/);
  d.systems = [{ use: "outside", with: { tag: "hero", destroy: true, sides: [] } }];
  assert.match(validateDef(d, builtinSystems).join("\n"), /systems\[0\]: outside 의 sides 가 비어 있다/);
  d.systems = [{ use: "outside", with: { tag: "hero", destroy: true } }];
  assert.deepEqual(validateDef(d, builtinSystems), []);
});
