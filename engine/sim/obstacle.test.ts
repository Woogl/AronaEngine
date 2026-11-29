// moveAndCollide 의 막는 엔티티(obstacles·pushables) 시나리오 테스트: 사방에서 막기·위에 서기·밀기·서로 막기·움직이는 벽·격자.
import assert from "node:assert/strict";
import { test } from "node:test";
import { has } from "./components.ts";
import { core, entities } from "./ecs.ts";
import { obstacleField } from "./obstacle.ts";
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
  components: { hero: {}, foe: {}, wall: {}, crate: {}, ghost: {} },
  prefabs: {
    hero: { components: { hero: {} }, collider: { w: 20, h: 28 } },
    foe: { components: { foe: {} }, collider: { w: 20, h: 20 } },
    ghost: { components: { ghost: {} }, collider: { w: 20, h: 20 } },
    wall: { components: { wall: {} }, collider: { w: 32, h: 32 } },
    crate: { components: { crate: {} }, collider: { w: 32, h: 32 } },
  },
  initial: [],
  tilemap: { tileSize: TS, legend: { "#": { solid: true } }, rows },
  systems: [],
  ...extra,
});
const OPEN = ["..........", "..........", "..........", "..........", ".........."];
const FLOOR = ["..........", "..........", "..........", "##########"];
const one = (s: State, tag: string, nth = 0): Entity => {
  const e = entities(s).filter((x) => has(x, tag))[nth];
  assert.ok(e, `${tag} 가 있다`);
  return e;
};
const left = (e: Entity) => e.pos.x - e.collider.w / 2;
const right = (e: Entity) => e.pos.x + e.collider.w / 2;
const top = (e: Entity) => e.pos.y - e.collider.h / 2;
const bottom = (e: Entity) => e.pos.y + e.collider.h / 2;
const apart = (a: Entity, b: Entity) => Math.abs(a.pos.x - b.pos.x) * 2 >= a.collider.w + b.collider.w - 0.01 || Math.abs(a.pos.y - b.pos.y) * 2 >= a.collider.h + b.collider.h - 0.01;

/** tag 엔티티의 속도를 매 틱 vel 로 두고 (vy 를 안 주면 그대로: 중력) n 틱 진행, 틱마다 State 를 모은다 */
function run(def: GameDef, drive: Record<string, { vx?: number; vy?: number }>, n: number) {
  const systems = {
    ...builtinSystems,
    keep: system({}, "tag 마다 속도를 고정", (ctx) => {
      for (const [tag, v] of Object.entries(drive))
        for (const t of ctx.tables(tag))
          for (let r = 0; r < t.ids.length; r++) {
            if (v.vx !== undefined) core(t).vx[r] = v.vx;
            if (v.vy !== undefined) core(t).vy[r] = v.vy;
          }
    }),
  };
  const d = { ...def, systems: [{ use: "keep", with: {} }, ...def.systems] };
  assert.deepEqual(validateDef(d, systems), [], "정의가 검증을 통과한다");
  let s = createState(d, 1);
  const seen: State[] = [];
  for (let i = 0; i < n; i++) seen.push((s = step(d, systems, s, [])));
  return seen;
}
const collide = (w: Record<string, unknown>): SystemRef => ({ use: "moveAndCollide", with: w });

test("막는 엔티티: 사방 어디서 와도 면에서 멈추고 겹치지 않는다", () => {
  for (const [vx, vy, from] of [[120, 0, { x: 60, y: 80 }], [-120, 0, { x: 260, y: 80 }], [0, 120, { x: 160, y: 10 }], [0, -120, { x: 160, y: 150 }]] as const) {
    const def = world(OPEN, { initial: [{ prefab: "hero", pos: from }, { prefab: "wall", pos: { x: 160, y: 80 } }], systems: [collide({ tag: "hero", obstacles: "wall" })] });
    const seen = run(def, { hero: { vx, vy } }, 90);
    const s = seen[seen.length - 1];
    const h = one(s, "hero"), w = one(s, "wall");
    if (vx > 0) assert.equal(right(h), left(w));
    if (vx < 0) assert.equal(left(h), right(w));
    if (vy > 0) assert.equal(bottom(h), top(w));
    if (vy < 0) assert.equal(top(h), bottom(w));
    for (const st of seen) assert.ok(apart(one(st, "hero"), one(st, "wall")), "겹친 틱이 없다");
    assert.deepEqual(w.pos, { x: 160, y: 80 }, "밀리지 않는 것은 그대로");
  }
});

