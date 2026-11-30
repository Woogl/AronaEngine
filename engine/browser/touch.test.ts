// 터치 조작: 조이스틱 방향 판정(8방향·가운데·없는 방향), 자동 배치, 버튼 자리, game.json touch 검증.
import assert from "node:assert/strict";
import { test } from "node:test";
import { builtinSystems } from "../sim/systems.ts";
import type { GameDef } from "../sim/types.ts";
import { validateDef } from "../sim/validate.ts";
import { buttonSpot, stickDirs, stickSector, touchLayout } from "./touch.ts";

const all = () => true;

test("stickDirs: 8방향, 가운데는 없음", () => {
  assert.deepEqual(stickDirs(50, 0, 50, all), ["right"]);
  assert.deepEqual(stickDirs(-50, 0, 50, all), ["left"]);
  assert.deepEqual(stickDirs(0, -50, 50, all), ["up"], "화면 y 는 아래로: 위로 밀면 up");
  assert.deepEqual(stickDirs(0, 50, 50, all), ["down"]);
  assert.deepEqual(stickDirs(40, -40, 50, all).sort(), ["right", "up"], "대각선은 두 방향");
  assert.deepEqual(stickDirs(-40, 40, 50, all).sort(), ["down", "left"]);
  assert.deepEqual(stickDirs(5, 5, 50, all), [], "가운데 근처는 아무 방향도 아님");
  assert.deepEqual(stickDirs(50, -18, 50, all), ["right"], "22.5도 안쪽은 한 방향");
});

test("stickSector: 누르던 방향은 경계를 조금 넘어도 지키고, 가운데 근처까지 들어와야 뗀다", () => {
  const at = (deg: number, len: number) => [Math.cos((deg * Math.PI) / 180) * len, Math.sin((deg * Math.PI) / 180) * len] as const;
  assert.equal(stickSector(...at(25, 50), 50), 1, "처음 대면 25도는 오른쪽 아래 칸");
  assert.equal(stickSector(...at(25, 50), 50, undefined, 0), 0, "오른쪽을 누르던 중이면 25도는 아직 오른쪽 (떨리지 않게)");
  assert.equal(stickSector(...at(40, 50), 50, undefined, 0), 1, "경계를 충분히 넘으면 바뀐다");
  assert.equal(stickSector(...at(0, 13), 50), -1, "데드존 안 (처음)");
  assert.equal(stickSector(...at(0, 13), 50, undefined, 0), 0, "누르던 중이면 데드존 조금 안쪽은 아직 누름");
  assert.equal(stickSector(...at(0, 5), 50, undefined, 0), -1, "가운데 가까이 오면 뗀다");
  assert.equal(stickSector(...at(-170, 50), 50, undefined, 4), 4, "왼쪽(180도) 둘레의 각도 넘김");
});

test("stickDirs: 게임에 없는 방향은 뺀다 (좌우만 있으면 대각선이 좌우)", () => {
  const lr = (a: string) => a === "left" || a === "right";
  assert.deepEqual(stickDirs(40, -40, 50, lr), ["right"]);
  assert.deepEqual(stickDirs(0, -50, 50, lr), []);
});

const def = (over: Partial<GameDef> = {}): GameDef => ({
  id: "t",
  title: "t",
  description: "t",
  tickRate: 10,
  world: { width: 100, height: 100, background: "#000" },
  actions: { left: { keys: ["a"] }, right: { keys: ["d"] }, jump: { keys: ["z"], label: "점프" }, fire: { keys: ["x"] }, tap: { keys: [], mouse: ["left"] } },
  vars: {},
  prefabs: {},
  initial: [],
  systems: [],
  ...over,
});

test("touchLayout: 안 적으면 방향 액션은 조이스틱, 방향도 마우스도 아닌 액션은 버튼", () => {
  assert.deepEqual(touchLayout(def()), { move: "stick", stick: "floating", buttons: ["jump", "fire"], leftButtons: [] });
  assert.deepEqual(touchLayout(def({ actions: { go: { keys: ["z"] } } })), { move: "none", stick: "floating", buttons: ["go"], leftButtons: [] });
  assert.deepEqual(touchLayout(def({ touch: { move: "dpad", buttons: ["fire"] } })), { move: "dpad", stick: "floating", buttons: ["fire"], leftButtons: [] });
  assert.deepEqual(touchLayout(def({ touch: { move: "stick", stick: "fixed" } })).stick, "fixed");
  assert.deepEqual(touchLayout(def({ pointer: true })).move, "none", "pointer 게임은 손가락 자리로 조종하니 조이스틱을 자동으로 두지 않는다");
  assert.deepEqual(touchLayout(def({ pointer: true, touch: { move: "stick" } })).move, "stick");
});

