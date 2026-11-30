// knockback 모듈 테스트: 맞힌 쪽 반대로 밀리고, 경직 동안 AI 속도를 덮어쓰며 0 으로 줄고, 옆에서 보는 판은 가로로만 밀며 위로 튕긴다.
import assert from "node:assert/strict";
import { test } from "node:test";
import { has, withSystemComponents } from "../../engine/sim/components.ts";
import { core, entities } from "../../engine/sim/ecs.ts";
import { builtinSystems } from "../../engine/sim/systems.ts";
import type { GameDef, State, SystemRef } from "../../engine/sim/types.ts";
import { validateDef } from "../../engine/sim/validate.ts";
import { createState, step } from "../../engine/sim/world.ts";
import { system } from "../../engine/sim/params.ts";
import { systems as mod } from "./index.ts";

/** 테스트용 AI: 매 틱 foe 를 오른쪽으로 걷게 한다 (경직 중에도 속도를 정한다) */
const walk = system({}, "foe 를 오른쪽으로 30 으로", (ctx) => {
  for (const t of ctx.tables("foe")) {
    const c = core(t);
    for (let r = 0; r < t.ids.length; r++) c.vx[r] = 30;
  }
});
const systems = { ...builtinSystems, ...mod, walk };
const raw = (knock: Record<string, unknown>, extra: SystemRef[] = []): GameDef => ({
  id: "g",
  title: "g",
  description: "g",
  tickRate: 10,
  world: { width: 1000, height: 1000, background: "#000" },
  actions: {},
  vars: {},
  components: { foe: {}, blade: {}, weight: { k: 1 } },
  prefabs: {
    foe: { components: { foe: {}, weight: { k: 0.5 } }, collider: { w: 20, h: 20 } },
    blade: { components: { blade: {} }, collider: { w: 20, h: 20 } },
  },
  initial: [
    { prefab: "foe", pos: { x: 500, y: 500 } },
    { prefab: "blade", pos: { x: 485, y: 491 } },
  ],
  systems: [
    { use: "walk" },
    { use: "knocked", with: { tag: "foe", ...(knock.axes ? { axes: knock.axes } : {}) } },
    ...extra,
    { use: "move", with: { tag: "foe" } },
    { use: "overlap", with: { a: "foe", b: "blade", enterEvent: "hit" } },
    { use: "knockback", with: { tag: "foe", on: "hit", ...knock } },
  ],
});
const def = (knock: Record<string, unknown>, extra?: SystemRef[]) => withSystemComponents(raw(knock, extra), systems).def;
const foe = (s: State) => entities(s).find((e) => has(e, "foe"))!;
const run = (d: GameDef, ticks: number, seen?: (s: State) => void) => {
  assert.deepEqual(validateDef(d, systems), []);
  let s = createState(d, 1);
  for (let i = 0; i < ticks; i++) (s = step(d, systems, s, [])), seen?.(s);
  return s;
};

test("knockback: 맞힌 쪽 반대로 speed × resist 로 밀고, 경직 ticks 동안 AI 속도를 덮어쓰며 0 으로 고르게 준다", () => {
  const vx: number[] = [];
  run(def({ speed: 100, ticks: 4, resist: "weight.k" }), 7, (s) => vx.push(foe(s).vel.x));
  // 1틱: 걷다 칼에 닿아 바로 밀린 속도가 붙고, 그 뒤 4틱 동안 밀린 속도의 4/4·3/4·2/4·1/4 로 AI 속도를 덮어쓰고, 끝나면 다시 걷는다
  const dir = 18 / Math.sqrt(18 * 18 + 9 * 9), full = 100 * 0.5 * dir; // 1틱에 3 걸어간 자리(503, 500)에서 칼(485, 491) 반대쪽
  const want = [full, full, full * 0.75, full * 0.5, full * 0.25, 30, 30];
  vx.forEach((v, i) => assert.ok(Math.abs(v - want[i]) < 1e-9, `${i + 1}틱 vx ${v} (바란 값 ${want[i]})`));
  const k = foe(run(def({ speed: 100, ticks: 4 }), 2));
  assert.equal(Number(k.components.knock.ticks), 3, "경직 틱이 줄어든다");
});

test("knockback: axes x 면 가로로만 (방향은 부호만) 밀고, lift 면 맞은 틱에 위로 튕긴다", () => {
  let first: { x: number; y: number } | undefined;
  run(def({ speed: 80, ticks: 3, axes: "x", lift: 200 }), 1, (s) => (first = foe(s).vel));
  assert.deepEqual(first, { x: 80, y: -200 });
});

test("knockback: knocked 없이 쓰면 검증기가 거부한다", () => {
  const d = def({ speed: 1, ticks: 1 });
  d.systems = d.systems.filter((x) => x.use !== "knocked");
  assert.ok(validateDef(d, systems).some((m) => m.includes("knocked 와 함께")));
});

test("knockback: power 는 b 의 필드로 세기를 곱하고, 0 이면 밀지도 경직시키지도 않는다. travel 은 b 가 날아가는 쪽으로", () => {
  const d = def({ speed: 2, ticks: 3, power: "weight.k", push: "travel" });
  d.prefabs.blade = { components: { blade: {}, weight: { k: 25 } }, collider: { w: 20, h: 20 }, vel: { x: 0, y: -10 } };
  d.systems = [...d.systems.slice(0, 2), { use: "move", with: { tag: ["foe", "blade"] } }, ...d.systems.slice(3)];
  const s = run(d, 1);
  assert.ok(Math.abs(foe(s).vel.x) < 1e-9 && Math.abs(foe(s).vel.y + 2 * 25) < 1e-9, `날아가는 쪽(위)으로 speed 2 × power 25: ${JSON.stringify(foe(s).vel)}`);
  d.prefabs.blade.components = { blade: {}, weight: { k: 0 } };
  const still = run(d, 2);
  assert.equal(foe(still).vel.x, 30, "세기 0 이면 그대로 걷는다");
  assert.equal(foe(still).components.knock, undefined);
});

test("knockback: speed 0 이면 밀지 않고 lift 만 (knocked 없이도 된다)", () => {
  const d = def({ speed: 0, ticks: 0, lift: 150 });
  d.systems = d.systems.filter((x) => x.use !== "knocked");
  const s = run(d, 1);
  assert.deepEqual(foe(s).vel, { x: 30, y: -150 });
  assert.equal(foe(s).components.knock, undefined);
});
