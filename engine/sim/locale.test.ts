// 다국어 글: locale 문자열 테이블, HUD 의 {@키}, 검증.
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildFrame } from "./draw.ts";
import { renderText } from "./locale.ts";
import { system } from "./params.ts";
import { builtinSystems } from "./systems.ts";
import { validateDef } from "./validate.ts";
import { createState, hashState, step } from "./world.ts";
import type { GameDef, State, SystemRegistry } from "./types.ts";

const systems: SystemRegistry = {
  ...builtinSystems,
  nextLang: system({}, "테스트: lang 을 누르면 다음 언어로", (ctx) => {
    if (ctx.pressed.has("lang")) ctx.game.vars.lang = (ctx.game.vars.lang + 1) % 2;
  }),
};

const base = (): GameDef => ({
  id: "t",
  title: "t",
  description: "t",
  tickRate: 10,
  world: { width: 100, height: 100, background: "#000" },
  actions: { lang: { keys: ["l"] } },
  vars: { lang: 0, coins: 3.7 },
  save: { vars: ["lang"] },
  locale: { langs: ["ko", "en"], var: "lang", strings: { title: ["아로나 런", "Arona Run"], coins: ["코인 {coins}개", "{coins} coins"] } },
  prefabs: {},
  initial: [],
  systems: [{ use: "nextLang" }],
  hud: [
    { text: "{@title}", x: 0, y: 10 },
    { text: "{@coins} / {coins}", x: 0, y: 20 },
  ],
});
const texts = (d: GameDef, s: State) => buildFrame(d, s).cmds.flatMap((c) => (c.k === "text" ? [c.text] : []));

test("다국어: 정의가 유효하고, HUD 의 {@키} 는 지금 언어의 글 ({변수} 도 채운다)", () => {
  const d = base();
  assert.deepEqual(validateDef(d, systems), []);
  let s = createState(d, 1);
  assert.deepEqual(texts(d, s), ["아로나 런", "코인 3개 / 3"]);
  s = step(d, systems, s, ["lang"]);
  assert.equal(s.vars.lang, 1);
  assert.deepEqual(texts(d, s), ["Arona Run", "3 coins / 3"]);
});

test("다국어: 저장된 언어로 시작하고, 번호가 범위를 벗어나면 첫 언어", () => {
  const d = base();
  assert.deepEqual(texts(d, createState(d, 1, { lang: 1 })), ["Arona Run", "3 coins / 3"]);
  assert.equal(renderText(d, { lang: 9, coins: 1 }, "{@title}"), "아로나 런");
  assert.equal(renderText(d, { lang: -1, coins: 1 }, "{@title}"), "아로나 런");
  assert.equal(renderText({ ...d, locale: undefined }, { coins: 2 }, "x{coins}"), "x2", "locale 없는 게임의 글은 그대로");
});

test("다국어: 언어는 State 의 숫자 변수라 해시에 들어간다 (리플레이가 같은 화면을 재현)", () => {
  const d = base();
  assert.notEqual(hashState(createState(d, 1)), hashState(createState(d, 1, { lang: 1 })));
});

test("다국어 검증: 빠진 번역, 없는 키·변수, 겹친 언어, 이름 규칙", () => {
  const d = base();
  d.locale = { langs: ["ko", "ko"], var: "nope", strings: { title: ["제목"], bad_key: ["a", "b"], nest: ["{@title}", "x"], who: ["{ghost}", "y"], empty: ["", "z"] } };
  d.hud = [{ text: "{@missing}", x: 0, y: 0 }];
  const errs = validateDef(d, systems).join("\n");
  assert.match(errs, /locale\.langs: 서로 다른 언어 코드가 하나 이상 필요/);
  assert.match(errs, /locale\.var: vars 에 없는 변수 "nope"/);
  assert.match(errs, /locale\.strings\.title: 언어마다 글 하나씩 필요 \(langs 2개\)/);
  assert.match(errs, /locale\.strings\.empty: 언어마다 글 하나씩 필요/);
  assert.match(errs, /locale\.strings\.nest: 문자열 안에서 다른 문자열/);
  assert.match(errs, /locale\.strings\.who: 없는 변수 \{ghost\}/);
  assert.match(errs, /hud: locale\.strings 에 없는 문자열 \{@missing\}/);
  assert.match(errs, /locale\.strings\.bad_key: 이름은 camelCase/);
  const none = base();
  delete none.locale;
  assert.match(validateDef(none, systems).join("\n"), /hud: locale\.strings 에 없는 문자열 \{@title\}/);
});
