// 게임플레이 빌트인 단위 테스트: 카운트다운/무적, 결과 화면 씬. (점프·순찰·밟기는 modules/ 의 각 모듈 테스트)
import assert from "node:assert/strict";
import { test } from "node:test";
import { runHeadless } from "./headless.ts";
import { system } from "./params.ts";
import { builtinSystems } from "./systems.ts";
import { createState, step } from "./world.ts";
import type { GameDef, State } from "./types.ts";

// 5x4 타일(32px) 바닥 한 줄짜리 월드
const world = (rows: string[], extra: Partial<GameDef> = {}): GameDef => ({
  id: "g",
  title: "g",
  description: "g",
  thumbnail: {},
  tickRate: 60,
  world: { width: rows[0].length * 32, height: rows.length * 32, background: "#000" },
  actions: { left: { keys: [] }, right: { keys: [] }, jump: { keys: [] } },
  vars: { lives: 3 },
  components: { hero: {}, enemy: {} },
  prefabs: {
    hero: { components: { hero: {} }, size: { x: 20, y: 28 } },
    slime: { components: { enemy: {} }, size: { x: 26, y: 20 }, facing: 1 },
  },
  initial: [],
  tilemap: { tileSize: 32, legend: { "#": { solid: true }, P: { prefab: "hero" }, e: { prefab: "slime" } }, rows },
  systems: [],
  ...extra,
});
// 테스트 전용 게임 규칙: hit 이면 lives-1, a 에 3틱 무적
const systems = {
  ...builtinSystems,
  hurtBlink: system({}, "test", (ctx) => {
    for (const ev of ctx.state.events)
      if (ev.type === "hit" && ev.a !== undefined) {
        ctx.state.vars.lives -= 1;
        ctx.setField(ev.a, "blink.ticks", 3);
      }
  }),
};
const run = (def: GameDef, inputs: string[][], s: State = createState(def, 1)) => {
  for (const i of inputs) s = step(def, systems, s, i);
  return s;
};
const idle = (n: number) => Array(n).fill([]);





test("무적: collide skipIf 와 countdown", () => {
  const def = world([".....", "....."], {
    initial: [{ prefab: "hero", pos: { x: 40, y: 40 } }, { prefab: "slime", pos: { x: 40, y: 40 } }],
    systems: [
      { use: "collide", with: { a: "hero", b: "enemy", event: "hit", skipIf: "blink.ticks" } },
      { use: "hurtBlink" },
      { use: "countdown", with: { tag: "hero", field: "blink.ticks" } },
    ],
  });
  const s = run(def, idle(8));
  // 틱0 피격(blink 3→2), 1·2 무시(→0), 3 피격 ... 8틱 동안 3번
  assert.equal(s.vars.lives, 0);
});

test("결과 화면 씬: 헤드리스는 result 씬에서 멈추고 그 값을 status 로 보고", () => {
  const def = world(["....."], {
    startScene: "a",
    scenes: { a: { systems: [{ use: "gotoAfter", with: { ticks: 5, scene: "end" } }] }, end: { result: "won", systems: [] } },
  });
  const r = runHeadless(def, builtinSystems, { seed: 1, maxTicks: 1000 });
  assert.equal(r.status, "won");
  assert.equal(r.ticks, 6);
});
