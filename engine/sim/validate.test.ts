// engine/sim/validate.ts: game.json 제목은 한 줄 40자, 설명은 한 줄 120자까지 (게임 목록 카드가 넘치지 않게).
import assert from "node:assert/strict";
import { test } from "node:test";
import { builtinSystems } from "./systems.ts";
import type { GameDef } from "./types.ts";
import { validateDef } from "./validate.ts";

const def = (title: string, description: string): GameDef => ({
  id: "g",
  title,
  description,
  tickRate: 60,
  world: { width: 100, height: 100, background: "#000" },
  actions: {},
  vars: {},
  components: {},
  prefabs: {},
  initial: [],
  systems: [],
});
const lengthErrs = (title: string, description: string) => validateDef(def(title, description), builtinSystems).filter((e) => /^(title|description):/.test(e));

test("제목 40자·설명 120자까지는 통과한다 (한글도 한 글자)", () => {
  assert.deepEqual(lengthErrs("가".repeat(40), "나".repeat(120)), []);
});

test("길거나 여러 줄인 제목·설명은 막는다", () => {
  assert.deepEqual(lengthErrs("가".repeat(41), "나".repeat(121)), ["title: 한 줄 40자 이하 (지금 41자)", "description: 한 줄 120자 이하 (지금 121자)"]);
  assert.equal(lengthErrs("두\n줄", "설명").length, 1);
  assert.equal(lengthErrs("제목", "두\n줄").length, 1);
  assert.equal(lengthErrs("두\r줄", "설명").length, 1);
});
