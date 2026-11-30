// rigid3d 모듈 테스트: 쌓기, 스냅샷에서 이어 가도 같은 결과, 구르기(tilt), 지형, 삭제, 충돌 이벤트, kinematic, 차
import assert from "node:assert/strict";
import { test } from "node:test";
import { has, withSystemComponents } from "../../engine/sim/components.ts";
import { entities } from "../../engine/sim/ecs.ts";
import { system } from "../../engine/sim/params.ts";
import { builtinSystems } from "../../engine/sim/systems.ts";
import type { Entity, GameDef, State } from "../../engine/sim/types.ts";
import { validateDef } from "../../engine/sim/validate.ts";
import { createState, hashState, step } from "../../engine/sim/world.ts";
import { systems as mod } from "./index.ts";

const systems = { ...builtinSystems, ...mod };
type Spot = { prefab: string; pos: { x: number; y: number }; vel?: { x: number; y: number }; components?: Record<string, Record<string, number | string | boolean>> };
/** 처음 배치는 컴포넌트 값을 덮어쓸 수 없어서, components 를 준 자리는 그 값을 넣은 프리팹(이름 뒤에 번호)을 따로 만든다 */
const game = (spots: Spot[], extra: Partial<GameDef> = {}): GameDef => {
  const prefabs: GameDef["prefabs"] = {};
  const initial = spots.map(({ components, ...spot }, i) => {
    if (!components) return spot;
    const base = BASE[spot.prefab];
    prefabs[`${spot.prefab}_${i}`] = { ...base, components: { ...base.components, ...Object.fromEntries(Object.entries(components).map(([k, v]) => [k, { ...base.components?.[k], ...v }])) } };
    return { ...spot, prefab: `${spot.prefab}_${i}` };
  });
  return withSystemComponents(
    {
      id: "g",
      title: "g",
      description: "g",
      tickRate: 60,
      world: { width: 2000, height: 2000, background: "#000" },
      actions: {},
      vars: {},
      components: { crate: {}, walker: {}, driver: { gas: 0, steer: 0, brake: 0 } },
      prefabs: { ...BASE, ...prefabs },
      initial: [{ prefab: "space", pos: { x: 0, y: 0 } }, ...initial],
      systems: [{ use: "rigid3d", with: { hitEvent: "hit" } }],
      ...extra,
    },
    systems,
  ).def;
};
const BASE: GameDef["prefabs"] = {
        space: { components: { space3d: {} }, collider: { w: 0, h: 0 } },
        crate: { components: { crate: {}, body3d: {}, height: { tall: 20 } }, collider: { w: 20, h: 20 } },
        ball: { components: { body3d: { bounce: 0.8, ball: true }, height: { tall: 20 } }, collider: { shape: "circle", w: 20, h: 20 } },
        barrel: { components: { body3d: {}, height: { tall: 30 } }, collider: { shape: "circle", w: 20, h: 20 } },
        ramp: { components: { body3d: { kind: "fixed" }, height: { tall: 10 }, tilt: { x: 0, y: 0.13052619222005157, z: 0, w: 0.9914448613738104 } }, collider: { w: 200, h: 100 } },
        walker: { components: { walker: {}, body3d: { kind: "kinematic" }, height: { tall: 40 } }, collider: { w: 20, h: 20 } },
        car: { components: { driver: {}, body3d: {}, car: {}, height: { tall: 24 } }, collider: { w: 70, h: 36 } },
};
/** 원점에서 먼 곳의 물리가 원점 근처와 어긋나도 되는 한도 (px, 4초 달린 뒤) */
const FAR_DRIFT = 1;
const run = (def: GameDef, n: number, s: State = createState(def, 1)) => {
  for (let i = 0; i < n; i++) s = step(def, systems, s, []);
  return s;
};
const z = (e: Entity) => Number(e.components.height.z);
const crates = (s: State) => entities(s).filter((e) => has(e, "crate"));
const tower = (n: number) => Array.from({ length: n }, (_, i) => ({ prefab: "crate", pos: { x: 500, y: 500 }, components: { height: { z: i * 20 } } }));
const one = (s: State, prefab: string) => entities(s).find((e) => e.prefab.startsWith(prefab))!;

