// stroll 모듈 테스트: 자리 사이를 걷고 쉬고, 상자를 돌아가고, 차 앞에서 멈추고, 자리 엔티티가 사라져도 간다
import assert from "node:assert/strict";
import { test } from "node:test";
import { has, withSystemComponents } from "../../engine/sim/components.ts";
import { entities } from "../../engine/sim/ecs.ts";
import { system } from "../../engine/sim/params.ts";
import { builtinSystems } from "../../engine/sim/systems.ts";
import type { Entity, GameDef, State } from "../../engine/sim/types.ts";
import { validateDef } from "../../engine/sim/validate.ts";
import { createState, step } from "../../engine/sim/world.ts";
import { systems as mod } from "./index.ts";

// 40 틱째에 자리(spot)를 모두 지운다 (스트리밍으로 자리 엔티티가 내려간 것처럼)
const vanish = system({}, "40 틱째에 spot 을 모두 지운다", (ctx) => {
  if (ctx.game.tick === 40) for (const { t, row } of ctx.rows("spot")) ctx.destroy(t.ids[row]);
});
const systems = { ...builtinSystems, ...mod, vanish };
const A = { x: 100, y: 300 }, B = { x: 500, y: 300 };
const game = (extra: GameDef["initial"] = [], more: Partial<GameDef> = {}, roam?: number): GameDef =>
  withSystemComponents(
    {
      id: "g",
      title: "g",
      description: "g",
      tickRate: 60,
      world: { width: 600, height: 600, background: "#000" },
      actions: {},
      vars: {},
      components: { spot: {}, car: {}, block: {} },
      prefabs: {
        spot: { components: { spot: {} }, collider: { w: 0, h: 0 } },
        walker: { components: { walker: {} }, collider: { w: 16, h: 16 } },
        car: { components: { car: {} }, collider: { w: 60, h: 30 } },
        crate: { components: { block: {}, height: { tall: 40 } }, collider: { w: 60, h: 200 } },
      },
      nav: { cell: 20, radius: 8, blocks: ["block"] },
      initial: [{ prefab: "spot", pos: A }, { prefab: "spot", pos: B }, { prefab: "walker", pos: A }, ...extra],
      systems: [
        { use: "stroll", with: { tag: "walker", spots: "spot", yieldTo: "car", speed: 120, rest: 30, reach: 20, yield: 100, ...(roam === undefined ? {} : { roam }) } },
        { use: "move", with: { tag: "walker" } },
      ],
      ...more,
    },
    systems,
  ).def;
const walker = (s: State) => entities(s).find((e) => has(e, "walker"))!;
const far = (e: Entity, p: { x: number; y: number }) => Math.abs(e.pos.x - p.x) + Math.abs(e.pos.y - p.y);
/** n 틱 돌리며 틱마다 행인을 보여 준다 */
const watch = (def: GameDef, n: number, see: (w: Entity, tick: number) => void = () => {}) => {
  assert.deepEqual(validateDef(def, systems), []);
  let s = createState(def, 1);
  for (let i = 0; i < n; i++) see(walker((s = step(def, systems, s, []))), i);
  return s;
};

test("다른 자리로 걸어가 닿으면 rest 틱 쉬고 돌아온다 (걷는 동안 walk, 서면 idle)", () => {
  let arrived = -1, left = -1;
  watch(game(), 600, (w, i) => {
    const moving = w.vel.x !== 0 || w.vel.y !== 0;
    assert.equal(w.components.walker.state, moving ? "walk" : "idle");
    if (arrived < 0 && far(w, B) < 3 && !moving) arrived = i;
    else if (arrived >= 0 && left < 0 && moving) left = i;
  });
  assert.ok(arrived > 150 && arrived < 260, `B 에 닿은 틱 ${arrived} (400px 를 초당 120px 로)`);
  assert.ok(left - arrived >= 30, `쉰 틱 ${left - arrived}`);
});

test("길을 막은 상자는 길 찾기로 돌아간다", () => {
  let side = 0, across = false;
  watch(game([{ prefab: "crate", pos: { x: 300, y: 300 } }]), 500, (w) => {
    assert.ok(Math.abs(w.pos.x - 300) >= 30 || Math.abs(w.pos.y - 300) >= 100, `상자 안 (${w.pos.x},${w.pos.y})`);
    side = Math.max(side, Math.abs(w.pos.y - 300));
    across ||= far(w, B) < 3;
  });
  assert.ok(side > 100, `옆으로 돌아간 거리 ${side}`);
  assert.ok(across, "건너편 자리에 닿았다");
});

test("길은 틱마다 다시 찾지 않는다: 향하는 점 (nx, ny) 을 기억해 걷고 fresh 틱 뒤나 그 점에 닿으면 다시 찾는다", () => {
  const seen: number[] = [];
  watch(game([{ prefab: "crate", pos: { x: 300, y: 300 } }]), 120, (w) => {
    const k = w.components.walker;
    if (k.going !== 1 || k.state !== "walk") return;
    seen.push(Number(k.fresh));
    assert.ok(far(w, { x: Number(k.nx), y: Number(k.ny) }) > 0 && Number(k.fresh) >= 0, "향하는 점이 있다");
  });
  const found = seen.filter((f, i) => i > 0 && f > seen[i - 1]).length;
  assert.ok(seen.length > 60 && found >= 2 && found < seen.length / 10, `걷는 ${seen.length} 틱에 길 찾기 ${found} 번`);
});

test("차가 yield 안에 있으면 멈춰 서고, 멀면 걷는다", () => {
  const near = watch(game([{ prefab: "car", pos: { x: 150, y: 300 } }]), 200);
  assert.ok(far(walker(near), A) < 1, "차 옆에서는 그대로 선다");
  assert.equal(walker(near).components.walker.state, "idle");
  assert.ok(far(walker(watch(game([{ prefab: "car", pos: { x: 100, y: 500 } }]), 200)), A) > 100, "차가 멀면 걷는다");
});

test("roam 밖의 자리는 고르지 않는다", () => {
  assert.ok(far(walker(watch(game([], {}, 300), 300)), A) < 1, "400px 떨어진 자리는 roam 300 밖");
  assert.ok(far(walker(watch(game([], {}, 450), 300)), A) > 100, "roam 450 이면 간다");
});

test("가던 자리 엔티티가 사라져도 그 자리까지 간다 (좌표로 기억한다)", () => {
  const def = game();
  const s = watch({ ...def, systems: [...def.systems, { use: "vanish" }] }, 300);
  assert.ok(far(walker(s), B) < 3, `B 에 닿았다 (${walker(s).pos.x},${walker(s).pos.y})`);
  assert.equal(walker(s).components.walker.going, 0, "자리가 없으니 더 고르지 않는다");
});
