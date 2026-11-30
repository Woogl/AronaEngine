// 손맛: 히트스톱은 이벤트가 난 뒤 ms 동안 세우고 연타로 게임이 느려지지 않게 쉬는 틈을 두며, 온라인 판(stop 거짓)은 세우지 않는다
import assert from "node:assert/strict";
import { test } from "node:test";
import { createFeel } from "./feel.ts";
import type { GameDef } from "../sim/types.ts";

const def = { hitStop: { hit: 50, smash: 120 }, vibrate: { smash: 40 } } as unknown as GameDef;
const ev = (type: string) => ({ type, tick: 0, a: 0, b: 0 });

test("히트스톱: 이벤트 뒤 ms 동안 세우고, 멈춘 만큼 다시 흐르기 전에는 새로 세우지 않는다", () => {
  const f = createFeel(def)!;
  f.onEvents([ev("hit"), ev("smash")], 1000, { stop: true, buzz: false });
  assert.ok(f.frozen(1119) && !f.frozen(1120), "한 틱에 둘이면 긴 쪽");
  f.onEvents([ev("smash")], 1130, { stop: true, buzz: false });
  assert.ok(!f.frozen(1131), "연타: 멈춘 120ms 만큼 흐르기 전(1240)에는 받지 않는다");
  f.onEvents([ev("hit")], 1240, { stop: true, buzz: false });
  assert.ok(f.frozen(1289) && !f.frozen(1290));
  f.onEvents([ev("smash")], 1295, { stop: true, buzz: false });
  assert.ok(f.frozen(1414) && !f.frozen(1415), "쉬는 틈이어도 더 긴 멈춤은 받는다");
  f.clear();
  f.onEvents([ev("hit")], 1420, { stop: true, buzz: false });
  assert.ok(f.frozen(1420), "새 판(clear)이면 바로 받는다");
});

test("히트스톱: stop 이 거짓이면(온라인 판) 세우지 않고, 모르는 이벤트는 무시", () => {
  const f = createFeel(def)!;
  f.onEvents([ev("smash")], 0, { stop: false, buzz: false });
  f.onEvents([ev("jump")], 0, { stop: true, buzz: false });
  assert.ok(!f.frozen(1));
});

test("진동: 지원하는 기기에서 가장 긴 진동 하나", () => {
  const calls: unknown[] = [];
  const nav = globalThis.navigator as Navigator & { vibrate?: unknown };
  const old = Object.getOwnPropertyDescriptor(nav, "vibrate");
  Object.defineProperty(nav, "vibrate", { value: (ms: number) => (calls.push(ms), true), configurable: true });
  try {
    const f = createFeel(def)!;
    f.onEvents([ev("hit"), ev("smash")], 0, { stop: true, buzz: true });
    f.onEvents([ev("smash")], 0, { stop: true, buzz: false });
    assert.deepEqual(calls, [40]);
  } finally {
    if (old) Object.defineProperty(nav, "vibrate", old);
    else delete (nav as { vibrate?: unknown }).vibrate;
  }
});

test("둘 다 없으면 만들지 않는다", () => assert.equal(createFeel({} as GameDef), undefined));