test("막는 엔티티: 비스듬히 밀면 막히지 않은 축으로 미끄러진다", () => {
  const def = world(OPEN, { initial: [{ prefab: "hero", pos: { x: 60, y: 80 } }, { prefab: "wall", pos: { x: 160, y: 80 } }], systems: [collide({ tag: "hero", obstacles: "wall" })] });
  const seen = run(def, { hero: { vx: 120, vy: 60 } }, 60);
  const h = one(seen[seen.length - 1], "hero");
  assert.ok(h.pos.y > 110 && h.pos.x > 160, `벽 아래로 돌아 지나갔다 (${h.pos.x}, ${h.pos.y})`);
});

test("막는 엔티티: 줄마다 따로 고른다 (hero 는 막히고 ghost 는 지나간다)", () => {
  const def = world(OPEN, {
    initial: [{ prefab: "hero", pos: { x: 60, y: 60 } }, { prefab: "ghost", pos: { x: 60, y: 100 } }, { prefab: "wall", pos: { x: 160, y: 60 } }, { prefab: "wall", pos: { x: 160, y: 100 } }],
    systems: [collide({ tag: "hero", obstacles: "wall" }), collide({ tag: "ghost" })],
  });
  const s = run(def, { hero: { vx: 120 }, ghost: { vx: 120 } }, 90).pop()!;
  assert.equal(right(one(s, "hero")), 144);
  assert.ok(one(s, "ghost").pos.x > 200, "ghost 는 벽 엔티티를 지나간다");
});

test("막는 엔티티: 아주 빠른 몸도 얇은 것을 건너뛰지 않는다", () => {
  const def = world(OPEN, {
    prefabs: { hero: { components: { hero: {} }, collider: { w: 20, h: 28 } }, wall: { components: { wall: {} }, collider: { w: 2, h: 64 } } },
    components: { hero: {}, wall: {} },
    initial: [{ prefab: "hero", pos: { x: 40, y: 80 } }, { prefab: "wall", pos: { x: 200, y: 80 } }],
    systems: [collide({ tag: "hero", obstacles: "wall" })],
  });
  const s = run(def, { hero: { vx: 6000 } }, 5).pop()!;
  assert.equal(right(one(s, "hero")), 199);
});

test("막는 엔티티 위에 서기: 내내 onGround 이고, 나란한 상자의 이음매에 걸리지 않고, 머리로 받으면 막힌다", () => {
  const physics = [{ use: "gravity", with: { tag: "hero", g: 1500 } }, collide({ tag: "hero", obstacles: "crate" })];
  const crates = [0, 1, 2, 3].map((i) => ({ prefab: "crate", pos: { x: 80 + i * 32, y: 3 * TS - 16 } }));
  const def = world(FLOOR, { initial: [{ prefab: "hero", pos: { x: 80, y: 2 * TS - 14 } }, ...crates], systems: physics });
  const seen = run(def, { hero: { vx: 90 } }, 150);
  for (const [i, st] of seen.entries()) {
    const h = one(st, "hero");
    if (h.pos.x > 80 + 3 * 32) break;
    assert.equal(h.onGround, true, `틱 ${i}: 상자 위에 서 있다`);
    assert.equal(bottom(h), 2 * TS, `틱 ${i}: 발이 상자 윗면`);
    if (i > 0) assert.ok(h.pos.x > one(seen[i - 1], "hero").pos.x, `틱 ${i}: 이음매에 걸리지 않고 간다`);
  }
  const end = one(seen[seen.length - 1], "hero");
  assert.ok(end.pos.x > 200 && bottom(end) === 3 * TS && end.onGround, "상자 끝에서 내려와 바닥에 섰다");
  // 머리 위의 상자: 뛰어오르면 아랫면에서 멈추고 떨어진다
  const jump = world(FLOOR, { initial: [{ prefab: "hero", pos: { x: 80, y: 3 * TS - 14 }, vel: { x: 0, y: -500 } }, { prefab: "crate", pos: { x: 80, y: 20 } }], systems: physics });
  const up = run(jump, {}, 40);
  assert.equal(Math.min(...up.map((st) => top(one(st, "hero")))), 36, "상자 아랫면보다 올라가지 않는다");
  assert.equal(bottom(one(up[up.length - 1], "hero")), 3 * TS);
});

