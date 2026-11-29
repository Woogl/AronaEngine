// 타임라인: 되감기(어느 틱이든 처음부터 돌린 것과 같은 상태), 기록 버리기, 값 고치기
import assert from "node:assert/strict";
import { test } from "node:test";
import { entities } from "./ecs.ts";
import { system } from "./params.ts";
import { builtinSystems } from "./systems.ts";
import { createTimeline, record, stateAt, truncate, withField, withVar } from "./timeline.ts";
import { createState, hashState, step } from "./world.ts";
import type { GameDef, State } from "./types.ts";

const def: GameDef = {
  id: "g",
  title: "g",
  description: "g",
  tickRate: 60,
  world: { width: 100000, height: 100, background: "#000" },
  actions: { go: { keys: ["d"] } },
  vars: { n: 0, name: "a" },
  components: { hero: {}, health: { hp: 3 } },
  prefabs: { hero: { components: { hero: {}, health: {} }, collider: { w: 4, h: 4 } } },
  initial: [{ prefab: "hero", pos: { x: 10, y: 10 } }],
  systems: [{ use: "rule" }, { use: "move" }],
};
const systems = {
  ...builtinSystems,
  rule: system({}, "테스트: go 를 누른 틱마다 난수만큼 n 을 늘린다", (ctx) => {
    if (ctx.input.has("go")) ctx.game.vars.n = Number(ctx.game.vars.n) + ctx.rng.int(1, 9);
  }),
};
const input = (i: number) => (i % 3 === 0 ? ["go"] : []);

/** n틱 돌린 타임라인과 틱마다의 해시 (0틱부터) */
function play(n: number) {
  let s = createState(def, 5);
  const tl = createTimeline(s);
  const hashes = [hashState(s)];
  for (let i = 0; i < n; i++) {
    s = step(def, systems, s, input(i));
    record(tl, input(i), s);
    hashes.push(hashState(s));
  }
  return { tl, hashes, last: s };
}

test("stateAt: 어느 틱으로 되감아도 처음부터 돌린 상태와 같다 (사본 사이·사본 자리·범위 밖)", () => {
  const { tl, hashes } = play(500);
  for (const n of [0, 1, 59, 60, 61, 120, 333, 499, 500]) assert.equal(hashState(stateAt(tl, def, systems, n)), hashes[n], `틱 ${n}`);
  assert.equal(hashState(stateAt(tl, def, systems, -5)), hashes[0]);
  assert.equal(hashState(stateAt(tl, def, systems, 9999)), hashes[500]);
  assert.throws(() => stateAt(tl, def, systems, NaN), /틱은 숫자여야/);
});

test("record: 사본이 상한을 넘으면 하나 걸러 버리고 간격을 두 배로 (되감기 결과는 그대로)", () => {
  const { tl, hashes } = play(60 * 65);
  assert.equal(tl.every, 120);
  assert.equal(tl.keys.length, 32);
  for (const n of [119, 120, 121, 240, 3000, 3900]) assert.equal(hashState(stateAt(tl, def, systems, n)), hashes[n], `틱 ${n}`);
});

test("truncate: 되감은 자리 뒤의 기록을 버리고 거기서 이어 적는다", () => {
  const { tl, hashes } = play(200);
  truncate(tl, 130);
  assert.equal(tl.inputs.length, 130);
  assert.equal(tl.keys.length, 2);
  let s = stateAt(tl, def, systems, 130);
  assert.equal(hashState(s), hashes[130]);
  for (let i = 130; i < 200; i++) record(tl, input(i), (s = step(def, systems, s, input(i))));
  assert.equal(hashState(stateAt(tl, def, systems, 200)), hashes[200]);
});

test("withVar·withField: 고친 새 State 를 주고 받은 State 는 그대로, 없는 이름·다른 타입은 오류", () => {
  const s: State = play(3).last;
  const before = hashState(s);
  const id = entities(s)[0].id;
  assert.equal(withVar(s, "n", 99).vars.n, 99);
  assert.equal(withVar(s, "name", "b").vars.name, "b");
  const moved = entities(withField(withField(withField(s, id, "pos.x", 50), id, "health.hp", 1), id, "sprite", "hero"))[0];
  assert.deepEqual([moved.pos.x, moved.components.health.hp, moved.sprite], [50, 1, "hero"]);
  assert.equal(hashState(s), before);
  assert.throws(() => withVar(s, "nope", 1), /없는 변수 "nope"/);
  assert.throws(() => withVar(s, "n", "x"), /변수 "n" 는 number/);
  assert.throws(() => withVar(s, "n", Infinity), /변수 "n" 는 number/);
  assert.throws(() => withField(s, id, "health.mp", 1), /"health.mp" 가 없다/);
  assert.throws(() => withField(s, id, "pos.x", "left"), /"pos.x" 는 number/);
  assert.throws(() => withField(s, 9999, "pos.x", 1), /없는 엔티티 #9999/);
  assert.throws(() => withField(s, id, "facing", "x"), /"facing" 는 number/);
  assert.throws(() => withField(s, id, "sprite", 3), /"sprite" 는 string/);
  assert.throws(() => withField(s, id, "collider.w", -5), /0 보다 커야/);
});
