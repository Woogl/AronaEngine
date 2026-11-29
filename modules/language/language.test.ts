// language 모듈 테스트: 이벤트마다 다음 언어로 돌고, locale 이 없는 게임은 실행 전에 거부한다
import assert from "node:assert/strict";
import { test } from "node:test";
import { emits, system } from "../../engine/sim/params.ts";
import { builtinSystems } from "../../engine/sim/systems.ts";
import type { GameDef } from "../../engine/sim/types.ts";
import { validateDef } from "../../engine/sim/validate.ts";
import { createState, step } from "../../engine/sim/world.ts";
import { systems as mod } from "./index.ts";

/** 액션 next 를 누른 틱마다 lang 이벤트를 낸다 (언어 버튼 대신) */
const press = system({ event: emits() }, "next 액션마다 event", (ctx, p) => void (ctx.input.has("next") && ctx.emit(p.event)));
const systems = { ...builtinSystems, ...mod, press };
const def: GameDef = {
  id: "g",
  title: "g",
  description: "g",
  tickRate: 60,
  world: { width: 100, height: 100, background: "#000" },
  actions: { next: { keys: ["l"] } },
  vars: { lang: "ko" },
  locale: { langs: ["ko", "en", "ja"], var: "lang", strings: { hi: ["안녕", "hi", "やあ"] } },
  components: {},
  prefabs: {},
  initial: [],
  systems: [{ use: "press", with: { event: "lang" } }, { use: "language", with: { on: "lang" } }],
};

test("language: 이벤트마다 locale.langs 의 다음 언어로, 마지막 다음은 처음", () => {
  assert.deepEqual(validateDef(def, systems), []);
  let s = createState(def, 1);
  const seen: unknown[] = [];
  for (const input of [["next"], [], ["next"], ["next"], ["next"]]) {
    s = step(def, systems, s, input);
    seen.push(s.vars.lang);
  }
  assert.deepEqual(seen, ["en", "en", "ja", "ko", "en"]);
});

test("language: locale 이 없는 게임에서는 쓸 수 없다", () => {
  const errors = validateDef({ ...def, locale: undefined }, systems);
  assert.ok(errors.some((e) => e.includes("locale 이 있는 게임에서만")), errors.join("\n"));
});