test("밀기: 상자를 밀고 가고, 상자가 벽 타일에 닿으면 미는 쪽도 멈춘다", () => {
  const rows = ["..........", ".........#", "..........", ".........."];
  const def = world(rows, { initial: [{ prefab: "hero", pos: { x: 40, y: 48 } }, { prefab: "crate", pos: { x: 120, y: 48 } }], systems: [collide({ tag: "hero", pushables: "crate" })] });
  const seen = run(def, { hero: { vx: 120 } }, 120);
  const mid = seen[40];
  assert.ok(one(mid, "crate").pos.x > 120, "상자가 밀렸다");
  assert.equal(right(one(mid, "hero")), left(one(mid, "crate")), "밀면서 붙어 간다");
  assert.equal(one(mid, "hero").vel.x, 120, "다 밀리는 동안에는 미는 쪽 속도가 그대로다");
  const s = seen[seen.length - 1];
  assert.equal(right(one(s, "crate")), 9 * TS, "상자는 벽 타일에서 멈춘다");
  assert.equal(right(one(s, "hero")), left(one(s, "crate")), "미는 쪽은 상자 뒤에서 멈춘다");
  assert.equal(one(s, "hero").vel.x, 0);
});

test("밀기: 상자는 다른 막는 엔티티와 다른 상자에 막히고, 미는 쪽이 아닌 줄의 엔티티는 밀지 못한다", () => {
  const sys = [collide({ tag: "hero", obstacles: "wall", pushables: "crate" }), collide({ tag: "foe", obstacles: ["crate", "wall"] })];
  // 상자 → 벽 엔티티
  let def = world(OPEN, { initial: [{ prefab: "hero", pos: { x: 40, y: 80 } }, { prefab: "crate", pos: { x: 100, y: 80 } }, { prefab: "wall", pos: { x: 220, y: 80 } }], systems: sys });
  let s = run(def, { hero: { vx: 120 } }, 120).pop()!;
  assert.equal(right(one(s, "crate")), left(one(s, "wall")));
  assert.equal(right(one(s, "hero")), left(one(s, "crate")));
  // 상자 → 상자 (한 번에 하나만 민다)
  def = world(OPEN, { initial: [{ prefab: "hero", pos: { x: 40, y: 80 } }, { prefab: "crate", pos: { x: 100, y: 80 } }, { prefab: "crate", pos: { x: 220, y: 80 } }], systems: sys });
  s = run(def, { hero: { vx: 120 } }, 120).pop()!;
  assert.equal(one(s, "crate", 1).pos.x, 220, "두 번째 상자는 그대로");
  assert.equal(right(one(s, "crate", 0)), left(one(s, "crate", 1)));
  // foe 줄은 crate 를 obstacles 로만 적었다: 밀지 못하고 막힌다
  def = world(OPEN, { initial: [{ prefab: "foe", pos: { x: 40, y: 80 } }, { prefab: "crate", pos: { x: 100, y: 80 } }], systems: sys });
  s = run(def, { foe: { vx: 120 } }, 60).pop()!;
  assert.equal(one(s, "crate").pos.x, 100);
  assert.equal(right(one(s, "foe")), left(one(s, "crate")));
});

test("밀기: 위아래로도 민다 (탑다운), 월드 좌우 끝에서 멈춘다", () => {
  let def = world(OPEN, { initial: [{ prefab: "hero", pos: { x: 80, y: 20 } }, { prefab: "crate", pos: { x: 80, y: 70 } }], systems: [collide({ tag: "hero", pushables: "crate" })] });
  let s = run(def, { hero: { vy: 60 } }, 30).pop()!;
  assert.ok(one(s, "crate").pos.y > 75, "아래로 밀렸다");
  assert.equal(bottom(one(s, "hero")), top(one(s, "crate")));
  def = world(OPEN, { initial: [{ prefab: "hero", pos: { x: 120, y: 80 } }, { prefab: "crate", pos: { x: 60, y: 80 } }], systems: [collide({ tag: "hero", pushables: "crate" })] });
  s = run(def, { hero: { vx: -120 } }, 90).pop()!;
  assert.equal(left(one(s, "crate")), 0, "상자는 월드 끝에서 멈춘다");
  assert.equal(left(one(s, "hero")), 32);
});

