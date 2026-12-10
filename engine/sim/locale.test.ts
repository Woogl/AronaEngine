// 다국어 글: locale 문자열 테이블, HUD 의 {@키}, 검증.
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildFrame } from "./draw.ts";
import { renderText } from "./locale.ts";
import { system } from "./params.ts";
import { builtinSystems } from "./systems.ts";
import { defWarnings, validateDef } from "./validate.ts";
import { createState, hashState, step } from "./world.ts";
import type { GameDef, State, SystemRegistry } from "./types.ts";

const systems: SystemRegistry = {
  ...builtinSystems,
  nextLang: system({}, "테스트: lang 을 누르면 다음 언어로", (ctx) => {
    if (ctx.pressed.has("lang")) ctx.game.vars.lang = ctx.game.vars.lang === "ko" ? "en" : "ko";
  }),
};

const base = (): GameDef => ({
  id: "t",
  title: "t",
  description: "t",
  tickRate: 10,
  world: { width: 100, height: 100, background: "#000" },
  actions: { lang: { keys: ["l"] } },
  vars: { lang: "ko", coins: 3.7 },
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
  assert.equal(s.vars.lang, "en");
  assert.deepEqual(texts(d, s), ["Arona Run", "3 coins / 3"]);
});

test("다국어: 저장된 언어로 시작하고, langs 에 없는 코드면 첫 언어. 저장 값의 타입이 다르면 버린다", () => {
  const d = base();
  assert.deepEqual(texts(d, createState(d, 1, { lang: "en" })), ["Arona Run", "3 coins / 3"]);
  assert.deepEqual(texts(d, createState(d, 1, { lang: 1 })), ["아로나 런", "코인 3개 / 3"], "옛 저장 값(번호)은 버리고 처음 값으로");
  assert.equal(renderText(d, { vars: { lang: "fr", coins: 1 }, players: [] }, "{@title}"), "아로나 런");
  assert.equal(renderText(d, { vars: { lang: 1, coins: 1 }, players: [] }, "{@title}"), "아로나 런");
  assert.equal(renderText(d, { vars: { lang: "toString", coins: 1 }, players: [] }, "{@title}{@toString}"), "아로나 런");
  d.locale!.strings.money = ["$& $1 {coins}", "$$"];
  assert.equal(renderText(d, { vars: { lang: "ko", coins: 2 }, players: [] }, "{@money}"), "$& $1 2", "문자열의 $ 는 그대로");
  assert.equal(renderText(d, { vars: { lang: "ko", coins: 2, who: "elder", on: true }, players: [] }, "{who} {on} {coins}"), "elder true 2", "문자열·참거짓 변수는 그대로");
  assert.equal(renderText({ ...d, locale: undefined }, { vars: { coins: 2 }, players: [] }, "x{coins}"), "x2", "locale 없는 게임의 글은 그대로");
});

test("다국어: 언어는 State 의 문자열 변수라 해시에 들어간다 (리플레이가 같은 화면을 재현)", () => {
  const d = base();
  assert.notEqual(hashState(createState(d, 1)), hashState(createState(d, 1, { lang: "en" })));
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
  const odd = base();
  odd.vars.lang = "fr";
  odd.locale!.langs = ["ko", " "];
  odd.scenes = { a: { vars: { lang: "en" } } };
  odd.startScene = "a";
  odd.hud = [{ text: "{@ti-tle} {@title", x: 0, y: 0 }];
  const more = validateDef(odd, systems).join("\n");
  assert.match(more, /locale\.langs: 서로 다른 언어 코드/);
  assert.match(more, /locale\.var: vars\.lang 의 값은 langs 의 언어 코드 \(ko· \) \("fr"\)/);
  const num = base();
  num.vars.lang = 0;
  assert.match(validateDef(num, systems).join("\n"), /locale\.var: vars\.lang 의 값은 langs 의 언어 코드/, "번호는 받지 않는다");
  assert.match(more, /scenes\.a\.vars: 언어 변수 "lang" 는 씬이 덮어쓰지 않는다/);
  assert.match(more, /hud: 잘못 쓴 문자열 참조/);
  const proto = base();
  proto.locale!.var = "constructor";
  assert.match(validateDef(proto, systems).join("\n"), /locale\.var: vars 에 없는 변수 "constructor"/);
  const shapes: unknown[] = ["x", [], 3, {}, { langs: "ko", var: 1, strings: [1] }, { langs: ["ko"], var: "lang", strings: { a: "x", b: null } }];
  for (const bad of shapes) assert.ok(validateDef({ ...base(), locale: bad as GameDef["locale"] }, systems).length > 0, "모양이 틀린 locale 은 던지지 않고 오류로 보고");
  const none = base();
  delete none.locale;
  assert.match(validateDef(none, systems).join("\n"), /hud: locale\.strings 에 없는 문자열 \{@title\}/);
});

