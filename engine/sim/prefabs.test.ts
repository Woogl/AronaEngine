// 프리팹 상속(extends)과 부모/자식(children + followParent).
import assert from "node:assert/strict";
import { test } from "node:test";
import { dumpState, entities } from "./ecs.ts";
import { resolvePrefab } from "./prefabs.ts";
import { ref, system } from "./params.ts";
import { builtinSystems } from "./systems.ts";
import { validateDef } from "./validate.ts";
import { createState, step } from "./world.ts";
import type { GameDef } from "./types.ts";

const def = (patch: Partial<GameDef> = {}): GameDef => ({
  id: "t",
  title: "t",
  description: "t",
  tickRate: 10,
  world: { width: 200, height: 200, background: "#000" },
  actions: {},
  vars: {},
  components: { body: {}, hp: { v: 3, max: 3 }, gun: {}, ship: {} },
  prefabs: {
    base: { components: { body: {}, hp: { v: 5, max: 5 } }, collider: { w: 10, h: 10 }, color: "#f00" },
    tank: { extends: "base", components: { hp: { v: 9 } }, color: "#0f0" },
    gun: { components: { gun: {} }, collider: { w: 4, h: 4 } },
    ship: { components: { ship: {} }, facing: 1, vel: { x: 10, y: 0 }, children: [{ prefab: "gun", offset: { x: 8, y: -2 } }] },
  },
  initial: [{ prefab: "ship", pos: { x: 50, y: 50 } }],
  systems: [{ use: "move" }, { use: "followParent" }],
  ...patch,
});

test("extends: 적은 값만 덮어쓰고 components 는 필드별로 합친다", () => {
  const p = resolvePrefab(def(), "tank")!;
  assert.equal(p.color, "#0f0");
  assert.deepEqual(p.collider, { w: 10, h: 10 });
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
  assert.deepEqual(gun.components.parent, { id: ship.id, ox: 8, oy: -2, flip: true });
  assert.equal(gun.facing, 1, "flip 이면 부모 facing 을 처음부터 따른다");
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
  // 부모 삭제 → 자식도 삭제
  const kill = def({ systems: [{ use: "outside", with: { tag: "ship", margin: -100, destroy: true } }, { use: "followParent" }] });
  s = step(kill, builtinSystems, createState(kill, 1), []);
  assert.equal(entities(s).length, 0);
  // parent.id 를 없는 번호로 바꾼 자식은 followParent 가 지운다
  const lost = def({ systems: [{ use: "lose" }, { use: "followParent" }] });
  const lose = system({}, "테스트: gun 의 parent.id 를 없는 번호로", (ctx) => {
    for (const { t, row } of ctx.rows("gun")) ctx.setField(t.ids[row], "parent.id", 999);
  });
  s = step(lost, { ...builtinSystems, lose }, createState(lost, 1), []);
  assert.deepEqual(entities(s).map((e) => e.prefab), ["ship"]);
});

test("ctx.destroy: 부모를 지우면 자식·손자도 그 자리에서 지워진다 (다음 시스템이 자식을 보지 않는다, 생성 대기 중인 자식도)", () => {
  const seen: boolean[] = [];
  const systems = {
    ...builtinSystems,
    killShips: system({}, "테스트: ship 을 모두 지운다", (ctx) => {
      for (const { t, row } of ctx.rows("ship")) ctx.destroy(t.ids[row]);
    }),
    countGuns: system({}, "테스트: 살아 있는 gun 이 있는지", (ctx) => void seen.push(ctx.rows("gun").some(({ t, row }) => ctx.alive(t.ids[row])))),
    spawnKill: system({}, "테스트: ship 을 만들고 바로 지운다", (ctx) => {
      const id = ctx.spawn("ship");
      ctx.destroy(id);
    }),
  };
  const d = def({ systems: [{ use: "killShips" }, { use: "countGuns" }] });
  d.prefabs.bolt = { components: { body: {} }, collider: { w: 2, h: 2 } };
  d.prefabs.gun.children = [{ prefab: "bolt" }]; // 손자
  const s = step(d, systems, createState(d, 1), []);
  assert.deepEqual(seen, [false], "같은 틱의 다음 시스템에서 자식이 이미 없다");
  assert.equal(entities(s).length, 0, "부모·자식·손자 모두");
  const fresh = def({ initial: [], systems: [{ use: "spawnKill" }] });
  assert.equal(entities(step(fresh, systems, createState(fresh, 1), [])).length, 0, "생성 대기 중인 자식도");
});