test("쌓기: 상자 탑이 무너지지 않고 제자리에 선다 (바닥은 z 0)", () => {
  const def = game(tower(6));
  assert.deepEqual(validateDef(def, systems), []);
  const s = run(def, 300);
  crates(s).forEach((e, i) => {
    assert.ok(Math.abs(e.pos.x - 500) < 0.5 && Math.abs(e.pos.y - 500) < 0.5 && Math.abs(z(e) - i * 20) < 2, `상자 ${i}: ${e.pos.x}, ${e.pos.y}, ${z(e)}`);
    assert.ok(Math.abs(Number(e.components.tilt.w)) > 0.999, "돌지 않았다");
  });
});

test("결정론: State 를 JSON 으로 옮겼다 되살려 이어 가도 (되감기·저장) 끝까지 같은 해시", () => {
  const def = game([...tower(4), { prefab: "ball", pos: { x: 380, y: 505 }, vel: { x: 1500, y: 0 }, components: { height: { z: 40 }, body3d: { density: 4 } } }, { prefab: "car", pos: { x: 300, y: 800 } }]);
  const whole = run(def, 240);
  let s = run(def, 100);
  const other = run(def, 30); // 다른 판이 사이에 끼어도 (캐시를 덮어쓴다) 스냅샷에서 되살린다
  assert.notEqual(hashState(other), hashState(s));
  s = run(def, 140, JSON.parse(JSON.stringify(s)) as State);
  assert.equal(hashState(s), hashState(whole));
  assert.equal(hashState(run(def, 240)), hashState(whole), "다시 처음부터 돌려도 같다");
  assert.ok(crates(whole).some((e) => Math.abs(e.pos.x - 500) > 5), `공이 탑을 무너뜨렸다 ${crates(whole).map((e) => e.pos.x)}`);
});

test("공은 튕기고, 닿기 시작하면 hitEvent (a < b)", () => {
  const def = game([{ prefab: "crate", pos: { x: 500, y: 500 } }, { prefab: "ball", pos: { x: 500, y: 500 }, components: { height: { z: 200 } } }]);
  let s = createState(def, 1);
  let hits = 0, rose = false;
  for (let i = 0; i < 120; i++) {
    s = step(def, systems, s, []);
    for (const e of s.events) if (e.type === "hit") (hits++, assert.ok(e.a < e.b && e.a > 0));
    if (hits > 0 && Number(one(s, "ball").components.height.vz) > 100) rose = true;
  }
  assert.ok(hits >= 1 && rose, `hits ${hits}`);
});

test("기울인 fixed 경사로에서 상자가 미끄러져 내려가며 함께 기운다 (tilt)", () => {
  // 경사로는 y 축 둘레로 15도: +x 쪽이 낮다
  const def = game([{ prefab: "ramp", pos: { x: 500, y: 500 }, components: { height: { z: 40 } } }, { prefab: "crate", pos: { x: 450, y: 500 }, components: { height: { z: 75 }, body3d: { friction: 0 } } }]);
  const s = run(def, 50);
  const crate = crates(s)[0];
  assert.ok(crate.pos.x > 470, `미끄러졌다 ${crate.pos.x}`);
  assert.ok(Math.abs(Number(crate.components.tilt.y) - 0.1305) < 0.02, `경사만큼 기울었다 ${crate.components.tilt.y}`);
});

test("원기둥은 눕히면 구른다", () => {
  // x 축 둘레로 90도 눕힌 통을 +x 로 밀면 굴러서 멀리 간다
  const def = game([{ prefab: "barrel", pos: { x: 300, y: 500 }, vel: { x: 300, y: 0 }, components: { height: { z: 0 }, tilt: { x: Math.SQRT1_2, y: 0, z: 0, w: Math.SQRT1_2 } } }]);
  const s = run(def, 120);
  const b = one(s, "barrel");
  assert.ok(b.pos.x > 600, `굴러갔다 ${b.pos.x}`);
  assert.ok(Math.abs(z(b) + 5) < 2, `옆으로 누워 있다: 가운데 높이 10 = 발 ${z(b)} + 15`);
});

test("지형: 몸이 높이맵 면에 놓이고, 땅이 없는 칸으로는 떨어진다", () => {
  const terrain = { cell: 100, color: "#888", heights: [[50, 50, 50, null], [50, 50, 50, null], [50, 50, 50, null]] };
  const def = game([{ prefab: "crate", pos: { x: 100, y: 100 }, components: { height: { z: 80 } } }, { prefab: "ball", pos: { x: 250, y: 100 }, components: { height: { z: 80 } } }], { world: { width: 300, height: 200, background: "#000" }, terrain });
  const s = run(def, 120);
  assert.ok(Math.abs(z(crates(s)[0]) - 50) < 1.5, `상자 ${z(crates(s)[0])}`);
  assert.ok(z(one(s, "ball")) < -100, `공 ${z(one(s, "ball"))}`);
});

