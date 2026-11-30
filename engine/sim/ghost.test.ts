// 고스트: 판 하나의 모습을 씬 틱마다 담고, 다른 판의 그리기 State 에 반투명 엔티티 하나로 끼워 넣는다 (시뮬레이션 State 는 그대로)
import assert from "node:assert/strict";
import { test } from "node:test";
import { core, entities } from "./ecs.ts";
import { system } from "./params.ts";
import { GHOST_EVERY, GHOST_STRIDE, asGhost, sampleGhost, withGhost, type GhostTrack } from "./ghost.ts";
import { builtinSystems } from "./systems.ts";
import { buildFrame } from "./draw.ts";
import { createState, hashState, step } from "./world.ts";
import type { GameDef, State } from "./types.ts";

const def: GameDef = {
  id: "g",
  title: "g",
  description: "g",
  tickRate: 60,
  world: { width: 1000, height: 100, background: "#000" },
  actions: { right: { keys: ["d"] } },
  vars: {},
  components: { hero: {} },
  sprites: { dot: { pixels: ["#"], palette: { "#": "#fff" } } },
  prefabs: { hero: { components: { hero: {} }, collider: { w: 4, h: 4 }, sprite: "dot" } },
  initial: [{ prefab: "hero", pos: { x: 10, y: 10 } }],
  systems: [{ use: "run" }],
};
const systems = {
  ...builtinSystems,
  run: system({}, "테스트: right 를 누른 틱마다 hero 가 오른쪽으로 2px", (ctx) => {
    if (!ctx.input.has("right")) return;
    for (const t of ctx.tables("hero")) for (let r = 0; r < t.ids.length; r++) core(t).x[r] += 2;
  }),
};

/** n 틱을 오른쪽으로 달리며 담은 track */
function run(n: number, actions: string[]): { state: State; track: GhostTrack | undefined } {
  let state = createState(def, 1);
  let track: GhostTrack | undefined;
  for (let i = 0; i < n; i++) {
    state = step(def, systems, state, actions);
    track = sampleGhost(state, "hero", track);
  }
  return { state, track };
}

test("담기: GHOST_EVERY 틱마다 모습 하나, 자리는 그 틱의 엔티티 자리", () => {
  const { state, track } = run(30, ["right"]);
  assert.ok(track);
  const g = track.ghost;
  assert.equal(g.scene, state.scene);
  assert.equal(g.frames.length % GHOST_STRIDE, 0);
  assert.equal(g.frames.length / GHOST_STRIDE, Math.floor(state.sceneTick / GHOST_EVERY) + 1);
  const lastAt = (g.frames.length / GHOST_STRIDE - 1) * GHOST_STRIDE;
  assert.ok(g.frames[lastAt] > 10, "오른쪽으로 갔다");
  assert.deepEqual(g.sprites, ["dot"]);
  assert.ok(asGhost(JSON.parse(JSON.stringify(g))), "JSON 으로 저장했다 읽어도 꼴이 맞다");
});

test("끼워 넣기: 같은 씬이면 고스트 엔티티가 하나 더 그려지고, 시뮬레이션 State 와 해시는 그대로", () => {
  const fast = run(30, ["right"]).track!.ghost;
  let state = createState(def, 1);
  for (let i = 0; i < 15; i++) state = step(def, systems, state, []);
  const before = hashState(state);
  const shown = withGhost(def, state, fast);
  assert.equal(hashState(state), before);
  assert.equal(entities(state).length, 1);
  const ghosts = entities(shown).filter((e) => e.id !== entities(state)[0].id);
  assert.equal(ghosts.length, 1);
  const g = ghosts[0];
  assert.ok(g.pos.x > entities(state)[0].pos.x, "멈춰 있던 판보다 고스트가 앞에 있다");
  assert.ok(Number(g.components.look?.alpha) < 1, "반투명");
  const sprites = buildFrame(def, shown).cmds.filter((c) => c.k === "sprite");
  assert.equal(sprites.length, 2, "엔티티와 고스트 둘을 그린다");
  assert.ok(sprites.some((c) => c.k === "sprite" && c.alpha !== undefined && c.alpha < 1));
});

test("끼워 넣기: 기록이 끝난 뒤나 다른 씬에서는 그대로", () => {
  const short = run(6, ["right"]).track!.ghost;
  let state = createState(def, 1);
  for (let i = 0; i < 30; i++) state = step(def, systems, state, []);
  assert.equal(withGhost(def, state, short), state);
  assert.equal(withGhost(def, state, { ...short, scene: "other" }), state);
});

test("담기: 씬을 다시 시작하면(씬 틱이 줄면) 새 track", () => {
  const { track } = run(9, ["right"]);
  let again: GhostTrack | undefined = track;
  let state = createState(def, 1);
  for (let i = 0; i < 3; i++) again = sampleGhost((state = step(def, systems, state, [])), "hero", again);
  assert.notEqual(again, track);
  assert.equal(again!.ghost.frames.length, (Math.floor(state.sceneTick / GHOST_EVERY) + 1) * GHOST_STRIDE);
  assert.equal(again!.ghost.frames[0], 10, "처음 칸은 처음 담은 모습으로 채운다 (숨김이 아니다)");
});

test("담기: 담던 씬 위에 씬을 올린 동안(일시정지)은 track 을 버리지 않고 기다린다", () => {
  const { state, track } = run(9, ["right"]);
  const frames = track!.ghost.frames.length;
  const paused = { ...state, scene: "pause", sceneTick: 50, below: [{ ...state, below: undefined } as unknown as State["below"][number]] };
  assert.equal(sampleGhost(paused, "hero", track), track);
  assert.equal(track!.ghost.frames.length, frames, "멈춘 동안 담지 않는다");
  assert.equal(sampleGhost(step(def, systems, state, ["right"]), "hero", track), track, "내려오면 같은 track 으로 이어 담는다");
});
