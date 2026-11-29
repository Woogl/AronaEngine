// ECS 저장소 계약: 명령 버퍼, 안정적 삭제, 아키타입 이동, 번호 비재사용, JSON 왕복.
import assert from "node:assert/strict";
import { test } from "node:test";
import { cloneState, core, dumpState, entities, entityCount } from "./ecs.ts";
import { num, ref, str, system } from "./params.ts";
import { builtinSystems } from "./systems.ts";
import { createState, hashState, step } from "./world.ts";
import type { GameDef, SystemRegistry } from "./types.ts";

const def = (systems: GameDef["systems"]): GameDef => ({
  id: "t",
  title: "t",
  description: "t",
  tickRate: 10,
  world: { width: 100, height: 100, background: "#000" },
  actions: {},
  vars: { n: 0 },
  components: { a: {}, hp: { v: 3 } },
  prefabs: { a: { components: { a: {} } }, b: { components: { a: {}, hp: { v: 5 } } } },
  initial: [1, 2, 3, 4].map((x) => ({ prefab: "a", pos: { x, y: 0 } })),
  systems,
});

/** 테스트용 시스템: 지정한 일을 하고, 같은 시스템 안에서 본 것을 vars 에 기록 */
const probe: SystemRegistry = {
  ...builtinSystems,
  spawnOne: system({ prefab: ref("prefab") }, "", (ctx, p) => {
    const id = ctx.spawn(p.prefab, { pos: { x: 50 } });
    ctx.game.vars.n = entityCountOf(ctx.tables()); // 아직 테이블에 없음
    ctx.game.vars.seen = ctx.alive(id) && ctx.get(id)?.pos.x === 50 ? 1 : 0; // 하지만 get/alive 로는 보임
  }),
  destroyId: system({ id: num() }, "", (ctx, p) => {
    ctx.destroy(p.id);
    ctx.game.vars.gone = ctx.get(p.id) === undefined ? 1 : 0;
  }),
  setHp: system({ id: num(), field: str() }, "", (ctx, p) => ctx.setField(p.id, p.field, 9)),
};
const entityCountOf = (ts: readonly { readonly ids: readonly number[] }[]) => ts.reduce((n, t) => n + t.ids.length, 0);

test("ECS: 생성은 시스템이 끝난 뒤 테이블에 들어가고, 그 전에도 get/alive 로 보인다", () => {
  const d = def([{ use: "spawnOne", with: { prefab: "b" } }]);
  const s = step(d, probe, createState(d, 1), []);
  assert.equal(s.vars.n, 4);
  assert.equal(s.vars.seen, 1);
  assert.equal(entityCount(s), 5);
  assert.deepEqual(entities(s).at(-1)?.components, { a: {}, hp: { v: 5 } });
});

test("ECS: 삭제는 바로 get 에서 사라지고, 테이블의 나머지 순서는 유지된다", () => {
  const d = def([{ use: "destroyId", with: { id: 2 } }]);
  const s = step(d, probe, createState(d, 1), []);
  assert.equal(s.vars.gone, 1);
  const t = s.ecs.tables[0];
  assert.deepEqual(t.ids, [1, 3, 4]);
  assert.deepEqual(core(t).x, [1, 3, 4], "열도 같은 순서로 압축");
});

test("ECS: 없는 컴포넌트에 setField 하면 다른 아키타입으로 옮겨지고 번호·값은 유지된다", () => {
  const d = def([{ use: "setHp", with: { id: 2, field: "hp.v" } }]);
  const s = step(d, probe, createState(d, 1), []);
  assert.deepEqual(
    s.ecs.tables.map((t) => [t.key, t.ids]),
    [["a", [1, 3, 4]], ["a+hp", [2]]],
  );
  const e = entities(s).find((x) => x.id === 2)!;
  assert.equal(e.pos.x, 2);
  assert.deepEqual(e.components, { a: {}, hp: { v: 9 } });
  // 이미 있으면 같은 테이블에서 값만 바뀐다
  const s2 = step(d, probe, s, []);
  assert.equal(s2.ecs.tables.length, 2);
});

test("ECS: 다른 아키타입으로 옮겨져도 테이블 안은 번호 순이고, 충돌 쌍은 번호 순으로 처리된다", () => {
  const d = def([{ use: "setHp", with: { id: 3, field: "hp.v" } }]);
  let s = step(d, probe, createState(d, 1), []); // 3 → a+hp
  s = step(def([{ use: "setHp", with: { id: 1, field: "hp.v" } }]), probe, s, []); // 1 → a+hp (3 보다 앞에)
  assert.deepEqual(s.ecs.tables.find((t) => t.key === "a+hp")?.ids, [1, 3]);
  // 모든 엔티티가 한 점에 겹치게 하고 overlap: 이벤트 a/b 쌍이 번호 순서여야 한다
  for (const t of s.ecs.tables) for (let r = 0; r < t.ids.length; r++) core(t).x[r] = 0;
  const c = def([{ use: "overlap", with: { a: "a", b: "a", event: "hit" } }]);
  const out = step(c, probe, s, []);
  const pairs = out.events.map((e) => `${e.a}-${e.b}`);
  assert.deepEqual(pairs.slice(0, 3), ["1-2", "1-3", "1-4"]);
  assert.equal(pairs[3], "2-1");
});

test("ECS: setField 에 없는 필드를 주면 분명한 오류", () => {
  const d = def([{ use: "setHp", with: { id: 1, field: "hp.nope" } }]);
  assert.throws(() => step(d, probe, createState(d, 1), []), /없는 컴포넌트 필드 "hp\.nope"/);
});

