// rigid 모듈 테스트: 쌓기, 스냅샷에서 이어 가도 같은 결과, 게임이 고친 값, 삭제, 충돌 이벤트, kinematic
import assert from "node:assert/strict";
import { test } from "node:test";
import { has, withSystemComponents } from "../../engine/sim/components.ts";
import { entities } from "../../engine/sim/ecs.ts";
import { system } from "../../engine/sim/params.ts";
import { builtinSystems } from "../../engine/sim/systems.ts";
import type { GameDef, State } from "../../engine/sim/types.ts";
import { validateDef } from "../../engine/sim/validate.ts";
import { createState, hashState, step } from "../../engine/sim/world.ts";
import { systems as mod } from "./index.ts";

const systems = { ...builtinSystems, ...mod };
const game = (initial: GameDef["initial"], extra: Partial<GameDef> = {}): GameDef =>
  withSystemComponents(
    {
      id: "g",
      title: "g",
      description: "g",
      tickRate: 60,
      world: { width: 400, height: 300, background: "#000" },
      actions: {},
      vars: {},
      components: { crate: {}, lift: {} },
      prefabs: {
        space: { components: { space: { gy: 900 } }, collider: { w: 0, h: 0 } },
        floor: { components: { body: { kind: "fixed" } }, collider: { w: 400, h: 20 } },
        crate: { components: { crate: {}, body: {}, look: {} }, collider: { w: 20, h: 20 } },
        ball: { components: { body: { bounce: 0.8 } }, collider: { shape: "circle", w: 20, h: 20 } },
        lift: { components: { lift: {}, body: { kind: "kinematic" } }, collider: { w: 60, h: 10 } },
      },
      initial: [{ prefab: "space", pos: { x: 0, y: 0 } }, { prefab: "floor", pos: { x: 200, y: 290 } }, ...initial],
      systems: [{ use: "rigid", with: { hitEvent: "hit" } }],
      ...extra,
    },
    systems,
  ).def;
const run = (def: GameDef, n: number, s: State = createState(def, 1)) => {
  for (let i = 0; i < n; i++) s = step(def, systems, s, []);
  return s;
};
const crates = (s: State) => entities(s).filter((e) => has(e, "crate"));
const tower = (n: number) => Array.from({ length: n }, (_, i) => ({ prefab: "crate", pos: { x: 200, y: 270 - i * 20 } }));

test("쌓기: 상자 탑이 무너지지 않고 제자리에 선다", () => {
  const def = game(tower(8));
  assert.deepEqual(validateDef(def, systems), []);
  const s = run(def, 300);
  crates(s).forEach((e, i) => {
    assert.ok(Math.abs(e.pos.x - 200) < 0.5 && Math.abs(e.pos.y - (270 - i * 20)) < 3, `상자 ${i}: ${e.pos.x}, ${e.pos.y}`);
    assert.ok(Math.abs(Number(e.components.body.angle)) < 0.5);
  });
});

test("결정론: State 를 JSON 으로 옮겼다 되살려 이어 가도 (되감기·저장) 끝까지 같은 해시", () => {
  const def = game([...tower(5), { prefab: "ball", pos: { x: 150, y: 40 }, vel: { x: 120, y: 0 } }]);
  const whole = run(def, 240);
  let s = run(def, 100);
  const other = run(def, 30); // 다른 판이 사이에 끼어도 (캐시를 덮어쓴다) 스냅샷에서 되살린다
  assert.notEqual(hashState(other), hashState(s));
  s = run(def, 140, JSON.parse(JSON.stringify(s)) as State);
  assert.equal(hashState(s), hashState(whole));
  assert.equal(hashState(run(def, 240)), hashState(whole), "다시 처음부터 돌려도 같다");
});

test("공은 튕기고, 닿기 시작하면 hitEvent (a < b)", () => {
  const def = game([{ prefab: "ball", pos: { x: 200, y: 100 } }]);
  let s = createState(def, 1);
  let hits = 0, rose = false;
  for (let i = 0; i < 120; i++) {
    s = step(def, systems, s, []);
    for (const e of s.events) if (e.type === "hit") (hits++, assert.ok(e.a < e.b && e.a > 0));
    if (hits > 0 && entities(s).find((e) => e.prefab === "ball")!.vel.y < -100) rose = true;
  }
  assert.ok(hits >= 2 && rose, `hits ${hits}`);
});

test("게임이 고친 값(순간 이동)에서 이어 간다", () => {
  const def = game(tower(2));
  let s = run(def, 60);
  const [low, top] = crates(s);
  // 아래 상자를 옆으로 빼면 위 상자가 떨어진다
  const raw = JSON.parse(JSON.stringify(s)) as State;
  for (const t of raw.ecs.tables) {
    const i = t.ids.indexOf(low.id);
    if (i >= 0) (t.cols.x as number[])[i] = 60; // 순간 이동: 탑에서 빼낸다
  }
  s = run(def, 90, raw);
  const [moved, fell] = crates(s);
  assert.ok(Math.abs(moved.pos.x - 60) < 1 && Math.abs(moved.pos.y - 270) < 1.5, `옮긴 상자 ${moved.pos.x}, ${moved.pos.y}`);
  assert.ok(Math.abs(fell.pos.y - 270) < 1.5 && fell.id === top.id, `위 상자가 바닥으로 ${fell.pos.y}`);
});

