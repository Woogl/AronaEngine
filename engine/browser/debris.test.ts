// 부딪히는 파티클(debris.ts, fx.ts 의 solid): 바닥에 떨어져 튀다 멈추고, 벽에서 튕기고, 3D 는 바닥·지형 위에 눕는다 (화면 전용이라 그리기 목록만 본다).
import assert from "node:assert/strict";
import { test } from "node:test";
import { moveDebris, type Blocks, type Piece } from "./debris.ts";
import { createFx } from "./fx.ts";
import type { GameDef, GameEvent } from "../sim/types.ts";

const piece = (o: Partial<Piece> = {}): Piece => ({ x: 0, y: 0, vx: 0, vy: 0, vz: 0, size: 4, g: 900, bounce: 0.5, angle: 0, spin: 0, ax: 0, ay: 0, az: 1, grounded: false, ...o });
/** y >= 100 이 바닥, x >= 50 이 벽 (2D) */
const room: Blocks = { hits: (x0, y0, x1, y1) => y1 > 100 || x1 > 50 || x0 < -1000 || y0 < -1000 };
const run = (p: Piece, blocks: Blocks, seconds: number) => {
  for (let i = 0; i < seconds * 60; i++) moveDebris(p, 1 / 60, blocks);
  return p;
};

test("2D: 떨어진 조각은 바닥 위에 멈추고 (튀었다가 가라앉는다), 바닥을 뚫지 않는다", () => {
  const p = piece({ y: 0, vy: 400 });
  let bounced = false;
  for (let i = 0; i < 120; i++) {
    moveDebris(p, 1 / 60, room);
    if (p.vy < 0) bounced = true;
    assert.ok(p.y + p.size / 2 <= 100, `틱 ${i}: 바닥 아래 ${p.y}`);
  }
  assert.ok(bounced, "한 번은 튄다");
  assert.ok(p.grounded && p.vy === 0, "가라앉아 멈췄다");
  assert.ok(Math.abs(p.y + p.size / 2 - 100) < 1, `바닥에 닿아 있다 (${p.y})`);
});

test("2D: 벽에 부딪히면 반대로 튕기고, 바닥에서는 미끄러지며 느려지고 구르는 만큼 돈다", () => {
  const wall = run(piece({ x: 40, y: 50, vx: 300, g: 0 }), room, 0.2);
  assert.ok(wall.vx < 0 && wall.x + wall.size / 2 <= 50);
  const slide = piece({ y: 97.9, vx: 200 });
  moveDebris(slide, 1 / 60, room);
  assert.ok(slide.grounded && slide.spin > 0, "오른쪽으로 구르면 시계 방향");
  run(slide, room, 3);
  assert.ok(Math.abs(slide.vx) < 1, `멈춘다 (${slide.vx})`);
});

test("2D: 아주 빨라도 얇은 벽을 뚫지 않는다 (나눠 옮긴다)", () => {
  const thin: Blocks = { hits: (x0, _y0, x1) => x1 > 60 && x0 < 62 };
  const p = run(piece({ x: 0, y: 0, vx: 3000, g: 0 }), thin, 0.1);
  assert.ok(p.x < 60, `벽 앞에서 튕겼다 (${p.x})`);
});

test("상자 안에서 태어난 조각은 빠져나올 때까지 그 상자를 지나가고, 나온 뒤에는 다시 막힌다", () => {
  const car: Blocks = { hits: (x0, y0, x1, y1) => x0 < 20 && x1 > -20 && y0 < 10 && y1 > -10 };
  const p = run(piece({ x: 0, y: 0, vx: 200, g: 0 }), car, 0.3);
  assert.ok(p.x > 20 && p.vx > 0, `빠져나와 계속 간다 (${p.x})`);
  p.vx = -200;
  run(p, car, 0.3);
  assert.ok(p.x - p.size / 2 >= 20 - 0.001, `돌아오면 막힌다 (${p.x})`);
});

test("3D: 지형 높이 위에 내려앉는다", () => {
  const hill: Blocks = { hits: () => false, floor: (x) => (x > 0 ? 30 : 0) };
  const p = run(piece({ x: 10, y: 0, z: 100, vz: 0 }), hill, 2);
  assert.ok(p.z !== undefined && Math.abs(p.z - p.size / 2 - 30) < 1 && p.grounded, `z ${p.z}`);
});

test("fx: solid 파티클은 그 씬의 solid 타일 바닥에 쌓여 남고, 끝에만 흐려진다. 보통 파티클은 바닥을 지나간다", () => {
  const def: GameDef = {
    id: "t", title: "t", description: "t", tickRate: 60,
    world: { width: 200, height: 200, background: "#000" },
    actions: {}, vars: {}, prefabs: {}, initial: [], systems: [],
    tilemap: { tileSize: 20, legend: { "#": { solid: true } }, rows: ["", "", "", "", "", "##########"] },
    particles: { chip: { count: 6, speed: [50, 80], lifespan: 4, gravity: 900, colors: ["#fff"], solid: true }, dust: { count: 6, speed: [50, 80], lifespan: 4, gravity: 900, colors: ["#888"] } },
    fx: { hit: "chip", puff: "dust" },
  };
  const fx = createFx(def);
  const at = { scene: "", below: [], camera: { x: 0, y: 0, zoom: 1 }, ecs: { tables: [] } };
  const ev = (type: string): GameEvent => ({ tick: 1, type, a: 0, b: 0, x: 100, y: 50 });
  fx.onEvents([ev("hit"), ev("puff")], at, undefined);
  for (let i = 0; i < 120; i++) fx.update(1 / 60, at);
  const rects = fx.cmds().filter((c) => c.k === "rect");
  const chips = rects.filter((c) => c.k === "rect" && c.color === "#fff"), dust = rects.filter((c) => c.k === "rect" && c.color === "#888");
  assert.equal(chips.length, 6);
  for (const c of chips) assert.ok(c.k === "rect" && c.y + c.h <= 101 && c.y + c.h >= 96 && (c.alpha ?? 1) === 1, `바닥(100) 위에 그대로: ${JSON.stringify(c)}`);
  assert.ok(dust.every((c) => c.k === "rect" && c.y > 100), "보통 파티클은 막히지 않는다");
});

test("멈춘 조각은 아래만 살피고 쉬다가, 받치던 것이 사라지면 다시 떨어진다", () => {
  let calls = 0, floorY = 100;
  const counted: Blocks = { hits: (x0, y0, x1, y1) => (calls++, y1 > floorY || x1 > 50 || x0 < -1000 || y0 < -1000) };
  const p = run(piece({ y: 0, vy: 0 }), counted, 3);
  assert.ok(p.grounded && p.vx === 0 && p.vy === 0);
  calls = 0;
  moveDebris(p, 1 / 60, counted);
  assert.equal(calls, 1, "쉬는 조각은 한 번만 묻는다");
  floorY = 200;
  run(p, counted, 1);
  assert.ok(p.y > 150, `받침이 내려가면 따라 떨어진다 (${p.y})`);
});

test("아주 느린 프레임(0.25초)에도 빠른 조각이 얇은 벽을 뚫지 않는다", () => {
  const thin: Blocks = { hits: (x0, _y0, x1) => x1 > 60 && x0 < 62 };
  const p = piece({ x: 0, vx: 420, g: 0, size: 7 });
  moveDebris(p, 0.25, thin);
  assert.ok(p.x < 60, `벽 앞에 남는다 (${p.x})`);
});