test("게임이 고친 값(순간 이동·밀기)에서 이어 간다", () => {
  const def = game(tower(2));
  let s = run(def, 60);
  const [low, top] = crates(s);
  const raw = JSON.parse(JSON.stringify(s)) as State;
  for (const t of raw.ecs.tables) {
    const i = t.ids.indexOf(low.id);
    if (i >= 0) (t.cols.x as number[])[i] = 900; // 순간 이동: 탑에서 빼낸다
  }
  s = run(def, 90, raw);
  const [moved, fell] = crates(s);
  assert.ok(Math.abs(moved.pos.x - 900) < 1 && Math.abs(z(moved)) < 1.5, `옮긴 상자 ${moved.pos.x}, ${z(moved)}`);
  assert.ok(Math.abs(z(fell)) < 1.5 && fell.id === top.id, `위 상자가 바닥으로 ${z(fell)}`);
});

test("엔티티를 지우면 몸도 사라진다", () => {
  const zap = system({}, "60틱에 가장 아래 상자를 지운다", (ctx) => {
    const low = ctx.rows("crate")[0];
    if (ctx.game.tick === 60 && low) ctx.destroy(low.t.ids[low.row]);
  });
  const all = { ...systems, zap };
  const def = withSystemComponents({ ...game(tower(2)), systems: [{ use: "zap" }, { use: "rigid3d" }] }, all).def;
  let s = createState(def, 1);
  for (let i = 0; i < 150; i++) s = step(def, all, s, []);
  const left = crates(s);
  assert.equal(left.length, 1);
  assert.ok(Math.abs(z(left[0])) < 1.5, `남은 상자 ${z(left[0])}`);
});

test("kinematic: 다른 시스템이 옮기는 몸이 상자를 밀고 간다", () => {
  const def = game([{ prefab: "walker", pos: { x: 400, y: 500 }, vel: { x: 60, y: 0 } }, { prefab: "crate", pos: { x: 440, y: 500 } }], {
    systems: [{ use: "move", with: { tag: "walker" } }, { use: "rigid3d" }],
  });
  const s = run(def, 120);
  const walker = one(s, "walker"), crate = crates(s)[0];
  assert.ok(Math.abs(walker.pos.x - 520) < 0.01);
  assert.ok(crate.pos.x > walker.pos.x + 19, `상자 ${crate.pos.x}`);
});

// 조종: driver 의 값을 car 에 옮긴다 (게임이 하는 일)
const wheel = system({}, "driver 값을 car 에", (ctx) => {
  for (const { t, row } of ctx.rows("driver")) for (const k of ["gas", "steer", "brake"]) ctx.setField(t.ids[row], `car.${k}`, Number(ctx.get(t.ids[row])?.components.driver[k]));
});
const driving = (driver: Record<string, number>, n: number) => {
  const all = { ...systems, wheel };
  const def = withSystemComponents({ ...game([{ prefab: "car", pos: { x: 500, y: 500 }, components: { driver } }]), systems: [{ use: "wheel" }, { use: "rigid3d" }] }, all).def;
  assert.deepEqual(validateDef(def, all), []);
  let s = createState(def, 1);
  for (let i = 0; i < n; i++) s = step(def, all, s, []);
  return one(s, "car");
};

test("차: 가만히 두면 바퀴 넷으로 서 있고, gas 를 주면 앞(+x)으로 달린다", () => {
  const still = driving({}, 120);
  assert.ok(Math.abs(still.pos.x - 500) < 1 && Math.abs(z(still)) < 6, `서 있다 ${still.pos.x}, ${z(still)}`);
  assert.equal(still.components.car.wheels, 4);
  const go = driving({ gas: 1 }, 120);
  assert.ok(go.pos.x > 900 && Math.abs(go.pos.y - 500) < 2, `달렸다 ${go.pos.x}, ${go.pos.y}`);
  assert.ok(Number(go.components.car.speed) > 400 && Number(go.components.car.speed) < 700 && Math.abs(Number(go.components.car.speed) - go.vel.x) < 20, `speed ${go.components.car.speed}, vel ${go.vel.x}`);
  const back = driving({ gas: -1 }, 120);
  assert.ok(back.pos.x < 100 && Number(back.components.car.speed) < -400, `후진 ${back.pos.x}`);
});

