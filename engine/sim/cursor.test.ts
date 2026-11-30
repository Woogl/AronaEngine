// 마우스 커서(game.json cursor): 그림 고르기(over 순서·숨은 엔티티·목록 밖 칸), 맨 위에 그리기(anchor), 씬 덮어쓰기, 검증.
import assert from "node:assert/strict";
import { test } from "node:test";
import { cursorSprite } from "./cursor.ts";
import { buildFrame } from "./draw.ts";
import { builtinSystems } from "./systems.ts";
import { validateDef } from "./validate.ts";
import { createState, step } from "./world.ts";
import type { GameDef } from "./types.ts";

const px = (c: string) => ({ pixels: ["##", "##"], palette: { "#": c } });
const base = (): GameDef => ({
  id: "t",
  title: "t",
  description: "t",
  tickRate: 10,
  world: { width: 200, height: 200, background: "#000" },
  actions: {},
  vars: {},
  sprites: { arrow: { ...px("#fff"), anchor: [1, 1] }, hand: { ...px("#0f0"), anchor: [1, 1] }, sword: px("#f00") },
  cursor: { sprite: "arrow", over: { button: "hand", foe: "sword" } },
  components: { foe: {} },
  prefabs: {
    btn: { collider: { w: 40, h: 20 }, color: "#333", components: { button: {} } },
    foe: { collider: { shape: "circle", w: 20, h: 20 }, color: "#a00", components: { foe: {} } },
    ghost: { collider: { w: 40, h: 40 }, color: "#555", components: { foe: {}, look: { alpha: 0 } } },
  },
  initial: [
    { prefab: "btn", pos: { x: 50, y: 50 } },
    { prefab: "foe", pos: { x: 150, y: 50 } },
    { prefab: "ghost", pos: { x: 150, y: 150 } },
  ],
  systems: [],
});

test("cursor: 정의가 유효하고, 포인터 아래 엔티티의 컴포넌트로 over 그림을 고른다 (원은 원으로, 안 보이는 엔티티는 없는 것으로)", () => {
  const d = base();
  assert.deepEqual(validateDef(d, builtinSystems), []);
  const s = step(d, builtinSystems, createState(d, 1), []);
  const at = (x: number, y: number) => cursorSprite(d.cursor!, s, { x, y });
  assert.equal(at(60, 55), "hand");
  assert.equal(at(150, 59), "sword");
  assert.equal(at(158, 58), "arrow", "원의 모퉁이 밖");
  assert.equal(at(150, 150), "arrow", "look.alpha 0 인 엔티티");
  assert.equal(at(10, 10), "arrow");
});

test("cursor: buildFrame 이 cursor 자리(그림의 anchor 만큼 당겨)에 그림을 맨 위로 그리고, 자리가 없거나 cursor 가 없는 씬이면 그리지 않는다", () => {
  const d = base();
  d.scenes = { menu: { cursor: { sprite: "hand" } } };
  const s = step(d, builtinSystems, createState(d, 1), []);
  const last = buildFrame(d, s, { cursor: { x: 60, y: 55 } }).cmds.at(-1)!;
  assert.deepEqual([last.k, last.k === "rect" || last.k === "sprite" ? [last.x, last.y] : []], [last.k, [59, 54]]);
  assert.ok(JSON.stringify(last).includes("#0f0"), "버튼 위라 hand 그림");
  const n = buildFrame(d, s).cmds.length;
  assert.equal(buildFrame(d, s, { cursor: { x: 10, y: 10 } }).cmds.length > n, true);
  const noCursor = { ...d, cursor: undefined };
  assert.equal(buildFrame(noCursor, s, { cursor: { x: 10, y: 10 } }).cmds.length, n);
  const inMenu = buildFrame(d, { ...s, scene: "menu" }, { cursor: { x: 60, y: 55 } }).cmds.at(-1)!;
  assert.ok(JSON.stringify(inMenu).includes("#0f0"), "씬의 cursor 가 게임 것을 덮는다");
});

test("cursor: 없는 그림·3D 그림·없는 컴포넌트를 막는다", () => {
  const d = base();
  d.cursor = { sprite: "nope", over: { ghostly: "hand", button: "nada" } };
  const errs = validateDef(d, builtinSystems).join("\n");
  assert.match(errs, /cursor\.sprite: 없는 2D 그림 "nope"/);
  assert.match(errs, /cursor\.over\.button: 없는 2D 그림 "nada"/);
  assert.match(errs, /cursor\.over: 어떤 프리팹에도 없는 컴포넌트 "ghostly"/);
});
