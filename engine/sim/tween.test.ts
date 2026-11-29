// 트윈 테스트: 이징 곡선 끝점, once·loop·pingpong 진행, tween 시스템이 tween.ticks 시계로 필드를 바꾸고 다시 시작한다.
import assert from "node:assert/strict";
import { test } from "node:test";
import { entities } from "./ecs.ts";
import { num, system } from "./params.ts";
import { builtinSystems } from "./systems.ts";
import { EASES, tweenPhase } from "./tween.ts";
import { validateDef } from "./validate.ts";
import { createState, step } from "./world.ts";
import type { GameDef } from "./types.ts";

test("이징: 모든 곡선이 0 에서 0, 1 에서 1 로 끝나고, in 은 느리게·out 은 빠르게 시작한다", () => {
  for (const [name, f] of Object.entries(EASES)) {
    assert.ok(Math.abs(f(0)) < 1e-12, `${name}(0)=${f(0)}`);
    assert.ok(Math.abs(f(1) - 1) < 1e-12, `${name}(1)=${f(1)}`);
  }
  assert.ok(EASES.inQuad(0.5) < 0.5 && EASES.outQuad(0.5) > 0.5);
  assert.ok(Math.abs(EASES.inOutSine(0.5) - 0.5) < 1e-12);
  assert.ok([0.6, 0.7, 0.8, 0.9].some((t) => EASES.outBack(t) > 1), "back 은 끝 값을 살짝 넘는다");
});

test("트윈 진행: once 는 끝에서 멈추고, loop 는 다시, pingpong 은 돌아온다, 음수 시계는 기다림", () => {
  assert.deepEqual([0, 5, 10, 15].map((k) => tweenPhase(k, 10, "once")), [0, 0.5, 1, 1]);
  assert.deepEqual([0, 5, 10, 15].map((k) => tweenPhase(k, 10, "loop")), [0, 0.5, 0, 0.5]);
  assert.deepEqual([0, 5, 10, 15, 20].map((k) => tweenPhase(k, 10, "pingpong")), [0, 0.5, 1, 0.5, 0]);
  assert.deepEqual([-5, -1].map((k) => tweenPhase(k, 10, "once")), [0, 0], "시계가 음수면 시작 값에서 기다린다");
});

const systems = {
  ...builtinSystems,
  // 테스트: 씬 틱이 at 이면 트윈을 처음부터 다시
  restartAt: system({ at: num() }, "테스트: sceneTick==at 이면 트윈 시계를 0 으로", (ctx, p) => {
    if (ctx.game.sceneTick === p.at) for (const { t, row } of ctx.rows("tween")) ctx.setField(t.ids[row], "tween.ticks", 0);
  }),
};

const def = (): GameDef => ({
  id: "t",
  title: "t",
  description: "t",
  tickRate: 10,
  world: { width: 100, height: 100, background: "#000" },
  actions: {},
  vars: {},
  components: { gem: {} },
  prefabs: { gem: { components: { gem: {}, look: {}, tween: {} } }, still: { components: { gem: {}, look: {} } } },
  initial: [{ prefab: "gem", pos: { x: 50, y: 50 } }, { prefab: "still", pos: { x: 10, y: 10 } }],
  systems: [
    { use: "restartAt", with: { at: 15 } },
    { use: "tween", with: { tag: "gem", field: "look.scale", from: 1, to: 3, seconds: 1 } },
    { use: "tween", with: { tag: "gem", field: "look.alpha", from: 1, to: 0, seconds: 2, ease: "inQuad", repeat: "pingpong" } },
  ],
});

test("tween 시스템: tween.ticks 시계로 여러 필드를 함께 바꾸고, 시계를 0 으로 두면 다시 시작, tween 이 없는 엔티티는 그대로", () => {
  const d = def();
  assert.deepEqual(validateDef(d, systems), []);
  let s = createState(d, 1);
  const look = () => entities(s).find((e) => "tween" in e.components)!.components.look;
  const seen: number[][] = [];
  for (let i = 0; i < 20; i++) {
    s = step(d, systems, s, []);
    seen.push([Number(look().scale), Number(look().alpha)]);
  }
  assert.deepEqual(seen[0], [1, 1], "첫 틱은 시작 값");
  assert.deepEqual(seen[5], [2, 1 - 0.25 * 0.25], "5틱 = 0.5초: scale 반, alpha 는 inQuad 로 0.25 진행의 제곱");
  assert.deepEqual(seen[12], [3, 1 - 0.6 * 0.6], "1초가 지나면 scale 은 끝 값에 멈춘다");
  assert.deepEqual(seen[15], [1, 1], "시계를 0 으로 되돌리면 처음부터");
  assert.deepEqual(entities(s).find((e) => !("tween" in e.components))!.components.look, { angle: 0, scale: 1, alpha: 1, blend: "normal", tint: "#ffffff", mix: 0 });
});

test("tween 검증: 없는 필드·숫자가 아닌 필드·모르는 ease 는 거부", () => {
  const d = def();
  d.systems = [
    { use: "tween", with: { tag: "gem", field: "look.size", from: 0, to: 1, seconds: 1 } },
    { use: "tween", with: { tag: "gem", field: "look.blend", from: 0, to: 1, seconds: 1 } },
    { use: "tween", with: { tag: "gem", field: "look.scale", from: 0, to: 1, seconds: 1, ease: "wobble" } },
  ];
  const errs = validateDef(d, systems).join("\n");
  assert.match(errs, /systems\[0\].*look\.size/);
  assert.match(errs, /systems\[1\].*look\.blend/);
  assert.match(errs, /systems\[2\].*ease/);
});
