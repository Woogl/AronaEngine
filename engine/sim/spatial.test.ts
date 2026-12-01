// 공간 해시 충돌이 모든 쌍 비교와 같은 쌍을 같은 순서로 내는지 (결정론·리플레이 호환).
import assert from "node:assert/strict";
import { test } from "node:test";
import { entities, rowsById } from "./ecs.ts";
import { orbitView, projectPoint } from "./camera.ts";
import { rayHit, screenRay } from "./spatial.ts";
import { builtinSystems } from "./systems.ts";
import { createState, step } from "./world.ts";
import type { Entity, GameDef } from "./types.ts";

/** 모든 쌍 비교의 기준: a 중심이 b 중심에서 (dx, dy) 일 때 겹치는가 (원·사각 정확히, 원은 collider.w 가 지름) */
function shapesView(a: Entity, b: Entity, dx: number, dy: number) {
  if (a.collider.shape === "circle" && b.collider.shape === "circle") {
    const r = (a.collider.w + b.collider.w) / 2;
    return dx ** 2 + dy ** 2 < r * r;
  }
  if (a.collider.shape !== "circle" && b.collider.shape !== "circle") return Math.abs(dx) * 2 < a.collider.w + b.collider.w && Math.abs(dy) * 2 < a.collider.h + b.collider.h;
  const [c, rect] = a.collider.shape === "circle" ? [a, b] : [b, a];
  const ex = Math.max(0, Math.abs(dx) - rect.collider.w / 2), ey = Math.max(0, Math.abs(dy) - rect.collider.h / 2);
  return ex ** 2 + ey ** 2 < (c.collider.w / 2) ** 2 || (ex === 0 && ey === 0 && Math.abs(dx) * 2 < rect.collider.w && Math.abs(dy) * 2 < rect.collider.h);
}
function overlapsView(a: Entity, b: Entity) {
  return shapesView(a, b, a.pos.x - b.pos.x, a.pos.y - b.pos.y);
}
/** 쓸어 보기의 기준: 상대 이동을 가장 작은 변의 반보다 짧은 조각으로 나눠 조각 끝마다 */
function sweptView(a: Entity, b: Entity, dt: number) {
  const mx = (a.vel.x - b.vel.x) * dt, my = (a.vel.y - b.vel.y) * dt;
  const n = Math.max(1, Math.ceil(Math.max(Math.abs(mx), Math.abs(my)) / (Math.min(a.collider.w, a.collider.h, b.collider.w, b.collider.h) / 2)));
  for (let k = 1; k <= n; k++) if (shapesView(a, b, a.pos.x - b.pos.x - (mx * (n - k)) / n, a.pos.y - b.pos.y - (my * (n - k)) / n)) return true;
  return false;
}

test("공간 해시: 충돌 이벤트가 모든 쌍 비교와 같은 쌍·같은 순서 (크기·모양이 섞여도)", () => {
  const h = (i: number, k: number) => (((i * 2654435761 + k * 40503) >>> 0) % 100000) / 100000;
  const initial: GameDef["initial"] = [];
  for (let i = 0; i < 120; i++) initial.push({ prefab: i % 3 === 0 ? "bigA" : "a", pos: { x: h(i, 1) * 400, y: h(i, 2) * 300 } });
  for (let i = 0; i < 400; i++) initial.push({ prefab: i % 5 === 0 ? "rectB" : "b", pos: { x: h(i, 3) * 400, y: h(i, 4) * 300 } });
  const def: GameDef = {
    id: "t",
    title: "t",
    description: "t",
    tickRate: 60,
    world: { width: 400, height: 300, background: "#000" },
    actions: {},
    vars: {},
    components: { a: {}, b: {} },
    prefabs: {
      a: { components: { a: {} }, collider: { shape: "circle", w: 10, h: 10 } },
      bigA: { components: { a: {} }, collider: { w: 60, h: 14 } },
      b: { components: { b: {} }, collider: { shape: "circle", w: 6, h: 6 } },
      rectB: { components: { b: {} }, collider: { w: 30, h: 4 } },
    },
    initial,
    systems: [{ use: "overlap", with: { a: "a", b: "b", event: "hit" } }],
  };
  const s0 = createState(def, 1);
  const es = entities(s0);
  const as = es.filter((e) => "a" in e.components), bs = es.filter((e) => "b" in e.components);
  const expected: string[] = [];
  for (const a of as) for (const b of bs) if (a.id !== b.id && overlapsView(a, b)) expected.push(`${a.id}-${b.id}`);
  const got = step(def, builtinSystems, s0, []).events.map((e) => `${e.a}-${e.b}`);
  assert.ok(expected.length > 50, `충돌 쌍이 충분해야 의미가 있다 (${expected.length})`);
  assert.deepEqual(got, expected);
});

