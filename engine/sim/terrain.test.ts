// 3D 지형과 3D 이동 테스트: 높이 읽기, 지형 검증, move3d (서기·떨어지기·오르막·벽·턱·상자·천장), standOnTerrain, 높이까지 보는 겹침, gravity axis z.
import assert from "node:assert/strict";
import { test } from "node:test";
import { entities } from "./ecs.ts";
import { builtinSystems } from "./systems.ts";
import { terrainHeight } from "./terrain.ts";
import { validateDef } from "./validate.ts";
import { createState, step } from "./world.ts";
import type { GameDef, PrefabDef, State, TerrainDef } from "./types.ts";

/** 4x2 칸(칸 100px): 왼쪽 두 칸은 평지(0), 셋째 칸은 0 → 50 오르막(기울기 0.5), 넷째 칸은 50 → 250 절벽(기울기 2) */
const hill: TerrainDef = { cell: 100, heights: [[0, 0, 0, 50, 250], [0, 0, 0, 50, 250], [0, 0, 0, 50, 250]], color: "#6b5" };
const walk: GameDef["systems"] = [{ use: "gravity", with: { tag: "hero", g: 1000, axis: "z" } }, { use: "move3d", with: { tag: "hero", blocks: "crate", step: 12, landEvent: "land", landSpeed: 100 } }];
const def = (patch: Partial<GameDef> = {}, hero: Partial<PrefabDef> = {}): GameDef => ({
  id: "t",
  title: "t",
  description: "t",
  tickRate: 50,
  world: { width: 400, height: 200, background: "#123" },
  actions: {},
  vars: {},
  components: { hero: {}, crate: {}, coin: {} },
  prefabs: {
    hero: { components: { hero: {}, height: { tall: 40 } }, collider: { w: 20, h: 20 }, ...hero },
    crate: { components: { crate: {}, height: { tall: 10 } }, collider: { w: 40, h: 40 } },
    coin: { components: { coin: {}, height: { z: 100, tall: 10 } }, collider: { w: 20, h: 20 } },
  },
  initial: [{ prefab: "hero", pos: { x: 50, y: 100 } }],
  systems: walk,
  camera: { follow: "hero", orbit: { distance: 300 } },
  terrain: hill,
  ...patch,
});
const hero = (s: State) => {
  const e = entities(s).find((x) => "hero" in x.components)!;
  const h = e.components.height as { z: number; vz: number };
  return { x: e.pos.x, y: e.pos.y, z: h.z, vz: h.vz, ground: !!e.onGround };
};
const run = (d: GameDef, ticks: number, s = createState(d, 1)) => {
  const events: string[] = [];
  for (let i = 0; i < ticks; i++) {
    s = step(d, builtinSystems, s, []);
    events.push(...s.events.map((e) => e.type));
  }
  return { s, events };
};

test("지형 높이: 칸 안은 삼각형 둘로 이어 읽고, 지형 밖과 null 이 낀 칸은 땅이 없다", () => {
  assert.equal(terrainHeight(hill, 50, 50), 0);
  assert.equal(terrainHeight(hill, 250, 100), 25);
  assert.equal(terrainHeight(hill, 400, 200), 250, "끝 모서리도 지형 안");
  assert.equal(terrainHeight(hill, -1, 50), undefined);
  assert.equal(terrainHeight(hill, 50, 201), undefined);
  const bump: TerrainDef = { cell: 10, heights: [[0, 0], [0, 10]], color: "#fff" };
  assert.equal(terrainHeight(bump, 8, 2), 2, "대각선 위쪽 삼각형: 모서리 (0,0)=0, (10,0)=0, (10,10)=10 을 지나는 면");
  assert.equal(terrainHeight(bump, 2, 8), 2);
  assert.equal(terrainHeight(bump, 5, 5), 5);
  const hole: TerrainDef = { cell: 10, heights: [[0, 0, 0], [0, null, 0]], color: "#fff" };
  assert.equal(terrainHeight(hole, 5, 5), undefined);
});