test("서로 막기: tag 와 obstacles 에 같은 컴포넌트를 적으면 마주 걸어와도 겹치지 않고, 뒤따르는 쪽은 앞을 지나치지 못한다", () => {
  const def = world(OPEN, {
    initial: [{ prefab: "foe", pos: { x: 40, y: 80 } }, { prefab: "foe", pos: { x: 280, y: 84 } }, { prefab: "hero", pos: { x: 160, y: 20 } }],
    systems: [collide({ tag: ["foe", "hero"], obstacles: ["foe", "hero"] })],
  });
  const seen = run(def, { foe: {}, hero: { vy: 60 } }, 1);
  assert.ok(seen.length === 1);
  // 왼쪽 foe 는 오른쪽으로, 오른쪽 foe 는 왼쪽으로, hero 는 그 사이로 내려온다
  const systems = {
    ...builtinSystems,
    steer: system({}, "가운데(160, 80)로 모인다", (ctx) => {
      for (const t of ctx.tables(["foe", "hero"]))
        for (let r = 0; r < t.ids.length; r++) {
          const c = core(t);
          c.vx[r] = Math.sign(160 - c.x[r]) * 90;
          c.vy[r] = Math.sign(80 - c.y[r]) * 90;
        }
    }),
  };
  const d = { ...def, systems: [{ use: "steer", with: {} }, ...def.systems] };
  let s = createState(d, 1);
  for (let i = 0; i < 240; i++) {
    s = step(d, systems, s, []);
    const all = entities(s);
    for (const a of all) for (const b of all) if (a.id < b.id) assert.ok(apart(a, b), `틱 ${i}: ${a.id}·${b.id} 가 겹치지 않는다`);
  }
  const xs = entities(s).filter((e) => has(e, "foe")).map((e) => e.pos.x);
  assert.ok(xs[0] < xs[1], "서로 지나치지 못했다");
});

test("움직이는 벽: 서 있는 몸을 밀고 간다. 벽 타일에 끼이면 타일 속으로 밀어 넣지 않고, 끼인 몸은 걸어 나올 수 있다", () => {
  const rows = ["..........", "......#...", "..........", ".........."];
  const sys = [{ use: "move", with: { tag: "wall" } }, collide({ tag: "hero", obstacles: "wall" })];
  const def = world(rows, { initial: [{ prefab: "wall", pos: { x: 40, y: 48 }, vel: { x: 60, y: 0 } }, { prefab: "hero", pos: { x: 120, y: 48 } }], systems: sys });
  const seen = run(def, {}, 200);
  const pushed = seen[80];
  assert.equal(left(one(pushed, "hero")), right(one(pushed, "wall")), "벽 앞면에 붙어 밀려 간다");
  assert.ok(one(pushed, "hero").pos.x > 125);
  for (const st of seen) assert.ok(right(one(st, "hero")) <= 6 * TS, "타일 속으로 들어가지 않는다");
  const s = seen[seen.length - 1];
  assert.ok(left(one(s, "wall")) > left(one(s, "hero")), "벽이 끼인 몸을 지나갔다");
  // 겹친 채 시작해도: 뺄 수 있으면 빼낸다
  const stuck = world(OPEN, { initial: [{ prefab: "wall", pos: { x: 160, y: 80 } }, { prefab: "hero", pos: { x: 150, y: 80 } }], systems: [collide({ tag: "hero", obstacles: "wall" })] });
  const out = run(stuck, {}, 2).pop()!;
  assert.ok(apart(one(out, "hero"), one(out, "wall")), "겹친 몸을 빼낸다");
  assert.equal(right(one(out, "hero")), left(one(out, "wall")), "가까운 쪽(왼쪽)으로");
});

