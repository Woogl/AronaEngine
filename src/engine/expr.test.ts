// Op 수식·조건: 결정론 삼각함수, 평가, if, 수식 값, 검증.
import assert from "node:assert/strict";
import { test } from "node:test";
import { entities } from "./ecs.ts";
import { datan2, dcos, dsin } from "./expr.ts";
import { builtinSystems } from "./systems.ts";
import { validateDef } from "./validate.ts";
import { createState, step } from "./world.ts";
import type { GameDef } from "./types.ts";

test("결정론 삼각함수: Math 와 1e-9 안에서 같다 (도 단위)", () => {
  for (let d = -720; d <= 720; d += 7.5) {
    assert.ok(Math.abs(dsin(d) - Math.sin((d * Math.PI) / 180)) < 1e-9, `sin ${d}`);
    assert.ok(Math.abs(dcos(d) - Math.cos((d * Math.PI) / 180)) < 1e-9, `cos ${d}`);
  }
  for (const [y, x] of [[1, 0], [0, -1], [-3, 4], [5, 5], [-1e-6, -1], [7, -0.5]]) {
    assert.ok(Math.abs(datan2(y, x) - (Math.atan2(y, x) * 180) / Math.PI) < 1e-9, `atan2 ${y},${x}`);
  }
  assert.equal(dsin(0), 0);
  assert.equal(dsin(90), 1);
});

const def = (systems: GameDef["systems"], patch: Partial<GameDef> = {}): GameDef => ({
  id: "t",
  title: "t",
  description: "t",
  thumbnail: {},
  tickRate: 10,
  world: { width: 200, height: 200, background: "#000" },
  actions: {},
  vars: { a: 0, b: 0, n: 3 },
  components: { hero: {}, hp: { v: 3 }, name: { s: "x" }, bullet: {} },
  prefabs: { hero: { components: { hero: {}, hp: {} } }, bullet: { components: { bullet: {} } } },
  initial: [{ prefab: "hero", pos: { x: 100, y: 100 } }],
  systems,
  ...patch,
});

test("수식: vars·사칙연산·0 나누기·tick 을 계산한다", () => {
  const d = def([
    {
      use: "everyTicks",
      with: {
        every: 1,
        do: [
          { op: "setVar", var: "a", value: { add: [{ mul: [{ var: "n" }, 2] }, { state: "tick" }, { div: [1, 0] }] } },
          { op: "addVar", var: "b", value: { max: [1, { sub: [{ var: "a" }, 10] }, { floor: { neg: 2.5 } }] } },
        ],
      },
    },
  ]);
  assert.deepEqual(validateDef(d, builtinSystems), []);
  const s = step(d, builtinSystems, createState(d, 1), []);
  assert.equal(s.vars.a, 6); // 3*2 + tick 0 + 0
  assert.equal(s.vars.b, 1);
});

test("if: 조건에 따라 then/else, 중첩 가능, 이벤트 엔티티 필드를 읽는다", () => {
  const d = def([
    { use: "collide", with: { a: "hero", b: "hero", event: "self" } }, // 짝이 없어 이벤트 없음
    {
      use: "everyTicks",
      with: {
        every: 1,
        do: [
          { op: "if", cond: { gt: [{ var: "n" }, 2] }, then: [{ op: "setVar", var: "a", value: 1 }], else: [{ op: "setVar", var: "a", value: 2 }] },
          { op: "if", cond: { and: [{ not: { eq: [{ var: "a" }, 2] } }, { lte: [0, 1] }] }, then: [{ op: "if", cond: { or: [{ lt: [1, 0] }, { ne: [1, 0] }] }, then: [{ op: "addVar", var: "b", value: 5 }] }] },
        ],
      },
    },
  ]);
  assert.deepEqual(validateDef(d, builtinSystems), []);
  const s = step(d, builtinSystems, createState(d, 1), []);
  assert.equal(s.vars.a, 1);
  assert.equal(s.vars.b, 5);
});

test("spawn: 위치·속도에 수식 (원형 탄막 4발), chance·rand 는 시드에 따라 결정론적", () => {
  const ring = [0, 90, 180, 270].map((deg) => ({
    op: "spawn",
    prefab: "bullet",
    pos: { x: 100, y: 100 },
    vel: { x: { mul: [{ cos: deg }, 50] }, y: { mul: [{ sin: deg }, 50] } },
  }));
  const d = def([{ use: "everyTicks", with: { every: 1, do: [...ring, { op: "if", cond: { chance: 0.5 }, then: [{ op: "setVar", var: "a", value: { rand: [1, 9] } }] }] } }]);
  assert.deepEqual(validateDef(d, builtinSystems), []);
  const s = step(d, builtinSystems, createState(d, 1), []);
  const vels = entities(s).filter((e) => e.prefab === "bullet").map((e) => [Math.round(e.vel.x), Math.round(e.vel.y)]);
  assert.deepEqual(vels, [[50, 0], [0, 50], [-50, 0], [0, -50]]);
  const again = step(d, builtinSystems, createState(d, 1), []);
  assert.equal(again.vars.a, s.vars.a);
});

test("검증: 모르는 수식·없는 변수·문자열 필드에 수식·잘못된 of 를 잡는다 (if 안까지)", () => {
  const d = def([
    {
      use: "everyTicks",
      with: {
        every: 1,
        do: [
          { op: "setVar", var: "a", value: { pow: [2, 3] } },
          { op: "if", cond: { gt: [{ var: "nope" }, 0] }, then: [{ op: "setField", target: "a", field: "name.s", value: { add: [1] } }] },
          { op: "if", cond: { has: "hero", of: "c" }, then: [] },
          { op: "addVar", var: "a", value: { field: "name.s", of: "a" } },
        ],
      },
    },
  ]);
  const errs = validateDef(d, builtinSystems).join("\n");
  assert.match(errs, /do\[0\]\.value: 모르는 수식/);
  assert.match(errs, /do\[1\]\.cond\.gt\[0\]\.var: vars 에 없는 변수 "nope"/);
  assert.match(errs, /do\[1\]\.then\[0\]\.value: name\.s 는 string/);
  assert.match(errs, /do\[2\]\.cond\.of: "a" 또는 "b"/);
  assert.match(errs, /do\[3\]\.value\.field: 숫자 컴포넌트 필드가 아님/);
});

test("수식: 넘침·NaN 은 0 으로 막아 State 가 JSON 그대로 유지된다", () => {
  const big = { mul: [1e200, 1e200] };
  const d = def([
    {
      use: "everyTicks",
      with: {
        every: 1,
        do: [
          { op: "setVar", var: "a", value: big },
          { op: "setVar", var: "b", value: { sin: big } },
          { op: "setVar", var: "n", value: 1e308 },
          { op: "addVar", var: "n", value: 1e308 },
        ],
      },
    },
  ]);
  const s = step(d, builtinSystems, createState(d, 1), []);
  assert.deepEqual([s.vars.a, s.vars.b, s.vars.n], [0, 0, 0]);
  assert.deepEqual(JSON.parse(JSON.stringify(s.vars)), s.vars);
});
