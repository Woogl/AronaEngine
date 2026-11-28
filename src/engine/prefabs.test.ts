// 프리팹 상속(extends)과 부모/자식(children + followParent).
import assert from "node:assert/strict";
import { test } from "node:test";
import { entities } from "./ecs.ts";
import { resolvePrefab } from "./prefabs.ts";
import { builtinSystems } from "./systems.ts";
import { validateDef } from "./validate.ts";
import { createState, step } from "./world.ts";
import type { GameDef } from "./types.ts";

const def = (patch: Partial<GameDef> = {}): GameDef => ({
  id: "t",
  title: "t",
  tickRate: 10,
  world: { width: 200, height: 200, background: "#000" },
  actions: {},
  vars: {},
  components: { body: {}, hp: { v: 3, max: 3 }, gun: {}, ship: {} },
  prefabs: {
    base: { components: { body: {}, hp: { v: 5, max: 5 } }, size: { x: 10, y: 10 }, color: "#f00" },
    tank: { extends: "base", components: { hp: { v: 9 } }, color: "#0f0" },
    gun: { components: { gun: {} }, size: { x: 4, y: 4 } },
    ship: { components: { ship: {} }, facing: 1, vel: { x: 10, y: 0 }, children: [{ prefab: "gun", offset: { x: 8, y: -2 } }] },
  },
  initial: [{ prefab: "ship", pos: { x: 50, y: 50 } }],
  systems: [{ use: "move" }, { use: "followParent" }],
  ...patch,
});

test("extends: 적은 값만 덮어쓰고 components 는 필드별로 합친다", () => {
  const p = resolvePrefab(def(), "tank")!;
  assert.equal(p.color, "#0f0");
  assert.deepEqual(p.size, { x: 10, y: 10 });
  assert.deepEqual(p.components, { body: {}, hp: { v: 9, max: 5 } });
  assert.equal(p.extends, undefined);
});

test("extends: 없는 프리팹·순환은 검증에서 거부", () => {
  const d = def();
  d.prefabs.a = { extends: "b" };
  d.prefabs.b = { extends: "a" };
  d.prefabs.c = { extends: "nope" };
  const errs = validateDef(d, builtinSystems).join("\n");
  assert.match(errs, /prefabs\.a\.extends: 순환/);
  assert.match(errs, /prefabs\.c\.extends: 없는 프리팹 "nope"/);
});

test("children: 부모와 함께 생성되고 parent 컴포넌트로 이어진다 (부모 번호가 더 작다)", () => {
  const s = createState(def(), 1);
  const [ship, gun] = entities(s);
  assert.equal(ship.prefab, "ship");
  assert.equal(gun.prefab, "gun");
  assert.deepEqual(gun.components.parent, { id: ship.id, ox: 8, oy: -2 });
  assert.deepEqual(gun.pos, { x: 58, y: 48 });
});

test("followParent: 부모를 따라 움직이고, facing 이 -1 이면 오프셋을 뒤집고, 부모가 사라지면 함께 사라진다", () => {
  const d = def();
  let s = step(d, builtinSystems, createState(d, 1), []); // 부모 x 50 → 51
  let [ship, gun] = entities(s);
  assert.equal(ship.pos.x, 51);
  assert.deepEqual(gun.pos, { x: 59, y: 48 });
  // 부모가 왼쪽을 보면 총이 반대편으로
  const flipped = def({ prefabs: { ...d.prefabs, ship: { ...d.prefabs.ship, facing: -1 } } });
  s = step(flipped, builtinSystems, createState(flipped, 1), []);
  [ship, gun] = entities(s);
  assert.equal(gun.pos.x, ship.pos.x - 8);
  assert.equal(gun.facing, -1);
  // 부모 삭제 → 자식도 삭제 (orphan 기본 destroy)
  const kill = def({ systems: [{ use: "despawnOutside", with: { tag: "ship", margin: -100 } }, { use: "followParent" }] });
  s = step(kill, builtinSystems, createState(kill, 1), []);
  assert.equal(entities(s).length, 0);
});

test("children: 자식 순환은 검증에서 거부", () => {
  const d = def();
  d.prefabs.gun.children = [{ prefab: "ship" }];
  assert.match(validateDef(d, builtinSystems).join("\n"), /children: 순환/);
});

test("Op spawn 도 자식을 함께 만든다", () => {
  const d = def({
    initial: [],
    systems: [{ use: "everyTicks", with: { every: 1, do: [{ op: "spawn", prefab: "ship" }] } }, { use: "followParent" }],
  });
  const s = step(d, builtinSystems, createState(d, 1), []);
  assert.deepEqual(
    entities(s).map((e) => e.prefab),
    ["ship", "gun"],
  );
  assert.deepEqual(validateDef(d, builtinSystems), []);
});