test("pass.ticks: 그동안은 막는 엔티티를 지나가고 (막지도 않는다), 끝났을 때 겹쳐 있으면 밖으로 밀려난다", () => {
  const sys = [collide({ tag: ["hero", "foe"], obstacles: ["wall", "hero", "foe"] }), { use: "countdown", with: { field: "pass.ticks" } }];
  const hero = (ticks: number) => ({ hero: { components: { hero: {}, pass: { ticks } }, collider: { w: 20, h: 28 } } });
  const base = world(OPEN);
  // 벽 엔티티 한가운데에서 pass 가 끝난다: 그 틱까지는 지나가고, 끝나면 가까운 쪽으로 밀려난다
  let def = world(OPEN, { prefabs: { ...base.prefabs, ...hero(27) }, initial: [{ prefab: "hero", pos: { x: 100, y: 80 } }, { prefab: "wall", pos: { x: 160, y: 80 } }], systems: sys });
  let seen = run(def, { hero: { vx: 120 } }, 40);
  assert.ok(!apart(one(seen[26], "hero"), one(seen[26], "wall")), "pass 동안에는 겹쳐 지나간다");
  for (const st of seen.slice(28)) assert.ok(apart(one(st, "hero"), one(st, "wall")), "끝나면 밖으로 나와 있다");
  // pass 인 몸은 막지도 않는다: foe 가 그 자리를 지나간다
  def = world(OPEN, { prefabs: { ...base.prefabs, ...hero(600) }, initial: [{ prefab: "hero", pos: { x: 160, y: 80 } }, { prefab: "foe", pos: { x: 60, y: 80 } }], systems: sys });
  seen = run(def, { foe: { vx: 120 } }, 120);
  assert.ok(one(seen[seen.length - 1], "foe").pos.x > 250, "foe 가 pass 인 hero 를 지나갔다");
  // pass 가 없으면 막힌다
  def = world(OPEN, { prefabs: { ...base.prefabs, ...hero(0) }, initial: [{ prefab: "hero", pos: { x: 160, y: 80 } }, { prefab: "foe", pos: { x: 60, y: 80 } }], systems: sys });
  seen = run(def, { foe: { vx: 120 } }, 120);
  assert.equal(right(one(seen[seen.length - 1], "foe")), left(one(seen[seen.length - 1], "hero")));
});

test("움직이는 바닥: 옆으로 가면 실려 가고, 오르내려도 내내 onGround", () => {
  const physics = [{ use: "move", with: { tag: "wall" } }, { use: "gravity", with: { tag: "hero", g: 1500 } }, collide({ tag: "hero", obstacles: "wall" })];
  for (const vel of [{ x: 60, y: 0 }, { x: 0, y: -60 }, { x: 0, y: 60 }, { x: -45, y: 45 }]) {
    const def = world(["..........", "..........", "..........", "..........", "..........", ".........."], {
      initial: [{ prefab: "wall", pos: { x: 160, y: 100 }, vel }, { prefab: "hero", pos: { x: 160, y: 84 - 14 } }],
      systems: physics,
    });
    const seen = run(def, {}, 40);
    // 처음 몇 틱은 내려앉는 중 (시작할 때는 onGround 가 아니다)
    const settle = 3;
    const offset = one(seen[settle], "hero").pos.x - one(seen[settle], "wall").pos.x;
    for (const [i, st] of seen.entries()) {
      if (i < settle) continue;
      const h = one(st, "hero"), w = one(st, "wall");
      assert.equal(h.onGround, true, `vel ${vel.x},${vel.y} 틱 ${i}: 바닥 위에 서 있다`);
      assert.ok(Math.abs(bottom(h) - top(w)) < 0.01, `vel ${vel.x},${vel.y} 틱 ${i}: 발이 윗면 (${bottom(h)} / ${top(w)})`);
      assert.ok(Math.abs(h.pos.x - w.pos.x - offset) < 0.01, `vel ${vel.x},${vel.y} 틱 ${i}: 함께 간다 (${h.pos.x - w.pos.x})`);
    }
  }
});

test("중력을 받는 상자: 밀려서 턱을 벗어나면 떨어지고, 상자끼리 쌓인다", () => {
  const rows = ["..........", "..........", "#####.....", "#####.....", "##########"];
  const def = world(rows, {
    initial: [{ prefab: "hero", pos: { x: 30, y: 2 * TS - 14 } }, { prefab: "crate", pos: { x: 100, y: 2 * TS - 16 } }, { prefab: "crate", pos: { x: 290, y: 4 * TS - 16 } }],
    systems: [{ use: "gravity", with: { tag: ["hero", "crate"], g: 1500 } }, collide({ tag: "crate", obstacles: "crate" }), collide({ tag: "hero", pushables: "crate" })],
  });
  const seen = run(def, { hero: { vx: 100 } }, 120);
  const s = seen[seen.length - 1];
  const first = one(s, "crate", 0);
  assert.ok(first.pos.x > 5 * TS && bottom(first) === 4 * TS, `턱에서 밀려 바닥에 떨어졌다 (${first.pos.x}, ${bottom(first)})`);
  // 떨어진 상자 위로 하나 더 떨어뜨리면 쌓인다
  const stack = world(rows, {
    initial: [{ prefab: "crate", pos: { x: 240, y: 4 * TS - 16 } }, { prefab: "crate", pos: { x: 244, y: 20 } }],
    systems: [{ use: "gravity", with: { tag: "crate", g: 1500 } }, collide({ tag: "crate", obstacles: "crate" })],
  });
  const t = run(stack, {}, 60).pop()!;
  assert.equal(bottom(one(t, "crate", 1)), top(one(t, "crate", 0)), "위 상자가 아래 상자 위에 섰다");
  assert.equal(one(t, "crate", 1).onGround, true);
});