test("공간 해시: 납작한 원·아주 큰 a·유한하지 않은 위치나 크기에서도 모든 쌍 비교와 같고 멈추지 않는다", () => {
  const h = (i: number, k: number) => (((i * 2654435761 + k * 40503) >>> 0) % 100000) / 100000;
  const base = (aPrefab: GameDef["prefabs"][string], bExtra: GameDef["prefabs"][string] | undefined, aPos = { x: 200, y: 150 }): GameDef => {
    const initial: GameDef["initial"] = [{ prefab: "a", pos: aPos }];
    for (let i = 0; i < 80; i++) initial.push({ prefab: "a2", pos: { x: h(i, 1) * 400, y: h(i, 2) * 300 } });
    for (let i = 0; i < 300; i++) initial.push({ prefab: "b", pos: { x: h(i, 3) * 400, y: h(i, 4) * 300 } });
    if (bExtra) initial.push({ prefab: "bx", pos: { x: 100, y: 100 } });
    return {
      id: "t", title: "t", description: "t", tickRate: 60,
      world: { width: 400, height: 300, background: "#000" }, actions: {}, vars: {},
      components: { a: {}, b: {} },
      prefabs: {
        a: aPrefab,
        a2: { components: { a: {} }, collider: { shape: "circle", w: 8, h: 8 } },
        b: { components: { b: {} }, collider: { shape: "circle", w: 8, h: 8 } },
        ...(bExtra ? { bx: bExtra } : {}),
      },
      initial,
      systems: [{ use: "overlap", with: { a: "a", b: "b", event: "hit" } }],
    };
  };
  const check = (def: GameDef) => {
    const s0 = createState(def, 1);
    const es = entities(s0);
    const as = es.filter((e) => "a" in e.components), bs = es.filter((e) => "b" in e.components);
    const expected: string[] = [];
    for (const a of as) for (const b of bs) if (a.id !== b.id && overlapsView(a, b)) expected.push(`${a.id}-${b.id}`);
    assert.deepEqual(step(def, builtinSystems, s0, []).events.map((e) => `${e.a}-${e.b}`), expected);
  };
  check(base({ components: { a: {} }, collider: { shape: "circle", w: 120, h: 2 } }, undefined)); // 납작한 원 (지름은 w)
  check(base({ components: { a: {} }, collider: { w: 5000, h: 4000 } }, undefined)); // 화면보다 큰 a
  check(base({ components: { a: {} }, collider: { w: 10, h: 10 } }, undefined, { x: Infinity, y: 1e300 })); // 멀리 날아간 a
  check(base({ components: { a: {} }, collider: { w: 10, h: 10 } }, { components: { b: {} }, collider: { w: Number.NaN, h: 4 } })); // 크기가 NaN 인 b
  check(base({ components: { a: {} }, collider: { w: 10, h: 10 } }, { components: { b: {} }, collider: { w: Infinity, h: 4 } })); // 크기가 무한인 b
});

