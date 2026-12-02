// 게임플레이 빌트인 단위 테스트: 카운트다운, 결과 화면 씬. (점프·순찰·밟기는 engine/modules/ 의 각 모듈 테스트)
import assert from "node:assert/strict";
import { test } from "node:test";
import { runHeadless } from "./headless.ts";
import { has } from "./components.ts";
import { entities } from "./ecs.ts";
import { builtinSystems } from "./systems.ts";
import { createState, step } from "./world.ts";
import type { GameDef } from "./types.ts";

// 5x4 타일(32px) 바닥 한 줄짜리 월드
const world = (rows: string[], extra: Partial<GameDef> = {}): GameDef => ({
  id: "g",
  title: "g",
  description: "g",
  tickRate: 60,
  world: { width: rows[0].length * 32, height: rows.length * 32, background: "#000" },
  actions: { left: { keys: [] }, right: { keys: [] }, jump: { keys: [] } },
  vars: { lives: 3 },
  components: { hero: {}, enemy: {} },
  prefabs: {
    hero: { components: { hero: {} }, collider: { w: 20, h: 28 } },
    slime: { components: { enemy: {} }, collider: { w: 26, h: 20 }, facing: 1 },
  },
  initial: [],
  tilemap: { tileSize: 32, legend: { "#": { solid: true }, P: { prefab: "hero" }, e: { prefab: "slime" } }, rows },
  systems: [],
  ...extra,
});
test("countdown: 매 틱 1씩 줄고 0 이 되는 틱에 event 와 destroyAtZero", () => {
  const def = world([".....", "....."], {
    components: { hero: { t: 0 }, enemy: {} },
    prefabs: { hero: { components: { hero: { t: 3 } }, collider: { w: 20, h: 28 } } },
    initial: [{ prefab: "hero", pos: { x: 40, y: 40 } }],
    systems: [{ use: "countdown", with: { tag: "hero", field: "hero.t", destroyAtZero: true, event: "done" } }],
  });
  let s = createState(def, 1);
  const seen: number[] = [];
  for (let i = 0; i < 5; i++) {
    s = step(def, builtinSystems, s, []);
    const hero = entities(s).find((e) => has(e, "hero"));
    seen.push(hero ? Number(hero.components.hero.t) : -1);
    assert.equal(s.events.some((e) => e.type === "done"), i === 2, `틱 ${i} 이벤트`);
  }
  assert.deepEqual(seen, [2, 1, -1, -1, -1]); // 0 이 된 틱에 지워진다
});

test("결과 화면 씬: 헤드리스는 result 씬에서 멈추고 그 값을 status 로 보고", () => {
  const def = world(["....."], {
    startScene: "a",
    scenes: { a: { systems: [{ use: "sceneChange", with: { afterTicks: 5, scene: "end" } }] }, end: { result: "won", systems: [] } },
  });
  const r = runHeadless(def, builtinSystems, { seed: 1, maxTicks: 1000 });
  assert.equal(r.status, "won");
  assert.equal(r.ticks, 6);
});