test("엔티티를 지우면 몸도 사라진다: 아래 상자를 지우면 위 상자가 바닥까지 떨어진다", () => {
  const zap = system({}, "60틱에 가장 아래 상자를 지운다", (ctx) => {
    const low = ctx.rows("crate")[0];
    if (ctx.game.tick === 60 && low) ctx.destroy(low.t.ids[low.row]);
  });
  const all = { ...systems, zap };
  const def = withSystemComponents({ ...game(tower(2)), systems: [{ use: "zap" }, { use: "rigid" }] }, all).def;
  let s = createState(def, 1);
  for (let i = 0; i < 150; i++) s = step(def, all, s, []);
  const left = crates(s);
  assert.equal(left.length, 1);
  assert.ok(Math.abs(left[0].pos.y - 270) < 1.5, `남은 상자 ${left[0].pos.y}`);
});

test("fixed 몸의 look 도 body.angle 을 따른다", () => {
  const def = game([{ prefab: "ramp", pos: { x: 100, y: 200 } }]);
  def.prefabs.ramp = { components: { body: { kind: "fixed", angle: -18 }, look: {} }, collider: { w: 80, h: 10 } };
  const s = run(def, 2);
  assert.equal(entities(s).find((e) => e.prefab === "ramp")!.components.look.angle, -18);
});

const swing = () => {
  // 천장(fixed)에 핀으로 매단 막대: 가운데가 (130, 100), 왼쪽 끝 (100, 100) 이 축
  const def = game([{ prefab: "beam", pos: { x: 100, y: 100 } }, { prefab: "rod", pos: { x: 130, y: 100 } }, { prefab: "pin", pos: { x: 100, y: 100 } }]);
  def.prefabs.beam = { components: { body: { kind: "fixed" } }, collider: { w: 20, h: 20 } };
  def.prefabs.rod = { components: { crate: {}, body: {}, look: {} }, collider: { w: 80, h: 10 } };
  def.prefabs.pin = { components: { pin: {} }, collider: { w: 0, h: 0 } };
  return withSystemComponents(def, systems).def;
};
const far = (x: number, y: number) => Math.sqrt((x - 100) * (x - 100) + (y - 100) * (y - 100));

test("pin: 매단 막대가 축을 중심으로 흔들리고 (길이가 그대로), JSON 으로 옮겨도 같은 해시", () => {
  const def = swing();
  assert.deepEqual(validateDef(def, systems), []);
  let s = createState(def, 1), low = 0;
  for (let i = 0; i < 200; i++) {
    s = step(def, systems, i === 90 ? (JSON.parse(JSON.stringify(s)) as State) : s, []);
    const rod = crates(s)[0];
    assert.ok(Math.abs(far(rod.pos.x, rod.pos.y) - 30) < 1, `틱 ${i}: 축에서 ${far(rod.pos.x, rod.pos.y)}`);
    low = Math.max(low, rod.pos.y);
  }
  assert.ok(low > 125, `아래로 흔들린다 (${low})`);
  assert.equal(hashState(s), hashState(run(def, 200)));
  const pin = entities(s).find((e) => e.prefab === "pin")!;
  assert.ok(Math.abs(pin.pos.x - 100) < 0.01 && Math.abs(pin.pos.y - 100) < 0.01, "핀은 이은 점에 있다");
});

test("pin: 핀을 지우면 이음이 끊겨 떨어지고, 이은 몸을 지우면 핀도 사라진다", () => {
  const cut = (prefab: string) =>
    system({}, "60틱에 그 프리팹 엔티티를 지운다", (ctx) => {
      if (ctx.game.tick !== 60) return;
      for (const t of ctx.tables(prefab === "pin" ? "pin" : "crate")) for (const id of t.ids) ctx.destroy(id);
    });
  for (const prefab of ["pin", "rod"]) {
    const all = { ...systems, cut: cut(prefab) };
    const def = withSystemComponents({ ...swing(), systems: [{ use: "cut" }, { use: "rigid" }] }, all).def;
    let s = createState(def, 1);
    for (let i = 0; i < 160; i++) s = step(def, all, s, []);
    assert.equal(entities(s).filter((e) => e.prefab === "pin").length, 0, prefab);
    if (prefab === "pin") assert.ok(crates(s)[0].pos.y > 250, `막대가 바닥으로 ${crates(s)[0].pos.y}`);
    else assert.equal(crates(s).length, 0);
  }
});

test("kinematic: 다른 시스템이 옮기는 발판이 위에 놓인 상자를 싣고 간다", () => {
  const def = game([{ prefab: "lift", pos: { x: 100, y: 200 }, vel: { x: 0, y: -30 } }, { prefab: "crate", pos: { x: 100, y: 185 } }], {
    systems: [{ use: "move", with: { tag: "lift" } }, { use: "rigid" }],
  });
  const s = run(def, 120);
  const lift = entities(s).find((e) => has(e, "lift"))!, crate = crates(s)[0];
  assert.ok(Math.abs(lift.pos.y - 140) < 0.01);
  assert.ok(Math.abs(crate.pos.y - (lift.pos.y - 15)) < 2, `상자 ${crate.pos.y}, 발판 ${lift.pos.y}`);
});

test("검증: 모르는 kind 는 오류", () => {
  const def = game([]);
  def.prefabs.crate.components!.body.kind = "static";
  assert.match(validateDef(def, systems).join("\n"), /body\.kind: dynamic·fixed·kinematic 중 하나 \("static"\)/);
});