test("장치별 글: {@키} 는 지금 입력 장치(keys·touch·pad)의 글, 빠진 장치는 keys 의 글. 장치는 State 가 아니라 그리기 옵션이다", () => {
  const d = base();
  d.locale!.strings.start = { keys: ["Space 로 시작", "Press Space"], touch: ["탭해서 시작", "Tap to start"] };
  assert.deepEqual(validateDef(d, systems), []);
  const s = createState(d, 1);
  assert.equal(renderText(d, s, "{@start}"), "Space 로 시작", "기본은 keys");
  assert.equal(renderText(d, s, "{@start}", "touch"), "탭해서 시작");
  assert.equal(renderText(d, s, "{@start}", "pad"), "Space 로 시작", "pad 글이 없으면 keys 의 글");
  d.hud = [{ text: "{@start}", x: 0, y: 0 }];
  const shown = (device?: "keys" | "touch" | "pad") => buildFrame(d, s, { device }).cmds.flatMap((c) => (c.k === "text" ? [c.text] : []));
  assert.deepEqual(shown("touch"), ["탭해서 시작"]);
  assert.deepEqual(shown(), ["Space 로 시작"]);
});

test("언어가 하나인 locale: langs·var 없이 글을 문자열 하나로 적는다 (장치별 글도)", () => {
  const d = base();
  d.locale = { strings: { start: { keys: "Space · 클릭으로 시작", touch: "탭해서 시작", pad: "A 로 시작" }, title: "아로나 런", coins: "코인 {coins}" } };
  assert.deepEqual(validateDef(d, systems), []);
  const s = createState(d, 1);
  assert.equal(renderText(d, s, "{@title}: {@start}", "pad"), "아로나 런: A 로 시작");
  assert.equal(renderText(d, s, "{@start}", "touch"), "탭해서 시작");
  d.locale = { strings: { a: ["배열"], b: { touch: "x" } as never, c: { keys: "k", mouse: "m" } as never, e: "" } };
  const errs = validateDef(d, systems).join("\n");
  assert.match(errs, /locale\.strings\.a: 언어가 하나\(langs 없음\)면 글은 빈 글이 아닌 문자열 하나/);
  assert.match(errs, /locale\.strings\.b: 장치별 글은 keys/);
  assert.match(errs, /locale\.strings\.c\.mouse: 입력 장치는 keys·touch·pad/);
  assert.match(errs, /locale\.strings\.e: 언어가 하나/);
  d.locale = { langs: ["ko"], strings: {} } as never;
  assert.match(validateDef(d, systems).join("\n"), /locale: langs 와 var 는 함께/);
});

test("변수 값이 {@키} 면 (게임 TS 가 고른 안내) 그 문자열도 지금 장치·언어로 바꾼다 (한 번만)", () => {
  const d = base();
  d.locale!.strings.tip = { keys: ["Z 로 점프 {coins}", "Z to jump"], touch: ["점프 버튼 {coins}", "Jump button"] };
  const s = { vars: { lang: "ko", coins: 2, hint: "{@tip}", loop: "{hint}" }, players: [] };
  assert.equal(renderText(d, s, "> {hint}", "touch"), "> 점프 버튼 2");
  assert.equal(renderText(d, s, "> {hint}"), "> Z 로 점프 2");
  assert.equal(renderText(d, s, "{loop}"), "{hint}", "변수 속 변수는 더 풀지 않는다");
});

test("조작 안내: 화면 글에 박힌 키 이름은 경고 (오류 아님), 장치별 글의 keys 는 경고도 없다", () => {
  const d = base();
  d.locale!.strings.jump = { keys: ["Space 로 점프", "Space to jump"], touch: ["점프 버튼", "Jump button"] };
  d.locale!.strings.roll = ["Shift 구르기", "Shift to roll"];
  d.locale!.strings.padHint = { keys: ["Z키로 쏘기", "Z key fires"], pad: ["방향키로 움직인다", "Arrows move"] };
  d.locale!.strings.fine = ["레벨 3 키우기 · Escape 탈출", "Grow to level 3 · Escape"];
  d.hud = [{ text: "WASD 이동 {@jump}", x: 0, y: 0 }];
  assert.deepEqual(validateDef(d, systems).filter((e) => e.includes("키 이름")), []);
  const errs = defWarnings(d, systems).join("\n");
  assert.match(errs, /locale\.strings\.roll: 화면 글에 키 이름 "Shift"/);
  assert.match(errs, /locale\.strings\.padHint\.pad: 화면 글에 키 이름 "방향키"/);
  assert.match(errs, /hud: 화면 글에 키 이름 "WASD"/);
  assert.doesNotMatch(errs, /locale\.strings\.(jump|fine)|padHint\.keys/);
});
