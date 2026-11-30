// 줄(tether)·활공(glide) 테스트: 팽팽한 줄은 고정점 둘레로 흔들리고 늘어진 줄은 당기지 않는다, 줄을 줄이면 끌어올린다, 활공은 떨어지는 속력을 sink 로 줄여 앞으로 바꾼다.
import assert from "node:assert/strict";
import { test } from "node:test";
import { entities } from "./ecs.ts";
import { builtinSystems } from "./systems.ts";
import { validateDef } from "./validate.ts";
import { createState, step } from "./world.ts";
import type { GameDef, PrefabDef, State } from "./types.ts";

const def = (hero: PrefabDef, systems: GameDef["systems"]): GameDef => ({
  id: "t",
  title: "t",
  description: "t",
  tickRate: 60,
  world: { width: 4000, height: 4000, background: "#123" },
  actions: {},
  vars: {},
  components: { hero: {} },
  prefabs: { hero },
  initial: [{ prefab: "hero", pos: { x: 1000, y: 1000 } }],
  systems,
  camera: { follow: "hero", orbit: { distance: 300 } },
});
const fall = (g = 1500): GameDef["systems"] => [{ use: "gravity", with: { tag: "hero", g, axis: "z" } }];
const hero = (s: State) => {
  const e = entities(s).find((x) => "hero" in x.components)!;
  const h = e.components.height as { z: number; vz: number; tall: number };
  return { x: e.pos.x, y: e.pos.y, z: h.z, top: h.z + h.tall, vx: e.vel.x, vy: e.vel.y, vz: h.vz, ground: !!e.onGround };
};
const run = (d: GameDef, ticks: number, seen?: (s: State) => void) => {
  let s = createState(d, 1);
  for (let i = 0; i < ticks; i++) (s = step(d, builtinSystems, s, [])), seen?.(s);
  return s;
};
/** 고정점 (1000, 1000, 1000) 에서 옆으로 300, 같은 높이에 몸 위끝: 줄 길이 300 */
const swinger = (on = true, length = 300): PrefabDef => ({
  components: { hero: {}, height: { z: 960, tall: 40 }, tether: { on, x: 1000, y: 1000, z: 1000, length } },
  collider: { w: 20, h: 20 },
});
const swing = (on = true, length = 300) => def({ ...swinger(on, length), components: { ...swinger(on, length).components } }, [...fall(), { use: "tether", with: { tag: "hero" } }, { use: "move3d", with: { tag: "hero" } }]);
const at = (d: GameDef) => ({ ...d, initial: [{ prefab: "hero", pos: { x: 1300, y: 1000 } }] });

test("tether: 팽팽한 줄은 고정점 둘레로 흔들린다 (줄 길이를 넘지 않고, 아래를 지나 반대쪽으로 올라간다)", () => {
  const d = at(swing());
  let lowest = Infinity, farLeft = Infinity;
  run(d, 120, (s) => {
    const h = hero(s), dx = h.x - 1000, dz = h.top - 1000, r = Math.sqrt(dx * dx + dz * dz);
    assert.ok(r <= 300 + 1e-6, `줄 길이 ${r}`);
    lowest = Math.min(lowest, h.top);
    farLeft = Math.min(farLeft, h.x);
  });
  assert.ok(lowest < 1000 - 290, `고정점 아래로 내려간다 (가장 낮은 위끝 ${lowest})`);
  assert.ok(farLeft < 1000 - 200, `반대쪽으로 올라간다 (가장 왼쪽 ${farLeft})`);
});

test("tether: 늘어진 줄은 당기지 않고, on 이 false 면 그냥 떨어진다", () => {
  const slack = run(at(swing(true, 600)), 10);
  const free = run(at(swing(false)), 10);
  assert.deepEqual(hero(slack), hero(free), "줄이 길이보다 짧게 처져 있으면 자유 낙하와 같다");
  assert.equal(hero(free).x, 1300);
  assert.ok(hero(run(at(swing(false)), 60)).top < 1000 - 300, "줄이 없으면 아래로 떨어진다");
});

test("tether: 고정점 바로 아래에 매달리면 줄 길이에 머물고, 줄을 줄이면 끌어올린다", () => {
  const hang = (length: number, z: number): GameDef => ({ ...swing(true, length), prefabs: { hero: { ...swinger(true, length), components: { ...swinger(true, length).components, height: { z, tall: 40 } } } } });
  const h = hero(run(hang(300, 660), 60));
  assert.ok(Math.abs(h.top - 700) < 2 && Math.abs(h.x - 1000) < 1e-6, `줄 끝에 매달려 있다 ${JSON.stringify(h)}`);
  // 같은 자리에서 줄이 200 이면 (게임이 length 를 줄였다) 위끝이 고정점 200 아래까지 올라온다
  const up = hero(run(hang(200, 660), 60));
  assert.ok(Math.abs(up.top - 800) < 2, `끌어올렸다 ${JSON.stringify(up)}`);
});

test("tether: 검증기는 height 없는 엔티티에 쓰면 거부한다", () => {
  const d = swing();
  const bad = { ...d, prefabs: { hero: { components: { hero: {} }, collider: { w: 20, h: 20 } } } };
  assert.ok(validateDef(bad, builtinSystems).some((m) => m.includes("height 컴포넌트가 없다")));
});

const glider = (on: boolean, vx = 0): GameDef =>
  def(
    { components: { hero: {}, height: { z: 3000, tall: 40 }, glide: { on, sink: 120, brake: 3000, lift: 0.8, cruise: 700, drag: 0.6 }, look: { angle: 90 } }, collider: { w: 20, h: 20 }, vel: { x: vx, y: 0 } },
    [...fall(), { use: "glide", with: { tag: "hero" } }, { use: "move3d", with: { tag: "hero" } }],
  );

test("glide: 떨어지는 속력을 sink 로 줄이고 줄인 만큼 앞으로 빨라진다 (멈춰 있으면 look.angle 쪽)", () => {
  const h = hero(run(glider(true), 60));
  assert.ok(Math.abs(h.vz + 120) < 1e-6, `떨어지는 속력이 sink: ${h.vz}`);
  assert.ok(Math.abs(h.vx) < 1e-6 && h.vy > 100, `look.angle 90 쪽(+y)으로 간다 ${JSON.stringify(h)}`);
  const off = hero(run(glider(false), 60));
  assert.ok(off.vz < -1400, `날개를 접으면 빨리 떨어진다 ${off.vz}`);
  assert.ok(h.z > off.z + 500, `활공하면 훨씬 덜 떨어진다 (${h.z} / ${off.z})`);
});

test("glide: 가로 속력이 cruise 보다 빠르면 cruise 쪽으로 줄고, 땅에 서면 아무 일도 안 한다", () => {
  const fast = hero(run(glider(true, 2000), 240));
  assert.ok(fast.vx < 900 && fast.vx > 600, `cruise 근처로 준다 ${fast.vx}`);
  const ground = def(
    { components: { hero: {}, height: { z: 0, tall: 40 }, glide: { on: true, sink: 120, brake: 3000, lift: 0.8, cruise: 700, drag: 0.6 } }, collider: { w: 20, h: 20 }, vel: { x: 2000, y: 0 } },
    [...fall(), { use: "move3d", with: { tag: "hero" } }, { use: "glide", with: { tag: "hero" } }],
  );
  assert.equal(hero(run(ground, 30)).vx, 2000, "땅 위에서는 줄이지 않는다");
});