test("children: 자식 순환은 검증에서 거부", () => {
  const d = def();
  d.prefabs.gun.children = [{ prefab: "ship" }];
  assert.match(validateDef(d, builtinSystems).join("\n"), /children: 순환/);
});

test("ctx.spawn 도 자식을 함께 만든다", () => {
  const d = def({
    initial: [],
    systems: [{ use: "spawnOne", with: { prefab: "ship" } }, { use: "followParent" }],
  });
  const systems = { ...builtinSystems, spawnOne: system({ prefab: ref("prefab") }, "테스트: 매 틱 prefab 하나", (ctx, p) => void ctx.spawn(p.prefab)) };
  const s = step(d, systems, createState(d, 1), []);
  assert.deepEqual(
    entities(s).map((e) => e.prefab),
    ["ship", "gun"],
  );
  assert.deepEqual(validateDef(d, systems), []);
});

test("extends: 벡터·collider 는 항목별로 합친다", () => {
  const d = def();
  d.prefabs.tall = { extends: "base", collider: { w: 4 } };
  assert.deepEqual(resolvePrefab(d, "tall")?.collider, { w: 4, h: 10 });
});

test("children: flip false 면 생성 위치와 followParent 위치가 같다 (첫 프레임에 튀지 않음)", () => {
  const d = def();
  d.prefabs.ship = { ...d.prefabs.ship, facing: -1, vel: { x: 0, y: 0 }, children: [{ prefab: "gun", offset: { x: 8, y: 0 }, flip: false }] };
  const s0 = createState(d, 1);
  const s1 = step(d, builtinSystems, s0, []);
  assert.equal(entities(s0)[1].pos.x, 58);
  assert.equal(entities(s1)[1].pos.x, 58);
});

test("검증: 잘못된 children 모양은 던지지 않고 오류로 보고, followParent 는 씬마다 검사", () => {
  const d = def();
  d.prefabs.bad1 = { children: {} as unknown as [] };
  d.prefabs.bad2 = { children: [null] as unknown as [] };
  let errs = validateDef(d, builtinSystems).join("\n");
  assert.match(errs, /bad1\.children: 배열이어야 함/);
  assert.match(errs, /bad2\.children\[0\]: \{ prefab, offset\?, flip\? \} 객체여야 함/);
  const sc = def({ startScene: "a", scenes: { a: { systems: [{ use: "move" }] } } });
  errs = validateDef(sc, builtinSystems).join("\n");
  assert.match(errs, /scenes\.a: systems: 자식이 있는 프리팹\(ship\)이 생기므로 followParent 가 필요/);
});

test("extends: 깊이는 2단계까지, 덤프는 상속이 풀린 최종 값을 보여 준다", () => {
  const d = def();
  d.prefabs.boss = { extends: "tank", color: "#00f" }; // boss → tank → base (2단계)
  assert.deepEqual(validateDef(d, builtinSystems), []);
  d.prefabs.megaboss = { extends: "boss" }; // 3단계
  assert.match(validateDef(d, builtinSystems).join("\n"), /prefabs\.megaboss\.extends: 상속이 3단계 \(megaboss → boss → tank → base\)/);
  delete d.prefabs.megaboss;
  const dump = dumpState(createState(d, 1), d);
  assert.deepEqual(dump.prefabs?.boss.from, ["tank", "base"]);
  assert.equal(dump.prefabs?.boss.color, "#00f");
  assert.deepEqual(dump.prefabs?.boss.components?.hp, { v: 9, max: 5 });
});