test("격자: 막는 엔티티가 많아도 모두 볼 때와 같은 결과 (가까운 것만 보는 near 가 빠뜨리지 않는다)", () => {
  const h = (i: number, k: number) => (((i * 2654435761 + k * 40503) >>> 0) % 100000) / 100000;
  const scene = (walls: number): GameDef => {
    const rows = Array.from({ length: 20 }, () => ".".repeat(30));
    const initial: GameDef["initial"] = [];
    // 격자 줄에 놓인 벽·상자와 그 사이를 다니는 몸들. walls 만 다르고 앞의 엔티티는 같다 (적으면 격자 없이 모두 본다)
    for (let i = 0; i < walls; i++) initial.push({ prefab: i < 24 ? (i % 3 === 0 ? "crate" : "wall") : "wall", pos: i < 24 ? { x: 80 + (i % 6) * 140, y: 80 + Math.floor(i / 6) * 140 } : { x: 2000 + i * 40, y: 0 } });
    for (let i = 0; i < 30; i++) initial.push({ prefab: "foe", pos: { x: 20 + h(i, 1) * 900, y: 20 + h(i, 2) * 580 }, vel: { x: (h(i, 3) - 0.5) * 400, y: (h(i, 4) - 0.5) * 400 } });
    return world(rows, { initial, systems: [collide({ tag: "foe", obstacles: ["wall", "foe"], pushables: "crate" })] });
  };
  // 멀리 있는(닿지 않는) 벽을 더해 격자를 켠 판과 끈 판: 가까운 엔티티의 움직임이 같아야 한다
  const few = scene(24), many = scene(24 + 200);
  let a = createState(few, 1), b = createState(many, 1);
  const moving = (s: State) => entities(s).filter((e) => !has(e, "wall")).map((e) => [e.id > 24 ? e.id - 200 : e.id, e.pos.x, e.pos.y, e.vel.x, e.vel.y]);
  for (let i = 0; i < 180; i++) {
    a = step(few, builtinSystems, a, []);
    b = step(many, builtinSystems, b, []);
    assert.deepEqual(moving(b).map((r) => r.slice(1)), moving(a).map((r) => r.slice(1)), `틱 ${i}`);
  }
  assert.ok(entities(a).some((e) => has(e, "crate") && (e.pos.x - 80) % 140 !== 0), "상자가 밀린 판이다");
  // 같은 판을 두 번 돌리면 같은 해시
  let c = createState(many, 1);
  for (let i = 0; i < 180; i++) c = step(many, builtinSystems, c, []);
  assert.equal(hashState(c), hashState(b));
});

test("격자: 긴 벽과 자리가 유한하지 않은 엔티티가 있어도 near 가 돌려주는 순서는 번호 순", () => {
  const def = world(Array.from({ length: 20 }, () => ".".repeat(60)), {
    prefabs: { wall: { components: { wall: {} }, collider: { w: 1600, h: 8 } }, crate: { components: { crate: {} }, collider: { w: 16, h: 16 } }, hero: { components: { hero: {} }, collider: { w: 20, h: 20 } } },
    components: { wall: {}, crate: {}, hero: {} },
    initial: [
      ...Array.from({ length: 40 }, (_, i) => ({ prefab: "crate", pos: { x: 100 + i * 30, y: 300 } })),
      { prefab: "wall", pos: { x: 900, y: 200 } },
      { prefab: "hero", pos: { x: 400, y: 100 } },
    ],
    systems: [collide({ tag: "hero", obstacles: ["wall", "crate"] })],
  });
  const seen = run(def, { hero: { vy: 300 } }, 60);
  assert.equal(bottom(one(seen[seen.length - 1], "hero")), 196, "긴 벽 윗면에서 멈춘다");
  // obstacleField 를 직접: 격자가 켜진 묶음에서 멀리 있는 몸은 막히지 않고 가까운 몸은 막힌다
  const s = seen[0];
  const rows = s.ecs.tables.filter((t) => t.components.includes("crate")).flatMap((t) => t.ids.map((_, row) => ({ t, row })));
  const field = obstacleField(def, rows, () => false, "xy");
  const pos = { x: 100, y: 280 };
  assert.equal(field.block("y", -1, pos, { x: 10, y: 10 }, 270), 0, "닿지 않으면 그대로");
  pos.y = 295;
  assert.equal(field.block("y", -1, pos, { x: 10, y: 10 }, 280), 1);
  assert.equal(pos.y, 282);
});