test("공간 해시: 빠르게 움직이는 엔티티도 쓸어 본 경로의 쌍을 모든 쌍 비교와 같이 낸다", () => {
  const h = (i: number, k: number) => (((i * 2654435761 + k * 40503) >>> 0) % 100000) / 100000;
  const initial: GameDef["initial"] = [];
  for (let i = 0; i < 100; i++) initial.push({ prefab: i % 4 === 0 ? "wall" : "a", pos: { x: h(i, 1) * 400, y: h(i, 2) * 300 } });
  for (let i = 0; i < 200; i++) initial.push({ prefab: "b", pos: { x: h(i, 3) * 400, y: h(i, 4) * 300 } });
  // 빠른 것은 이번 틱에 a 하나를 막 지나간 자리에 둔다 (지금 위치로는 멀어서 쓸어 봐야만 잡힌다)
  for (let i = 0; i < 100; i++) {
    const a = initial[i].pos;
    initial.push({ prefab: "fast", pos: { x: a.x + 100 + (i % 7) - 3, y: a.y - 75 + (i % 5) - 2 } });
  }
  const def: GameDef = {
    id: "t", title: "t", description: "t", tickRate: 60,
    world: { width: 400, height: 300, background: "#000" }, actions: {}, vars: {},
    components: { a: {}, b: {} },
    prefabs: {
      a: { components: { a: {} }, collider: { shape: "circle", w: 10, h: 10 }, vel: { x: -300, y: 120 } },
      wall: { components: { a: {} }, collider: { w: 4, h: 40 } },
      b: { components: { b: {} }, collider: { shape: "circle", w: 4, h: 4 }, vel: { x: 0, y: 60 } },
      fast: { components: { b: {} }, collider: { w: 3, h: 6 }, vel: { x: 6000, y: -4500 } },
    },
    initial,
    systems: [{ use: "overlap", with: { a: "a", b: "b", event: "hit" } }],
  };
  const s0 = createState(def, 1);
  const es = entities(s0);
  const as = es.filter((e) => "a" in e.components), bs = es.filter((e) => "b" in e.components);
  const expected: string[] = [];
  for (const a of as) for (const b of bs) if (a.id !== b.id && sweptView(a, b, 1 / 60)) expected.push(`${a.id}-${b.id}`);
  const still = as.flatMap((a) => bs.filter((b) => overlapsView(a, b)).map((b) => `${a.id}-${b.id}`));
  assert.ok(expected.length > still.length + 50, `쓸어 봐서 더 잡히는 쌍이 충분해야 의미가 있다 (${still.length} → ${expected.length})`);
  assert.deepEqual(step(def, builtinSystems, s0, []).events.map((e) => `${e.a}-${e.b}`), expected);
});

test("공간 해시: a·b 몇 개가 아주 멀리 (음수 좌표까지) 떨어져 있어도 모든 쌍 비교와 같은 쌍·같은 순서", () => {
  const h = (i: number, k: number) => (((i * 2654435761 + k * 40503) >>> 0) % 100000) / 100000;
  const initial: GameDef["initial"] = [];
  // 대부분은 가운데에 모여 겹치고, 몇몇 a·b 가 수십만 px 밖에 있다 (격자는 서로 닿을 수 있는 곳만 덮는다)
  for (let i = 0; i < 100; i++) initial.push({ prefab: "a", pos: i % 33 === 0 ? { x: (h(i, 7) - 0.5) * 700000, y: (h(i, 8) - 0.5) * 700000 } : { x: h(i, 1) * 300, y: h(i, 2) * 300 } });
  for (let i = 0; i < 300; i++) initial.push({ prefab: "b", pos: i % 50 === 0 ? { x: (h(i, 5) - 0.5) * 900000, y: (h(i, 6) - 0.5) * 900000 } : { x: h(i, 3) * 300, y: h(i, 4) * 300 } });
  const def: GameDef = {
    id: "t",
    title: "t",
    description: "t",
    tickRate: 60,
    world: { width: 300, height: 300, background: "#000" },
    actions: {},
    vars: {},
    components: { a: {}, b: {} },
    prefabs: { a: { components: { a: {} }, collider: { w: 14, h: 14 } }, b: { components: { b: {} }, collider: { shape: "circle", w: 8, h: 8 } } },
    initial,
    systems: [{ use: "overlap", with: { a: "a", b: "b", event: "hit" } }],
  };
  const s0 = createState(def, 1);
  const es = entities(s0);
  const as = es.filter((e) => "a" in e.components), bs = es.filter((e) => "b" in e.components);
  const expected: string[] = [];
  for (const a of as) for (const b of bs) if (overlapsView(a, b)) expected.push(`${a.id}-${b.id}`);
  assert.ok(expected.length > 50, `충돌 쌍이 충분해야 의미가 있다 (${expected.length})`);
  assert.deepEqual(step(def, builtinSystems, s0, []).events.map((e) => `${e.a}-${e.b}`), expected);
});