test("검증: 지형은 3D 씬에서 world 와 같은 크기, 높이는 숫자나 null, 띠는 오름차순", () => {
  assert.deepEqual(validateDef(def(), builtinSystems), []);
  const bad = (patch: Partial<GameDef>, part: string) => assert.ok(validateDef(def(patch), builtinSystems).some((e) => e.includes(part)), `${part} 오류가 없다: ${validateDef(def(patch), builtinSystems).join(" / ")}`);
  bad({ camera: { follow: "hero" } }, "terrain: camera.orbit");
  bad({ terrain: { ...hill, cell: 50 } }, "≠ world 400x200");
  bad({ terrain: { ...hill, heights: [[0, 0, 0, 0, 0], [0, 0], [0, 0, 0, 0, 0]] } }, "heights[1]: 너비");
  bad({ terrain: { ...hill, bands: [{ above: 50, color: "#fff" }, { above: 10, color: "#000" }] } }, "bands[1]");
  bad({ terrain: { ...hill, color: "" } }, "terrain.color");
  bad({ systems: [...walk, { use: "move", with: { tag: "hero" } }] }, "move 와 move3d 가 둘 다");
  bad({ systems: [...walk, { use: "moveAndCollide", with: { tag: "hero" } }] }, "moveAndCollide 와 move3d 가 둘 다");
  bad({ terrain: { ...hill, side: null } as unknown as TerrainDef }, "terrain.side");
  const flat = (hero: PrefabDef) => ({ prefabs: { ...def().prefabs, hero } });
  bad(flat({ components: { hero: {} }, collider: { w: 20, h: 20 } }), "height 컴포넌트가 없다");
  bad(flat({ components: { hero: {}, height: {} }, collider: { w: 20, h: 20 } }), "height.tall 이 0");
  bad({ prefabs: { ...def().prefabs, crate: { components: { crate: {} }, collider: { w: 40, h: 40 } } } }, "blocks: 프리팹 \"crate\" 에 height");
  bad({ ...flat({ components: { hero: {} } }), systems: [{ use: "gravity", with: { tag: "hero", g: 10, axis: "z" } }] }, "height 컴포넌트가 없다");
  const mixed = def({ scenes: { menu: { camera: { follow: "hero" }, systems: [] }, play: {} }, startScene: "menu" });
  assert.deepEqual(validateDef(mixed, builtinSystems), [], "게임에서 물려받은 지형은 2D 씬에서 그냥 쓰이지 않는다");
});

test("move3d: 공중에서 떨어져 땅에 서고 (landEvent), 서 있으면 onGround 가 유지된다", () => {
  const d = def({}, { components: { hero: {}, height: { z: 120, tall: 40 } } });
  const { s, events } = run(d, 60);
  assert.deepEqual(hero(s), { x: 50, y: 100, z: 0, vz: 0, ground: true });
  assert.deepEqual(events, ["land"]);
});

test("move3d: 오르막(기울기 0.5)은 걸어 오르며 땅에 붙어 있고, 절벽(기울기 2)은 벽이다", () => {
  const d = def({}, { vel: { x: 100, y: 0 } });
  const mid = run(d, 100).s; // 2초: x 50 → 250 (오르막 가운데)
  const m = hero(mid);
  assert.ok(Math.abs(m.x - 250) < 1e-6 && Math.abs(m.z - 25) < 1e-6 && m.ground, JSON.stringify(m));
  const h = hero(run(d, 200, mid).s);
  assert.ok(Math.abs(h.x - 300) < 3 && h.x <= 302 && Math.abs(h.z - terrainHeight(hill, h.x, 100)!) < 1e-6 && h.ground, `절벽 앞에서 멈춘다: ${JSON.stringify(h)}`);
});

test("move3d: 내리막에서는 뜨지 않고 땅에 붙어 내려간다", () => {
  const d = def({ initial: [{ prefab: "hero", pos: { x: 290, y: 100 } }] }, { components: { hero: {}, height: { z: 45, tall: 40 } }, vel: { x: -100, y: 0 } });
  let s = run(d, 5).s; // 처음 몇 틱은 땅에 내려앉는다
  assert.ok(hero(s).ground);
  for (let i = 0; i < 40; i++) {
    s = step(d, builtinSystems, s, []);
    const h = hero(s);
    assert.ok(h.ground && Math.abs(h.z - terrainHeight(hill, h.x, 100)!) < 1e-6, `틱 ${i}: ${JSON.stringify(h)}`);
  }
});

test("move3d: 땅이 없는 칸에서는 받쳐 주지 않아 떨어진다", () => {
  const holes: TerrainDef = { cell: 100, heights: [[0, 0, null, 0, 0], [0, 0, null, 0, 0], [0, 0, null, 0, 0]], color: "#6b5" };
  const d = def({ terrain: holes }, { vel: { x: 100, y: 0 } });
  const h = hero(run(d, 100).s);
  assert.ok(h.z < -100 && !h.ground, JSON.stringify(h));
});

test("move3d 상자: 낮은 턱(step 이하)은 걸어 오르고, 높은 상자는 옆에서 막고, 위에서 내려오면 윗면에 선다", () => {
  const crates = (tall: number, z = 0) => ({ ...def().prefabs, crate: { components: { crate: {}, height: { z, tall } }, collider: { w: 40, h: 40 } } });
  const at = [{ prefab: "hero", pos: { x: 50, y: 100 } }, { prefab: "crate", pos: { x: 120, y: 100 } }];
  const going = (tall: number) => {
    const d = def({ initial: at, prefabs: crates(tall) });
    d.prefabs.hero = { ...d.prefabs.hero, vel: { x: 100, y: 0 } };
    return d;
  };
  const low = hero(run(going(10), 35).s); // 0.7초: x 120 (상자 위)
  assert.ok(Math.abs(low.x - 120) < 1e-6 && low.z === 10 && low.ground, JSON.stringify(low));
  const wall = hero(run(going(30), 35).s);
  assert.deepEqual(wall, { x: 90, y: 100, z: 0, vz: 0, ground: true }, "상자 왼쪽 면(100)에서 몸 반(10)만큼 앞");
  const above = def({ initial: [{ prefab: "hero", pos: { x: 120, y: 100 } }, at[1]], prefabs: crates(30) });
  above.prefabs.hero = { ...above.prefabs.hero, components: { hero: {}, height: { z: 90, tall: 40 } } };
  assert.deepEqual(hero(run(above, 40).s), { x: 120, y: 100, z: 30, vz: 0, ground: true });
});

