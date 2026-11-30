// 무리 장치 테스트: nearGrid·forEachNear 가 모든 쌍 비교와 같은 것을 같은 차례로 찾는지, separate 가 겹친 무리를 흩고 못 걷는 칸을 지키는지, 결정론.
import assert from "node:assert/strict";
import { test } from "node:test";
import { core, entities } from "./ecs.ts";
import { canWalk } from "./flow.ts";
import { navMesh } from "./nav.ts";
import { forEachNear, nearGrid } from "./spatial.ts";
import { builtinSystems } from "./systems.ts";
import { validateDef } from "./validate.ts";
import { createState, hashState, step } from "./world.ts";
import type { GameDef } from "./types.ts";

const h = (i: number, k: number) => (((i * 2654435761 + k * 40503) >>> 0) % 100000) / 100000;

function crowd(n: number, spread: number, extra: Partial<GameDef> = {}): GameDef {
  const initial: GameDef["initial"] = [];
  for (let i = 0; i < n; i++) initial.push({ prefab: i % 5 === 0 ? "ogre" : "grunt", pos: { x: 200 + (h(i, 1) - 0.5) * spread, y: 200 + (h(i, 2) - 0.5) * spread } });
  return {
    id: "t", title: "t", description: "t", tickRate: 60, world: { width: 400, height: 400, background: "#000" }, actions: {}, vars: {},
    components: { unit: { mass: 1 }, wall: {} },
    prefabs: {
      grunt: { components: { unit: {} }, collider: { shape: "circle", w: 8, h: 8 } },
      ogre: { components: { unit: { mass: 4 } }, collider: { shape: "circle", w: 16, h: 16 } },
      rock: { components: { wall: {} }, collider: { w: 40, h: 400 } },
    },
    initial, systems: [{ use: "separate", with: { tag: "unit", mass: "unit.mass" } }], hud: [], ...extra,
  };
}

test("nearGrid·forEachNear: 모든 엔티티를 훑은 것과 같은 것을 찾고, 차례가 늘 같다", () => {
  const def = crowd(400, 300);
  const s = createState(def, 1);
  const g = nearGrid(s.ecs.tables, 20);
  const all = entities(s);
  for (const [x, y, r] of [[200, 200, 30], [60, 340, 55], [0, 0, 10], [200, 200, 0], [390, 10, 1000]]) {
    const found: number[] = [];
    forEachNear(g, x, y, r, (t, row, d2) => {
      const c = core(t);
      assert.equal(d2, (c.x[row] - x) ** 2 + (c.y[row] - y) ** 2);
      found.push(t.ids[row]);
    });
    const want = all.filter((e) => (e.pos.x - x) ** 2 + (e.pos.y - y) ** 2 <= r * r).map((e) => e.id);
    assert.deepEqual([...found].sort((a, b) => a - b), want.sort((a, b) => a - b), `(${x}, ${y}) r ${r}`);
    const again: number[] = [];
    forEachNear(nearGrid(s.ecs.tables, 20), x, y, r, (t, row) => void again.push(t.ids[row]));
    assert.deepEqual(again, found);
  }
  let seen = 0;
  forEachNear(g, 200, 200, 1000, () => ++seen === 3);
  assert.equal(seen, 3, "visit 이 true 를 돌려주면 그만둔다");
});

test("separate: 한 점에 뭉친 무리가 겹치지 않게 흩어지고, 무거운 쪽이 덜 밀린다", () => {
  const def = crowd(60, 6);
  assert.deepEqual(validateDef(def, builtinSystems), []);
  let s = createState(def, 1);
  for (let i = 0; i < 300; i++) s = step(def, builtinSystems, s, []);
  const es = entities(s);
  let worst = 0;
  for (const a of es) for (const b of es) if (a.id < b.id) worst = Math.max(worst, (a.collider.w + b.collider.w) / 2 - Math.sqrt((a.pos.x - b.pos.x) ** 2 + (a.pos.y - b.pos.y) ** 2));
  assert.ok(worst < 0.5, `가장 깊은 겹침 ${worst}`);
  // 둘만: 무게 1 과 4 가 겹치면 가벼운 쪽이 네 배 밀린다
  const two = crowd(0, 0);
  two.initial = [{ prefab: "grunt", pos: { x: 100, y: 100 } }, { prefab: "ogre", pos: { x: 110, y: 100 } }];
  const [a, b] = entities(step(two, builtinSystems, createState(two, 1), []));
  assert.ok(Math.abs(a.pos.x - (100 - 2 * 0.8)) < 1e-9 && Math.abs(b.pos.x - (110 + 2 * 0.2)) < 1e-9, `${a.pos.x} ${b.pos.x}`);
  // 꼭 같은 자리의 둘도 갈라진다
  two.initial = [{ prefab: "grunt", pos: { x: 100, y: 100 } }, { prefab: "grunt", pos: { x: 100, y: 100 } }];
  const [c, d] = entities(step(two, builtinSystems, createState(two, 1), []));
  assert.deepEqual([c.pos.x, d.pos.x, c.pos.y, d.pos.y], [96, 104, 100, 100]);
});

test("separate: 같은 시드면 같은 해시, walk 면 못 걷는 칸으로 밀려나지 않고 들어선 것은 되돌린다", () => {
  const def = crowd(200, 40, { nav: { cell: 10, blocks: ["wall"] } });
  def.initial.push({ prefab: "rock", pos: { x: 240, y: 200 } }); // 무리 바로 오른쪽의 벽 (x 220~260)
  def.systems = [{ use: "separate", with: { tag: "unit", walk: true } }];
  assert.deepEqual(validateDef(def, builtinSystems), []);
  const run = () => {
    let s = createState(def, 7);
    for (let i = 0; i < 120; i++) s = step(def, builtinSystems, s, []);
    return s;
  };
  const s = run();
  assert.equal(hashState(s), hashState(run()));
  const m = navMesh(def);
  const units = entities(s).filter((e) => e.prefab !== "rock");
  assert.ok(units.every((e) => canWalk(m, e.pos.x, e.pos.y)), "모두 걸을 수 있는 칸에 있다");
  assert.ok(units.every((e) => e.pos.x < 220), "벽 너머로 새지 않는다");
  assert.ok(Math.min(...units.map((e) => e.pos.x)) < 150, "벽 반대쪽으로 퍼졌다");
  // 벽 안에 놓인 것은 가장 가까운 걸을 수 있는 칸으로
  const inside = crowd(0, 0, { nav: { cell: 10, blocks: ["wall"] } });
  inside.initial = [{ prefab: "rock", pos: { x: 240, y: 200 } }, { prefab: "grunt", pos: { x: 224, y: 203 } }];
  inside.systems = def.systems;
  const g = entities(step(inside, builtinSystems, createState(inside, 1), [])).find((e) => e.prefab === "grunt");
  assert.ok(g && g.pos.x < 220 && g.pos.x > 219.9 && g.pos.y === 203, JSON.stringify(g?.pos));
});
