// 상태 머신(mode 컴포넌트·ctx.setMode) 테스트: 바꾸면 ticks 0·이벤트, 같은 이름이면 그대로, 매 틱 ticks+1.
import assert from "node:assert/strict";
import { test } from "node:test";
import { entities } from "./ecs.ts";
import { num, ref, str, system } from "./params.ts";
import { builtinSystems } from "./systems.ts";
import { validateDef } from "./validate.ts";
import { createState, step } from "./world.ts";
import type { GameDef } from "./types.ts";

const systems = {
  ...builtinSystems,
  // 테스트: 씬 틱이 at 이상이면 tag 엔티티를 name 상태로 (매 틱 부른다)
  switchAt: system({ tag: ref("component"), at: num(), name: str() }, "테스트: sceneTick>=at 이면 tag 엔티티 mode=name", (ctx, p) => {
    if (ctx.state.sceneTick < p.at) return;
    for (const { t, row } of ctx.rows(p.tag)) {
      ctx.setMode(t.ids[row], p.name);
      ctx.setMode(t.ids[row], p.name); // 같은 시스템에서 두 번 불러도 이벤트는 한 번 (mode 가 없던 엔티티도)
    }
  }),
};

const def = (): GameDef => ({
  id: "t",
  title: "t",
  description: "t",
  thumbnail: {},
  tickRate: 10,
  world: { width: 100, height: 100, background: "#000" },
  actions: {},
  vars: {},
  components: { boss: {}, rock: {} },
  prefabs: { boss: { components: { boss: {}, mode: { name: "calm" } } }, rock: { components: { rock: {} } } },
  initial: [{ prefab: "boss", pos: { x: 50, y: 50 } }, { prefab: "rock", pos: { x: 10, y: 10 } }],
  systems: [
    { use: "switchAt", with: { tag: "boss", at: 3, name: "angry" } },
    { use: "switchAt", with: { tag: "rock", at: 2, name: "falling" } },
  ],
});

const modeOf = (s: ReturnType<typeof createState>, i: number) => entities(s)[i].components.mode;

test("mode: 프리팹의 처음 상태에서 매 틱 ticks+1, setMode 로 바꾸면 ticks=0 부터·mode 이벤트, 같은 이름이면 그대로", () => {
  const d = def();
  assert.deepEqual(validateDef(d, systems), []);
  let s = createState(d, 1);
  assert.deepEqual(modeOf(s, 0), { name: "calm", ticks: 0 });
  const seen: string[] = [];
  for (let i = 0; i < 6; i++) {
    s = step(d, systems, s, []);
    seen.push(...s.events.filter((e) => e.type === "mode").map((e) => `${s.tick - 1}:${e.a}`));
  }
  // boss(#1): 틱 0~2 calm (ticks 1,2,3), 틱 3 에 angry → 그 틱 끝 1, 틱 5 끝 3. 이벤트는 바꾼 틱 한 번만
  assert.deepEqual(modeOf(s, 0), { name: "angry", ticks: 3 });
  // rock(#2): mode 가 없던 엔티티에도 붙는다
  assert.deepEqual(modeOf(s, 1), { name: "falling", ticks: 4 });
  assert.deepEqual(seen, ["2:2", "3:1"]);
});