test("move3d 상자: 이미 겹친 높은 상자에서 멀어지는 쪽으로는 빠져나가고, 더 파고드는 쪽은 막는다", () => {
  const tall = { ...def().prefabs, crate: { components: { crate: {}, height: { tall: 30 } }, collider: { w: 40, h: 40 } } };
  const stuck = (vx: number) => {
    const d = def({ initial: [{ prefab: "hero", pos: { x: 75, y: 100 } }, { prefab: "crate", pos: { x: 100, y: 100 } }], prefabs: tall });
    d.prefabs.hero = { ...d.prefabs.hero, vel: { x: vx, y: 0 } };
    return hero(run(d, 25).s).x;
  };
  assert.ok(stuck(-100) < 60, "왼쪽(상자 반대쪽)으로 빠져나간다");
  assert.equal(stuck(100), 75, "상자 쪽으로는 더 들어가지 못한다");
});

test("move3d 상자: 올라가다 떠 있는 상자의 밑면에 머리가 닿으면 멈추고 다시 떨어진다", () => {
  const d = def({ initial: [{ prefab: "hero", pos: { x: 120, y: 100 } }, { prefab: "crate", pos: { x: 120, y: 100 } }] }, { components: { hero: {}, height: { vz: 600, tall: 40 } } });
  d.prefabs.crate = { components: { crate: {}, height: { z: 80, tall: 10 } }, collider: { w: 40, h: 40 } };
  let s = createState(d, 1), top = 0;
  for (let i = 0; i < 60; i++) {
    s = step(d, builtinSystems, s, []);
    top = Math.max(top, hero(s).z);
  }
  assert.equal(top, 40, "머리(z + 40)가 상자 밑면(80)에서 멈춘다");
  assert.deepEqual(hero(s), { x: 120, y: 100, z: 0, vz: 0, ground: true });
});

test("move3d: 아주 빠르게 떨어져도 땅을 뚫지 않는다", () => {
  const d = def({}, { components: { hero: {}, height: { z: 500, vz: -9000, tall: 40 } } });
  assert.equal(hero(run(d, 10).s).z, 0);
});

test("standOnTerrain: 발을 그 자리의 땅 높이 + lift 에 둔다", () => {
  const d = def({ initial: [{ prefab: "coin", pos: { x: 250, y: 100 } }], systems: [{ use: "standOnTerrain", with: { tag: "coin", lift: 5 } }], camera: { follow: "coin", orbit: { distance: 300 } } });
  const e = entities(run(d, 1).s)[0];
  assert.equal((e.components.height as { z: number }).z, 30);
});

test("겹침: 둘 다 height 가 있으면 높이 구간도 겹쳐야 닿는다 (아래를 지나가면 닿지 않는다)", () => {
  const systems: GameDef["systems"] = [...walk, { use: "overlap", with: { a: "hero", b: "coin", enterEvent: "got" } }];
  const at = [{ prefab: "hero", pos: { x: 50, y: 100 } }, { prefab: "coin", pos: { x: 50, y: 100 } }];
  assert.ok(!run(def({ initial: at, systems }), 5).events.includes("got"), "키 40 인 몸은 z 100 의 동전에 닿지 않는다");
  assert.ok(run(def({ initial: at, systems }, { components: { hero: {}, height: { z: 0, vz: 600, tall: 40 } } }), 20).events.includes("got"), "뛰어오르면 닿는다");
});

test("move3d: 오르막을 달리다 뛰어오르는 동안은 onGround 가 아니다 (공중에서 다시 뛸 수 없다)", () => {
  const d = def({ initial: [{ prefab: "hero", pos: { x: 210, y: 100 } }] }, { vel: { x: 100, y: 0 } });
  let s = run(d, 5).s;
  assert.ok(hero(s).ground);
  const t = s.ecs.tables.find((x) => x.components.includes("hero"))!;
  (t.cols["height.vz"] as number[])[0] = 400; // 뛰어오른다 (jump 모듈이 하는 일)
  for (let i = 0; i < 10; i++) {
    s = step(d, builtinSystems, s, []);
    const h = hero(s);
    assert.ok(!h.ground && h.z > terrainHeight(hill, h.x, 100)!, `틱 ${i}: ${JSON.stringify(h)}`);
  }
});

test("move3d: 땅보다 낮게 놓인 엔티티는 땅 위로 올라오고 속도를 잃지 않는다", () => {
  const d = def({ initial: [{ prefab: "hero", pos: { x: 250, y: 100 } }] }, { vel: { x: 100, y: 0 } });
  const h = hero(run(d, 1).s);
  assert.ok(h.x === 252 && Math.abs(h.z - 26) < 1e-6 && h.ground, JSON.stringify(h));
});