test("rayHit: 광선이 처음 닿는 몸 (collider × height 상자), 거리·닿은 점, 범위·시작점 안·납작한 몸", () => {
  const def: GameDef = {
    id: "t",
    title: "t",
    description: "t",
    tickRate: 60,
    world: { width: 400, height: 300, background: "#000" },
    actions: {},
    vars: {},
    components: { box: {} },
    prefabs: {
      box: { components: { box: {}, height: { z: 0, tall: 40 } }, collider: { w: 20, h: 20 } },
      flat: { components: { box: {} }, collider: { w: 20, h: 20 } },
    },
    initial: [
      { prefab: "box", pos: { x: 100, y: 0 } },
      { prefab: "box", pos: { x: 60, y: 0 } },
      { prefab: "flat", pos: { x: 0, y: 100 } },
    ],
    systems: [],
  };
  const rows = rowsById(createState(def, 1).ecs.tables);
  const [far, near] = rows.filter((r) => r.t.ids[r.row] <= 2).map((r) => r.t.ids[r.row]);
  const eye = { x: 0, y: 0, z: 20 };
  const hit = rayHit(eye, { x: 2, y: 0, z: 0 }, 500, rows);
  assert.equal(hit?.id, near, "가까운 상자가 먼저 (rows 순서와 상관없이)");
  assert.equal(hit?.dist, 50);
  assert.deepEqual(hit?.at, { x: 50, y: 0, z: 20 });
  assert.equal(rayHit(eye, { x: 1, y: 0, z: 0 }, 49, rows), undefined, "range 밖은 안 닿는다");
  assert.equal(rayHit({ x: 0, y: 0, z: 50 }, { x: 1, y: 0, z: 0 }, 500, rows), undefined, "상자 위로 지나가면 안 닿는다");
  assert.equal(rayHit(eye, { x: 1, y: 0, z: 0 }, 500, rows.filter((r) => r.t.ids[r.row] !== near))?.id, far, "부르는 쪽이 거른 몸은 건너뛴다");
  assert.equal(rayHit({ x: 60, y: 0, z: 10 }, { x: 0, y: 1, z: 0 }, 500, rows)?.dist, 0, "시작점이 몸 안이면 거리 0");
  const down = rayHit({ x: 0, y: 100, z: 30 }, { x: 0, y: 0, z: -1 }, 500, rows);
  assert.equal(down?.dist, 30, "height 가 없으면 z 0 의 납작한 면");
  assert.equal(rayHit(eye, { x: 0, y: 0, z: 0 }, 500, rows), undefined, "방향이 0 이면 없음");
  assert.equal(rayHit({ x: NaN, y: 0, z: 20 }, { x: 1, y: 0, z: 0 }, 500, rows), undefined, "숫자가 아닌 자리는 닿지 않는다");
  assert.equal(rayHit({ x: 0, y: NaN, z: 20 }, { x: 1, y: 0, z: 0 }, 500, rows), undefined, "움직이지 않는 축이 숫자가 아니어도 닿지 않는다");
  assert.equal(rayHit(eye, { x: Infinity, y: 0, z: 0 }, 500, rows), undefined, "끝없는 방향은 없음");
});

test("screenRay: 화면에 보이는 점을 지나는 광선은 그 월드 점을 지나고, 화면 가운데는 바라보는 점을 향한다. orbit 이 없으면 undefined", () => {
  const def = { world: { width: 2000, height: 2000, background: "#000" }, view: { width: 960, height: 540 }, camera: { follow: "x", orbit: { distance: 600, pitch: 50, yaw: -70, fov: 45 } } } as unknown as GameDef;
  const game = { camera: { x: 0, y: 0, zoom: 1, look: { x: 400, y: 300, z: 20 } }, vars: {}, players: [] };
  const view = orbitView(def, game.camera, game.vars)!;
  for (const w of [{ x: 400, y: 300, z: 20 }, { x: 520, y: 180, z: 0 }, { x: 250, y: 420, z: 75 }]) {
    const at = projectPoint(view, { width: 960, height: 540 }, w.x, w.y, w.z)!;
    const ray = screenRay(def, game, at)!;
    const len = Math.sqrt(ray.dir.x * ray.dir.x + ray.dir.y * ray.dir.y + ray.dir.z * ray.dir.z);
    assert.ok(Math.abs(len - 1) < 1e-9, "dir 은 길이 1");
    // 눈 → 월드 점 방향이 광선 방향과 같다
    const v = { x: w.x - ray.from.x, y: w.y - ray.from.y, z: w.z - ray.from.z }, d = Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z);
    assert.ok(Math.abs(v.x / d - ray.dir.x) < 1e-9 && Math.abs(v.y / d - ray.dir.y) < 1e-9 && Math.abs(v.z / d - ray.dir.z) < 1e-9, JSON.stringify(w));
  }
  // 바닥 점 구하기 (문서의 공식)
  const at = projectPoint(view, { width: 960, height: 540 }, 520, 180, 0)!, r = screenRay(def, game, at)!, k = -r.from.z / r.dir.z;
  assert.ok(Math.abs(r.from.x + r.dir.x * k - 520) < 1e-6 && Math.abs(r.from.y + r.dir.y * k - 180) < 1e-6);
  assert.equal(screenRay({ ...def, camera: { follow: "x" } } as GameDef, game, { x: 1, y: 1 }), undefined);
});
