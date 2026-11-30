// spawner 모듈 테스트: 스포너 엔티티마다 everyTicks 마다 자기 상자 안에 스폰, rampPerSpawn 만큼 간격이 줄고 minEveryTicks 아래로는 안 준다.
import assert from "node:assert/strict";
import { test } from "node:test";
import { has, withSystemComponents } from "../../engine/sim/components.ts";
import { entities } from "../../engine/sim/ecs.ts";
import { builtinSystems } from "../../engine/sim/systems.ts";
import type { GameDef, State } from "../../engine/sim/types.ts";
import { validateDef } from "../../engine/sim/validate.ts";
import { createState, step } from "../../engine/sim/world.ts";
import { systems as mod } from "./index.ts";

const systems = { ...builtinSystems, ...mod };
const raw = (spawners: Record<string, unknown>[]): GameDef => ({
  id: "t",
  title: "t",
  description: "t",
  tickRate: 10,
  world: { width: 200, height: 100, background: "#000" },
  actions: {},
  vars: {},
  components: { rock: {} },
  prefabs: {
    rock: { components: { rock: {} }, collider: { w: 10, h: 10 } },
    ...Object.fromEntries(spawners.map((c, i) => [`sp${i}`, { components: { spawner: c }, collider: { w: 0, h: 0 } }])),
  },
  initial: spawners.map((_, i) => ({ prefab: `sp${i}`, pos: { x: 0, y: 0 } })),
  systems: [{ use: "spawner" }],
});
const build = (spawners: Record<string, unknown>[]) => withSystemComponents(raw(spawners), systems).def;
const def = build([{ prefab: "rock", everyTicks: 4, rampPerSpawn: 1, minEveryTicks: 2, speedYMin: 5, speedYMax: 5 }]);
const rocks = (s: State) => entities(s).filter((e) => has(e, "rock"));

test("spawner: 정의가 유효하다", () => assert.deepEqual(validateDef(def, systems), []));

test("spawner: 간격 4 → 3 → 2 → 2 틱, 스포너 상자(월드 폭, 위쪽 밖) 안의 자리에 speedY 로", () => {
  const d = build([{ prefab: "rock", everyTicks: 4, rampPerSpawn: 1, minEveryTicks: 2, speedYMin: 5, speedYMax: 5 }]);
  d.prefabs.sp0.collider = { w: 190, h: 0 };
  d.initial[0].pos = { x: 100, y: -10 };
  let s: State = createState(d, 7);
  const at: number[] = [];
  for (let t = 1; t <= 12; t++) {
    const before = rocks(s).length;
    s = step(d, systems, s, []);
    if (rocks(s).length > before) at.push(t);
  }
  assert.deepEqual(at, [4, 7, 9, 11]);
  const xs = rocks(s).map((e) => e.pos.x);
  assert.ok(new Set(xs).size > 1, `상자 안 여러 자리: ${xs}`);
  for (const e of rocks(s)) {
    assert.ok(e.pos.x >= 5 && e.pos.x <= 195, `x=${e.pos.x}`);
    assert.equal(e.pos.y, -10);
    assert.equal(e.vel.y, 5);
  }
});

test("spawner: 같은 프리팹을 쓰는 스포너 둘은 상태를 따로 갖는다", () => {
  const d = build([{ prefab: "rock", everyTicks: 3 }, { prefab: "rock", everyTicks: 5 }]);
  let s: State = createState(d, 1);
  for (let t = 0; t < 15; t++) s = step(d, systems, s, []);
  assert.equal(rocks(s).length, 5 + 3, "3틱마다 5개 + 5틱마다 3개");
});

test("spawner: prefab 목록의 이름이 없거나 비면 검증기가 거부한다", () => {
  const errs = validateDef(build([{ prefab: "rock rok", everyTicks: 3 }, { everyTicks: 3 }]), systems).join("\n");
  assert.match(errs, /prefabs\.sp0\.components\.spawner\.prefab: 없는 프리팹 "rok"/);
  assert.match(errs, /prefabs\.sp1\.components\.spawner\.prefab: 프리팹 이름이 하나 이상 필요/);
});

test("spawner: extends 로 물려받은 prefab 목록도 본다", () => {
  const d = build([{ prefab: "rock", everyTicks: 3 }]);
  d.prefabs.fast = { extends: "sp0", components: { spawner: { everyTicks: 1 } } };
  assert.deepEqual(validateDef(d, systems), []);
});

test("spawner: 스포너가 만드는 프리팹에 자식이 있으면 그 씬에 followParent 가 필요하다", () => {
  const d = build([{ prefab: "rock", everyTicks: 3 }]);
  d.prefabs.rock.children = [{ prefab: "rock_tail", offset: { x: 0, y: 4 } }];
  d.prefabs.rock_tail = { collider: { w: 4, h: 4 } };
  assert.match(validateDef(d, systems).join("\n"), /자식이 있는 프리팹\(rock\)이 생기므로 followParent 가 필요/);
});

test("spawner: 상자가 0 이면 스포너 엔티티 자리 그대로 만든다", () => {
  const d = build([{ prefab: "rock", everyTicks: 2 }]);
  d.initial[0].pos = { x: 150, y: 60 };
  let s: State = createState(d, 3);
  for (let t = 0; t < 4; t++) s = step(d, systems, s, []);
  assert.equal(rocks(s).length, 2);
  for (const e of rocks(s)) assert.deepEqual(e.pos, { x: 150, y: 60 });
});