test("차: steer + 는 위에서 보아 시계 방향(+y 쪽)으로 돌고, brake 는 세운다", () => {
  const right = driving({ gas: 0.5, steer: 1 }, 40);
  assert.ok(right.pos.y > 505 && right.vel.y > 20 && right.vel.x > 20, `+y 로 돈다 ${right.pos.y}, ${right.vel.y}`);
  const left = driving({ gas: 0.5, steer: -1 }, 40);
  assert.ok(Math.abs(left.pos.y + right.pos.y - 1000) < 1, `좌우 대칭 ${left.pos.y}, ${right.pos.y}`);
  const all = { ...systems, wheel };
  const def = withSystemComponents({ ...game([{ prefab: "car", pos: { x: 500, y: 500 }, vel: { x: 500, y: 0 }, components: { driver: { brake: 1 } } }]), systems: [{ use: "wheel" }, { use: "rigid3d" }] }, all).def;
  let s = createState(def, 1);
  for (let i = 0; i < 90; i++) s = step(def, all, s, []);
  const car = one(s, "car");
  assert.ok(Math.abs(car.vel.x) < 5 && car.pos.x < 700, `섰다 ${car.vel.x}, ${car.pos.x}`);
});

test("차: 오래 서 있다가 (잠들었다가) gas 를 줘도 달린다", () => {
  const pedal = system({}, "300틱부터 밟는다", (ctx) => {
    for (const { t, row } of ctx.rows("driver")) ctx.setField(t.ids[row], "car.gas", ctx.game.tick >= 300 ? 1 : 0);
  });
  const all = { ...systems, pedal };
  const def = withSystemComponents({ ...game([{ prefab: "car", pos: { x: 500, y: 500 } }]), systems: [{ use: "pedal" }, { use: "rigid3d" }] }, all).def;
  let s = createState(def, 1);
  for (let i = 0; i < 300; i++) s = step(def, all, s, []);
  assert.equal(one(s, "car").components.car.speed, 0, "서 있는 동안 속력은 0");
  assert.equal(Number(one(s, "car").components.height.vz), 0);
  for (let i = 0; i < 60; i++) s = step(def, all, s, []);
  assert.ok(one(s, "car").pos.x > 600, `달렸다 ${one(s, "car").pos.x}`);
});

test("차: 달리며 도는 동안 매 틱 State 를 JSON 으로 옮겼다 되살려도 (바퀴 장치를 틱마다 새로 만든다) 이어 달린 것과 같은 해시", () => {
  const all = { ...systems, wheel };
  const def = withSystemComponents({ ...game([{ prefab: "car", pos: { x: 300, y: 800 }, components: { driver: { gas: 1, steer: 0.4 } } }, ...tower(3)]), systems: [{ use: "wheel" }, { use: "rigid3d" }] }, all).def;
  let whole = createState(def, 1), cut = createState(def, 1);
  for (let i = 0; i < 90; i++) {
    whole = step(def, all, whole, []);
    cut = step(def, all, JSON.parse(JSON.stringify(cut)) as State, []);
    step(def, all, createState(def, 2), []); // 다른 판이 끼어 캐시를 덮어쓴다: 다음 틱은 스냅샷에서 되살린다
    assert.equal(hashState(cut), hashState(whole), `틱 ${i}`);
  }
  const car = one(whole, "car");
  assert.ok(Number(car.components.car.speed) > 300 && Math.abs(car.pos.y - 800) > 50, `돌며 달렸다 ${car.pos.x}, ${car.pos.y}`);
});

