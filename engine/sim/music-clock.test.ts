// 음악 시계 테스트: 곡이 바뀐 틱부터 세고, 같은 곡이면 씬을 넘어 이어지며, 박 수·박자 판정은 틱에서만 나온다 (결정론)
import assert from "node:assert/strict";
import { test } from "node:test";
import { builtinSystems } from "./systems.ts";
import type { GameDef, State } from "./types.ts";
import { validateDef } from "./validate.ts";
import { createState, musicClock, step } from "./world.ts";

const def: GameDef = {
  id: "m",
  title: "m",
  description: "m",
  tickRate: 60,
  world: { width: 100, height: 100, background: "#000" },
  actions: { go: { keys: ["go"] } },
  vars: {},
  prefabs: {},
  initial: [],
  systems: [],
  music: { calm: { file: "calm", bpm: 120, offset: 0.5 }, beat: { bpm: 90, voices: [{ wave: "sine", notes: "C4" }] } },
  bgm: "calm",
  startScene: "title",
  scenes: {
    title: { systems: [{ use: "sceneChange", with: { action: "go", scene: "menu" } }] },
    menu: { systems: [{ use: "sceneChange", with: { action: "go", scene: "play" } }] },
    play: { bgm: "beat" },
  },
};
const run = (s: State, inputs: string[][]) => inputs.reduce((st, i) => step(def, builtinSystems, st, i), s);
const idle = (n: number): string[][] => Array(n).fill([]);

test("음악 시계: 초·박 (offset 뒤가 0 박), 같은 곡은 씬을 넘어 이어지고 다른 곡은 0 부터", () => {
  assert.deepEqual(validateDef(def, builtinSystems), []);
  let s = createState(def, 1);
  assert.deepEqual({ ...musicClock(def, s), onBeat: undefined }, { name: "calm", seconds: 0, beat: -1, onBeat: undefined });
  s = run(s, idle(60));
  assert.equal(musicClock(def, s)?.seconds, 1);
  assert.equal(musicClock(def, s)?.beat, 1); // (1 - 0.5) × 120 / 60
  s = run(s, [...idle(19), ["go"]]); // title → menu (둘 다 게임 bgm calm: 시계가 이어진다)
  assert.equal(s.scene, "menu");
  assert.equal(musicClock(def, s)?.seconds, 80 / 60);
  s = run(s, [...idle(20), [], ["go"]]); // menu → play (bgm beat: 새 곡이라 0 부터)
  assert.equal(s.scene, "play");
  assert.equal(musicClock(def, s)?.name, "beat");
  assert.equal(musicClock(def, s)?.seconds, 0);
});

test("onBeat: 박을 처음 넘은 틱 하나에서만, 첫 박 전(음수)에는 false", () => {
  let s = createState(def, 1);
  const hits: number[] = [];
  for (let i = 0; i < 120; i++) {
    if (musicClock(def, s)?.onBeat()) hits.push(s.tick);
    s = run(s, idle(1));
  }
  // offset 0.5초 = 30틱에 첫 박, 120 bpm 이라 30틱마다
  assert.deepEqual(hits, [30, 60, 90]);
});

test("음악이 없으면 시계도 없다", () => {
  const quiet: GameDef = { ...def, music: undefined, bgm: undefined, scenes: undefined, startScene: undefined };
  const s = createState(quiet, 1);
  assert.equal(s.music, undefined);
  assert.equal(musicClock(quiet, s), undefined);
});