test("격자: 겹친 채 시작해 멀리 빼낸 자리에서 또 겹쳐도, 타일에 묻혀 멀리 밀려나도 모두 볼 때와 같은 결과", () => {
  const rnd = (seed: number) => () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  for (let seed = 1; seed <= 60; seed++) {
    const r = rnd(seed);
    const rows = Array.from({ length: 12 }, (_, y) => Array.from({ length: 24 }, (_, x) => (y === 11 || (x + y * 7 + seed) % 23 === 0 ? "#" : ".")).join(""));
    const initial: GameDef["initial"] = [];
    // 크기가 제각각인 막는 엔티티와 그 위·안에 겹쳐 놓인 몸들 (타일 속에서 시작하는 것도 있다)
    const prefabs: GameDef["prefabs"] = { far: { components: { wall: {} }, collider: { w: 16, h: 16 } } };
    for (let i = 0; i < 12; i++) {
      prefabs[`w${i}`] = { components: i % 4 === 0 ? { crate: {} } : { wall: {} }, collider: { w: 8 + Math.floor(r() * 120), h: 8 + Math.floor(r() * 120) } };
      initial.push({ prefab: `w${i}`, pos: { x: 40 + r() * 680, y: 20 + r() * 300 } });
    }
    for (let i = 0; i < 14; i++) {
      prefabs[`b${i}`] = { components: { foe: {} }, collider: { w: 6 + Math.floor(r() * 30), h: 6 + Math.floor(r() * 34) } };
      initial.push({ prefab: `b${i}`, pos: { x: 40 + r() * 680, y: 20 + r() * 300 }, vel: { x: (r() - 0.5) * 500, y: (r() - 0.5) * 300 } });
    }
    const sys = [{ use: "gravity", with: { tag: "foe", g: 900 } }, collide({ tag: "foe", obstacles: ["wall", "foe"], pushables: "crate", pushAxes: seed % 2 ? "x" : "xy" })];
    const few = world(rows, { prefabs, components: { wall: {}, crate: {}, foe: {} }, initial, systems: sys });
    // 닿지 않는 먼 곳에 막는 엔티티를 더해 격자만 켠 판
    const many = { ...few, initial: [...initial, ...Array.from({ length: 60 }, (_, i) => ({ prefab: "far", pos: { x: 100000 + i * 40, y: 0 } }))] };
    let a = createState(few, 1), b = createState(many, 1);
    const near = (s: State) => entities(s).filter((e) => e.prefab !== "far").map((e) => [e.pos.x, e.pos.y, e.vel.x, e.vel.y, e.onGround]);
    for (let i = 0; i < 90; i++) {
      a = step(few, builtinSystems, a, []);
      b = step(many, builtinSystems, b, []);
      assert.deepEqual(near(b), near(a), `시드 ${seed} 틱 ${i}`);
    }
  }
});

test("pushAxes x: 떠 있는 상자 위에 서도 눌려 내려가지 않고 onGround, 머리로 받아도 밀려 올라가지 않는다. 옆으로는 민다", () => {
  const sys = [{ use: "gravity", with: { tag: "hero", g: 1500 } }, collide({ tag: "hero", pushables: "crate", pushAxes: "x" })];
  let def = world(FLOOR, { initial: [{ prefab: "hero", pos: { x: 80, y: 10 } }, { prefab: "crate", pos: { x: 80, y: 60 } }], systems: sys });
  let seen = run(def, {}, 40);
  let s = seen[seen.length - 1];
  assert.equal(one(s, "crate").pos.y, 60, "상자는 그대로");
  assert.equal(bottom(one(s, "hero")), top(one(s, "crate")));
  assert.equal(one(s, "hero").onGround, true);
  def = world(FLOOR, { initial: [{ prefab: "hero", pos: { x: 80, y: 3 * TS - 14 }, vel: { x: 0, y: -500 } }, { prefab: "crate", pos: { x: 80, y: 30 } }], systems: sys });
  seen = run(def, {}, 40);
  assert.equal(one(seen[seen.length - 1], "crate").pos.y, 30, "머리로 받아도 그대로");
  def = world(FLOOR, { initial: [{ prefab: "hero", pos: { x: 40, y: 3 * TS - 14 } }, { prefab: "crate", pos: { x: 100, y: 3 * TS - 16 } }], systems: sys });
  s = run(def, { hero: { vx: 100 } }, 40).pop()!;
  assert.ok(one(s, "crate").pos.x > 110, "옆으로는 밀린다");
});