test("ECS: 번호는 재사용하지 않고, 빈 아키타입은 버린다", () => {
  const d = def([{ use: "destroyId", with: { id: 4 } }, { use: "spawnOne", with: { prefab: "b" } }]);
  const s = step(d, probe, createState(d, 1), []);
  assert.deepEqual(
    entities(s).map((e) => e.id),
    [1, 2, 3, 5],
  );
  const d2 = def([{ use: "destroyId", with: { id: 5 } }]);
  const s2 = step(d2, probe, s, []);
  assert.deepEqual(
    s2.ecs.tables.map((t) => t.key),
    ["a"],
  );
});

test("ECS: State 는 JSON 왕복 후에도 같은 결과를 낸다 (저장·리플레이·멀티플레이 대비)", () => {
  const d = def([{ use: "move" }, { use: "spawnOne", with: { prefab: "b" } }, { use: "setHp", with: { id: 1, field: "hp.v" } }]);
  let a = createState(d, 7);
  let b = JSON.parse(JSON.stringify(a));
  for (let i = 0; i < 5; i++) {
    a = step(d, probe, a, []);
    b = JSON.parse(JSON.stringify(step(d, probe, b, [])));
  }
  assert.equal(hashState(a), hashState(b));
});

test("ECS: dumpState 는 엔티티별로 읽기 쉬운 JSON 과 아키타입 요약을 준다", () => {
  const d = def([]);
  const dump = dumpState(createState(d, 1));
  assert.deepEqual(dump.archetypes, [{ components: ["a"], count: 4 }]);
  assert.deepEqual(dump.entities[0], { id: 1, prefab: "a", components: { a: {} }, pos: { x: 1, y: 0 }, vel: { x: 0, y: 0 }, collider: { shape: "rect", w: 16, h: 16 }, color: "#fff" });
});

test("ECS: cloneState 는 structuredClone 과 같은 값을 만들고 원본과 공유하지 않는다", () => {
  const d = def([{ use: "spawnOne", with: { prefab: "b" } }, { use: "setHp", with: { id: 1, field: "hp.v" } }]);
  let s = createState(d, 3);
  s = step(d, probe, s, []);
  const c = cloneState(s);
  assert.deepEqual(c, structuredClone(s));
  core(c.ecs.tables[0]).x[0] = 999;
  c.vars.n = 42;
  c.touching.k = [1, 2];
  assert.notEqual(core(s.ecs.tables[0]).x[0], 999);
  assert.notEqual(s.vars.n, 42);
  assert.equal(s.touching.k, undefined, "overlap 진입·이탈 기록도 공유하지 않는다");
});

test("ECS: 타입을 우회해 열 길이를 바꾼 시스템은 바로 오류로 잡힌다", () => {
  const bad = {
    ...probe,
    grow: system({}, "", (ctx) => {
      const c = core(ctx.tables("a")[0]);
      c.x[c.x.length] = 0; // 인덱스 쓰기로 행을 늘림 (명령 버퍼를 거치지 않음)
    }),
  };
  const d = def([{ use: "grow" }]);
  assert.throws(() => step(d, bad, createState(d, 1), []), /grow 가 테이블 a 의 열 x 길이를 직접 바꿨다/);
});

test("상태에 NaN·Infinity 가 있으면 해시가 경로와 함께 오류 (JSON 이 null 로 바꿔 조용히 넘어가지 않게)", () => {
  const s = createState(def([]), 1);
  s.vars.speed = Number.NaN;
  assert.throws(() => hashState(s), /state\.vars\.speed/);
});

test("ECS: 번호로 찾기는 찾는 횟수가 적든 많든(색인을 만든 뒤에도), 삭제·생성·이동 뒤에도 같은 엔티티를 준다", () => {
  const many: GameDef = { ...def([{ use: "churn" }, { use: "lookAll" }]), initial: Array.from({ length: 400 }, (_, i) => ({ prefab: i % 2 ? "a" : "b", pos: { x: i, y: 0 } })) };
  const systems: SystemRegistry = {
    ...builtinSystems,
    // 몇 개를 지우고, 하나 만들고, 하나는 컴포넌트를 붙여 다른 테이블로 옮긴다
    churn: system({}, "", (ctx) => {
      for (const id of [3, 10, 11, 200]) ctx.destroy(id);
      ctx.spawn("b", { pos: { x: 999 } });
      ctx.addComponent(21, "hp", { v: 7 }); // 21 번은 a 프리팹 (hp 없음)
    }),
    // 틱마다 look 번만 찾는다: 적으면 이분 탐색, 많으면 색인
    lookAll: system({}, "", (ctx) => {
      let ok = 1;
      const look = ctx.game.tick % 2 ? 5 : 2000;
      for (let k = 0; k < look; k++) {
        const id = 1 + ((k * 7) % 420);
        const at = ctx.locate(id);
        const e = ctx.get(id);
        if ((at !== undefined) !== ctx.alive(id) || (at !== undefined) !== (e !== undefined)) ok = 0;
        if (at && (at.t.ids[at.row] !== id || e?.id !== id)) ok = 0;
      }
      ctx.game.vars.n = ok;
    }),
  };
  let s = createState(many, 1);
  for (let i = 0; i < 4; i++) {
    s = step(many, systems, s, []);
    assert.equal(s.vars.n, 1, `틱 ${i}`);
  }
  const ids = entities(s).map((e) => e.id);
  assert.ok(![3, 10, 11, 200].some((id) => ids.includes(id)));
  assert.equal(entities(s).find((e) => e.id === 21)?.components.hp.v, 7);
  for (const t of s.ecs.tables) assert.deepEqual(t.ids, t.ids.slice().sort((p, q) => p - q)); // 행은 번호 순
});