test("buttonSpot: 첫 버튼이 구석, 나머지는 서로 겹치지 않게 둘레에", () => {
  const spots = Array.from({ length: 7 }, (_, i) => buttonSpot(i));
  assert.deepEqual(spots[0], { dx: 0, dy: 0 });
  for (const s of spots) assert.ok(s.dx >= -1e-9 && s.dy >= -1e-9, "모두 구석에서 왼쪽·위쪽 (화면 안)");
  for (let i = 0; i < spots.length; i++)
    for (let j = i + 1; j < spots.length; j++) {
      const d = Math.hypot(spots[i].dx - spots[j].dx, spots[i].dy - spots[j].dy);
      assert.ok(d >= 1.1, `버튼 ${i}·${j} 사이 ${d.toFixed(2)} (지름 1 + 틈)`);
    }
});

test("touchLayout: leftButtons 에 적은 액션은 자동 buttons 에서 빠진다", () => {
  assert.deepEqual(touchLayout(def({ touch: { move: "none", leftButtons: ["jump"] } })), { move: "none", stick: "floating", buttons: ["fire"], leftButtons: ["jump"] });
});

test("검증: touch 의 모양·없는 액션·방향 액션·중복", () => {
  const errs = (touch: unknown, over: Partial<GameDef> = {}) => validateDef({ ...def(over), touch } as GameDef, builtinSystems).join("\n");
  assert.equal(errs({ move: "dpad", buttons: ["jump", "fire"] }), "");
  assert.match(errs({ move: "wheel" }), /touch\.move/);
  assert.equal(errs({ move: "stick", stick: "fixed" }), "");
  assert.match(errs({ stick: "sticky" }), /touch\.stick/);
  assert.match(errs({ move: "dpad", stick: "fixed" }), /touch\.stick: 조이스틱 모양은 move 가 "stick"/);
  assert.equal(errs({ move: "sides" }), "");
  assert.match(errs({ move: "sides" }, { actions: { up: { keys: ["w"] }, down: { keys: ["s"] } } }), /"sides" 는 left·right/);
  assert.match(errs({ buttons: ["dash"] }), /touch\.buttons: 없는 액션 "dash"/);
  assert.match(errs({ buttons: ["jump", "jump"] }), /두 번/);
  assert.match(errs({ buttons: ["left"] }), /방향 액션 "left"/);
  assert.equal(errs({ move: "none", buttons: ["fire"], leftButtons: ["jump"] }), "");
  assert.match(errs({ move: "stick", leftButtons: ["jump"] }), /touch\.leftButtons: 왼쪽 아래는 이동 조작 자리/);
  assert.match(errs({ leftButtons: ["jump"] }), /touch\.leftButtons: .*"자동"/);
  assert.match(errs({ move: "none", buttons: ["jump"], leftButtons: ["jump"] }), /두 번/);
  assert.match(errs({ move: "none", leftButtons: ["dash"] }), /touch\.leftButtons: 없는 액션 "dash"/);
  assert.match(errs({ move: "stick" }, { actions: { go: { keys: ["z"] } } }), /touch\.move: "stick" 가 누를 방향 액션/);
});

test("touchLayout: 씬의 touch 가 이기고, 버튼 위젯이 있는 씬은 조작 없음 (탭으로 고른다), 나머지 씬은 게임의 touch", () => {
  const d = def({
    touch: { move: "dpad", buttons: ["jump"] },
    scenes: {
      title: { widgets: [{ x: 50, y: 50, menu: [{ text: "시작", goto: "play" }] }] },
      play: {},
      boss: { touch: { buttons: ["fire", "jump"] } },
    },
    startScene: "title",
  });
  assert.deepEqual(touchLayout(d, "title"), { move: "none", stick: "floating", buttons: [], leftButtons: [] });
  assert.deepEqual(touchLayout(d, "play"), { move: "dpad", stick: "floating", buttons: ["jump"], leftButtons: [] });
  assert.deepEqual(touchLayout(d, "boss"), { move: "stick", stick: "floating", buttons: ["fire", "jump"], leftButtons: [] }, "씬 touch 에 안 적은 값은 자동 (게임의 touch 를 섞지 않는다)");
  const errs = validateDef({ ...d, scenes: { ...d.scenes, play: { touch: { buttons: ["nope"] } } } } as GameDef, builtinSystems).join("\n");
  assert.match(errs, /scenes\.play\.touch\.buttons: 없는 액션 "nope"/);
});