test("밀기: 아래로 밀린 상자는 platform 타일 위에서 멈추고, 옆으로 밀린 상자는 경사 앞에서 멈춘다 (오르지 못한다)", () => {
  const legend = { "#": { solid: true }, "=": { platform: true }, "/": { slope: "up" as const } };
  // 발판 타일 위의 상자에 위에서 떨어져 내려앉는다
  let rows = ["..........", "..........", ".===......", "..........", "##########"];
  let def = world(rows, {
    tilemap: { tileSize: TS, legend, rows },
    initial: [{ prefab: "hero", pos: { x: 80, y: 0 } }, { prefab: "crate", pos: { x: 80, y: 2 * TS - 16 } }],
    systems: [{ use: "gravity", with: { tag: ["hero", "crate"], g: 1500 } }, collide({ tag: "crate", obstacles: "crate" }), collide({ tag: "hero", pushables: "crate" })],
  });
  let s = run(def, {}, 60).pop()!;
  assert.equal(bottom(one(s, "crate")), 2 * TS, "상자는 발판 위에 그대로");
  assert.equal(bottom(one(s, "hero")), top(one(s, "crate")), "주인공은 상자 위에 선다");
  // 경사 쪽으로 민다
  rows = ["..........", "..........", "...../####", "##########"];
  def = world(rows, { tilemap: { tileSize: TS, legend, rows }, initial: [{ prefab: "hero", pos: { x: 30, y: 3 * TS - 14 } }, { prefab: "crate", pos: { x: 90, y: 3 * TS - 16 } }], systems: [collide({ tag: "hero", pushables: "crate" })] });
  s = run(def, { hero: { vx: 100 } }, 120).pop()!;
  assert.equal(right(one(s, "crate")), 5 * TS, "상자는 경사 칸 앞에서 멈춘다");
  assert.equal(right(one(s, "hero")), left(one(s, "crate")));
});

test("밀기: 나란한 상자 둘 중 하나가 막히면 다른 하나도 혼자 밀려 가지 않는다 (번호 순서와 무관)", () => {
  for (const flip of [false, true]) {
    const rows = ["..........", "......#...", "..........", "..........", ".........."];
    // 위 상자(y 48)는 벽 타일 바로 앞, 아래 상자(y 80)는 앞이 비었다. hero 는 둘에 걸쳐 민다
    const crates = [{ prefab: "crate", pos: { x: 6 * TS - 16, y: 48 } }, { prefab: "crate", pos: { x: 6 * TS - 16, y: 80 } }];
    const def = world(rows, { initial: [...(flip ? crates.reverse() : crates), { prefab: "hero", pos: { x: 100, y: 64 } }], systems: [collide({ tag: "hero", pushables: "crate" })] });
    const s = run(def, { hero: { vx: 120 } }, 60).pop()!;
    for (const n of [0, 1]) assert.equal(one(s, "crate", n).pos.x, 6 * TS - 16, `뒤집기 ${flip}: 상자 ${n} 은 그대로`);
    assert.equal(right(one(s, "hero")), 6 * TS - 32);
  }
});

test("월드 좌우 끝: 타일이 없어도 끝으로 밀며 떨어지는 몸이 막는 엔티티 위에 선다 (통과하지 않는다)", () => {
  const def: GameDef = {
    ...world(OPEN),
    tilemap: undefined,
    world: { width: 320, height: 320, background: "#000" },
    initial: [{ prefab: "wall", pos: { x: 290, y: 200 } }, { prefab: "hero", pos: { x: 310, y: 100 } }],
    systems: [{ use: "gravity", with: { tag: "hero", g: 900 } }, collide({ tag: "hero", obstacles: "wall" })],
  };
  const seen = run(def, { hero: { vx: 600 } }, 120);
  for (const st of seen) assert.ok(apart(one(st, "hero"), one(st, "wall")), "겹친 틱이 없다");
  const h = one(seen[seen.length - 1], "hero");
  assert.equal(bottom(h), 184);
  assert.equal(h.onGround, true);
});