test("원점에서 멀어도 (4km 도시의 끝, 88,000 px) 차와 상자가 원점 근처와 거의 같은 길을 간다: 원점 이동 없이 큰 월드를 쓴다", () => {
  const all = { ...systems, wheel };
  // steer 0.4 는 상자 탑을 비껴 달리고, -0.4 는 탑을 들이받는다 (닿으면 32비트 반올림 차이가 더 빨리 커진다)
  const at = (off: number, steer: number) => {
    const spots: Spot[] = [{ prefab: "car", pos: { x: 300 + off, y: 800 + off }, components: { driver: { gas: 1, steer } } }, ...tower(3).map((c) => ({ ...c, pos: { x: c.pos.x + off, y: c.pos.y + off } }))];
    const def = withSystemComponents({ ...game(spots, { world: { width: 2000 + off, height: 2000 + off, background: "#000" } }), systems: [{ use: "wheel" }, { use: "rigid3d" }] }, all).def;
    let s = createState(def, 1);
    for (let i = 0; i < 240; i++) s = step(def, all, s, []);
    return entities(s).filter((e) => has(e, "body3d")).map((e) => [e.pos.x - off, e.pos.y - off, z(e)]);
  };
  for (const steer of [0.4, -0.4]) {
    const near = at(0, steer);
    if (steer < 0) assert.ok(near.slice(1).some((p) => Math.abs(p[0] - 500) + Math.abs(p[1] - 500) > 5), "탑을 들이받아 상자가 밀렸다");
    for (const off of [22000, 88000]) {
      const drift = Math.max(...at(off, steer).flatMap((p, i) => p.map((v, k) => Math.abs(v - near[i][k]))));
      assert.ok(drift < FAR_DRIFT, `원점에서 ${off} 떨어진 곳의 어긋남 ${drift} px (steer ${steer})`);
    }
  }
});

test("upright: 뒤집힌 차는 ticks 틱 뒤에 보던 쪽 그대로 바로 서고 event 를 낸다. 바로 선 차는 건드리지 않는다", () => {
  // 차를 x 축 둘레로 180도 뒤집어 떨어뜨린다 (지붕이 땅에). 보던 쪽은 +x 그대로
  const make = (tilt: Record<string, number>) =>
    withSystemComponents({ ...game([{ prefab: "car", pos: { x: 500, y: 500 }, components: { stuck: {}, height: { z: 30 }, tilt } }]), systems: [{ use: "rigid3d" }, { use: "upright", with: { tag: "driver", ticks: 30, lift: 20, event: "righted" } }] }, systems).def;
  const flipped = make({ x: 1, y: 0, z: 0, w: 0 });
  assert.deepEqual(validateDef(flipped, systems), []);
  let s = createState(flipped, 1), at = -1;
  for (let i = 0; i < 200 && at < 0; i++) {
    s = step(flipped, systems, s, []);
    if (s.events.some((e) => e.type === "righted" && e.a === one(s, "car").id)) at = i;
  }
  assert.ok(at >= 29, `ticks 틱이 지나야 세운다 (${at})`);
  s = run(flipped, 120, s);
  const car = one(s, "car"), tx = Number(car.components.tilt.x), ty = Number(car.components.tilt.y), up = 1 - 2 * (tx * tx + ty * ty);
  assert.ok(up > 0.95 && car.components.car.wheels === 4, `바로 섰다 (up ${up}, 바퀴 ${car.components.car.wheels})`);
  assert.equal(s.events.filter((e) => e.type === "righted").length, 0, "선 뒤에는 다시 세우지 않는다");
  // 처음부터 바로 선 차: 이벤트 없음
  const fine = make({ x: 0, y: 0, z: 0, w: 1 });
  let t = createState(fine, 1), righted = 0;
  for (let i = 0; i < 200; i++) righted += (t = step(fine, systems, t, [])).events.filter((e) => e.type === "righted").length;
  assert.equal(righted, 0);
});

test("검증: 모르는 kind, height 없는 body3d, dynamic 이 아닌 car, 네모가 아닌 car 는 오류", () => {
  const def = game([]);
  def.prefabs.crate = { ...BASE.crate, components: { ...BASE.crate.components, body3d: { kind: "static" } } };
  assert.match(validateDef(def, systems).join("\n"), /body3d\.kind: dynamic·fixed·kinematic 중 하나 \("static"\)/);
  const flat = game([]);
  flat.prefabs.crate = { ...BASE.crate, components: { crate: {}, body3d: {} } };
  assert.match(validateDef(flat, systems).join("\n"), /body3d 는 height 와 함께/);
  const parked = game([]);
  parked.prefabs.car = { ...BASE.car, components: { ...BASE.car.components, body3d: { kind: "fixed" } } };
  assert.match(validateDef(parked, systems).join("\n"), /car: dynamic body3d 와 함께/);
  const round = game([]);
  round.prefabs.car = { ...BASE.car, collider: { shape: "circle", w: 40, h: 40 } };
  assert.match(validateDef(round, systems).join("\n"), /car 의 몸은 네모/);
});
