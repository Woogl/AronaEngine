// 의존 방향 검사 테스트: 저장소가 규칙을 지키고, 규칙 위반을 잡는다.
import assert from "node:assert/strict";
import { test } from "node:test";
import { codeOnly } from "./lint.ts";
import { BYPASS, COMMUNITY_BANNED, COMMUNITY_BANNED_KEYS, NONDET_MATH, checkDeps, importsOf, isViewFile, layerOf, violation } from "./deps.ts";

test("저장소가 의존 방향 규칙을 지킨다", () => {
  assert.deepEqual(checkDeps(), []);
});

test("import 문을 찾는다 (여러 줄·type·재수출·동적)", () => {
  const src = 'import {\n  a,\n  b,\n} from "./x.ts";\nimport type { T } from "./t.ts";\nexport { c } from "./c.ts";\nimport "./side.ts";\nconst y = Array.from(z);\nawait import("./d.ts");\n';
  assert.deepEqual(importsOf(src).sort(), ["./c.ts", "./d.ts", "./side.ts", "./t.ts", "./x.ts"]);
  assert.deepEqual(importsOf('import a from "./a.ts"; import b from "./b.ts";\n/* x */ import c from "./c.ts";\nexport * from "./e.ts";').sort(), ["./a.ts", "./b.ts", "./c.ts", "./e.ts"]);
});

test("규칙 위반을 잡는다 (층은 폴더로)", () => {
  assert.equal(layerOf("engine/sim/world.ts"), "sim");
  assert.equal(layerOf("engine/browser/input.ts"), "browser");
  assert.equal(layerOf("engine/sim/world.test.ts"), "test");
  assert.equal(layerOf("engine/world.ts"), undefined);
  assert.equal(layerOf("engine/sim/deep/x.ts"), undefined);
  assert.match(violation("engine/sim/world.ts", "../browser/render-webgpu.ts") ?? "", /sim 층이 browser 층/);
  assert.equal(violation("engine/browser/browser.ts", "../sim/world.ts"), undefined);
  assert.match(violation("engine/sim/world.ts", "../test/contract.ts") ?? "", /sim 은 sim 만/);
  assert.match(violation("engine/browser/fx.ts", "../test/contract.ts") ?? "", /browser 층이 test 층/);
  assert.match(violation("engine/sim/world.ts", "../world.ts") ?? "", /층 폴더 밖/);
  assert.match(violation("engine/new.ts", "./sim/types.ts") ?? "", /바로 아래 \(폴더가 곧 층\)/);
  assert.match(violation("games/sample/a/bots.ts", "../../../engine/test/contract.ts") ?? "", /공개 API 가 아니다/);
  assert.equal(violation("games/sample/a/a.test.ts", "../../../engine/test/contract.ts"), undefined);
  // 게임 그리기 view.ts: main.ts·테스트만 import 하고, 그리기 명령(sim/draw.ts)을 쓸 수 있다
  assert.equal(violation("games/sample/a/main.ts", "./view.ts"), undefined);
  assert.equal(violation("games/sample/a/a.test.ts", "./view.ts"), undefined);
  assert.match(violation("games/sample/a/systems.ts", "./view.ts") ?? "", /main\.ts 와 테스트만/);
  assert.match(violation("games/sample/a/helpers.ts", "./view.ts") ?? "", /main\.ts 와 테스트만/);
  assert.match(violation("games/sample/a/systems.ts", "./view.js") ?? "", /main\.ts 와 테스트만/);
  assert.equal(violation("games/sample/a/view.ts", "../../../engine/sim/draw.ts"), undefined);
  assert.match(violation("games/sample/a/systems.ts", "../../../engine/sim/draw.ts") ?? "", /공개 API 가 아니다/);
  assert.ok(isViewFile("games/community/a/view.ts") && !isViewFile("games/sample/a/views.ts") && !isViewFile("engine/sim/view.ts"));
  assert.match(violation("engine/sim/world.ts", "node:fs") ?? "", /test 층만/);
  assert.equal(violation("engine/sim/world.test.ts", "node:fs"), undefined);
  assert.match(violation("engine/sim/world.ts", "../../games/sample/last-lantern/index.ts") ?? "", /engine 밖/);
  assert.match(violation("engine/sim/world.ts", "esbuild") ?? "", /npm 패키지/);
  // 모듈의 npm 패키지는 MODULE_PACKAGES 에 적힌 그 모듈·그 패키지만
  assert.equal(violation("engine/modules/rigid/index.ts", "@dimforge/rapier2d-deterministic-compat"), undefined);
  assert.match(violation("engine/modules/jump/index.ts", "@dimforge/rapier2d-deterministic-compat") ?? "", /npm 패키지/);
  assert.match(violation("engine/modules/rigid/index.ts", "esbuild") ?? "", /npm 패키지/);
  assert.match(violation("games/sample/a/systems.ts", "@dimforge/rapier2d-deterministic-compat") ?? "", /npm 패키지/);
  assert.match(violation("games/sample/a/bots.ts", "../b/bots.ts") ?? "", /다른 게임/);
  // 로컬 전용 게임(games/local)도 같은 규칙: 자기 폴더·엔진 공개 API 만, 다른 뿌리의 게임과 서로 import 하지 않는다
  assert.equal(violation("games/local/a/systems.ts", "./components.gen.ts"), undefined);
  assert.match(violation("games/local/a/bots.ts", "../../../engine/sim/world.ts") ?? "", /공개 API 가 아니다/);
  assert.match(violation("games/local/a/bots.ts", "../../sample/b/bots.ts") ?? "", /다른 게임/);
  assert.match(violation("games/sample/a/bots.ts", "../../local/b/bots.ts") ?? "", /다른 게임/);
  assert.match(violation("games/sample/a/bots.ts", "../../../engine/sim/world.ts") ?? "", /공개 API 가 아니다/);
  assert.match(violation("games/sample/a/systems.ts", "../../../engine/browser/browser.ts") ?? "", /공개 API 가 아니다/);
  assert.equal(violation("games/sample/a/main.ts", "../../../engine/browser/browser.ts"), undefined);
  assert.match(violation("games/sample/a/bots.ts", "../../../tools/sim.ts") ?? "", /엔진\(engine\) 외에/);
  assert.match(violation("games/community/a/bots.ts", "../../sample/b/bots.ts") ?? "", /다른 게임/);
  assert.match(violation("games/community/a/bots.ts", "../../../engine/sim/world.ts") ?? "", /공개 API 가 아니다/);
  assert.equal(violation("games/community/a/a.test.ts", "node:assert/strict"), undefined);
  assert.match(violation("games/community/a/a.test.ts", "node:fs") ?? "", /node:test·node:assert/);
  assert.match(violation("games/community/a/a.test.ts", "node:child_process") ?? "", /node:test·node:assert/);
  assert.equal(violation("tools/sim.ts", "../engine/sim/world.ts"), undefined);
});

test("엔진 우회 호출을 잡는다 (주석·문자열·속성 이름은 무시)", () => {
  const hit = (src: string) => BYPASS.exec(codeOnly(src))?.[1];
  for (const s of ["Math.random()", "Date.now()", "new Date()", "performance.now()", "setTimeout(f, 1)", "setInterval(f)", "queueMicrotask(f)", "crypto.getRandomValues(a)", "globalThis.x", "process.env.X", "Math\n  .random()", "Math[k]()", "Math?.random()", "const { random } = Math;"])
    assert.ok(hit(s), s);
  assert.equal(hit('// Math.random\nconst s = "setTimeout"; o.performance = 1; const Dates = 2; ctx.rng.next(); Math.floor(1);'), undefined);
  assert.equal(hit("const o = { performance: 1, process: 2 }; type T = { Date?: number };"), undefined);
  assert.ok(hit("n++ / 1 + (globalThis.x ? 1 : 0) / 1;"), "++ 뒤의 / 는 나눗셈 (정규식으로 읽어 코드를 지우지 않는다)");
  assert.ok(hit("n-- / 2 + Date.now() / 2;"));
});

test("엔진마다 결과가 다른 Math 함수와 ** 를 잡는다 (sqrt·floor·상수·주석은 괜찮다)", () => {
  const hit = (src: string) => NONDET_MATH.exec(codeOnly(src))?.[1];
  for (const s of ["Math.sin(a)", "Math.cos(a)", "Math.atan2(y, x)", "Math.exp(x)", "Math.pow(2, x)", "Math.hypot(x, y)", "Math . log(x)", "Math?.sin(a)", "x ** 2", "x **= 2"]) assert.ok(hit(s), s);
  assert.equal(hit('// Math.sin\nconst s = "Math.cos"; Math.sqrt(x * x); Math.floor(Math.PI * Math.SQRT1_2); Math.round(x); o.sin(1); /** x ** 2 */'), undefined);
});

test("기능 모듈: 엔진 공개 API 만 쓰고, 다른 모듈·게임을 모르며, 엔진은 모듈을 모른다. 게임은 모듈을 import 하지 않고 조립 생성물 systems.gen.ts 만 모듈의 index.ts 를", () => {
  assert.equal(violation("engine/modules/patrol/index.ts", "../../sim/ecs.ts"), undefined);
  assert.equal(violation("engine/modules/patrol/index.ts", "./helper.ts"), undefined);
  assert.match(violation("engine/modules/patrol/index.ts", "../stomp/index.ts") ?? "", /모듈끼리/);
  assert.match(violation("engine/modules/patrol/index.ts", "../../../games/sample/last-lantern/systems.ts") ?? "", /엔진\(engine\)만/);
  assert.match(violation("engine/modules/patrol/index.ts", "../../sim/world.ts") ?? "", /공개 API 가 아니다/);
  assert.equal(violation("engine/modules/patrol/patrol.test.ts", "../../sim/world.ts"), undefined);
  assert.match(violation("engine/modules/patrol/index.ts", "node:fs") ?? "", /node:/);
  assert.match(violation("engine/sim/systems.ts", "../modules/patrol/index.ts") ?? "", /기능 모듈\(engine\/modules\/\)을 모른다/);
  assert.match(violation("engine/browser/browser.ts", "../modules/rigid/index.ts") ?? "", /기능 모듈\(engine\/modules\/\)을 모른다/);
  assert.match(violation("engine/test/contract.ts", "../modules/patrol/index.ts") ?? "", /기능 모듈\(engine\/modules\/\)을 모른다/);
  assert.match(violation("engine/sim/world.test.ts", "../modules/patrol/index.ts") ?? "", /기능 모듈\(engine\/modules\/\)을 모른다/);
  assert.equal(violation("games/sample/last-lantern/systems.gen.ts", "../../../engine/modules/spawner/index.ts"), undefined);
  assert.match(violation("games/sample/last-lantern/systems.gen.ts", "../../../engine/modules/spawner/other.ts") ?? "", /use 로 켜면/);
  assert.match(violation("games/sample/last-lantern/systems.ts", "../../../engine/modules/spawner/index.ts") ?? "", /use 로 켜면/);
  assert.match(violation("games/sample/last-lantern/bots.ts", "../../../engine/modules/spawner/index.ts") ?? "", /use 로 켜면/);
});

test("커뮤니티 게임 코드: 동적 코드·전역 객체·네트워크·페이지 이동으로 가는 이름을 잡고, 같은 글자의 속성·객체 키는 둔다", () => {
  const bad = ["eval(s)", "new Function(s)", "const g = (function () { return this; })()", "f(a, self)", "x ? top : y", "const parent = p", "({ opener })", "o.constructor", "x.prototype", "s.location", "fetchIt = import(\"./x.ts\")", "with (o) {}", "open(u)", "new Image()", "import.meta.url", "d.ownerDocument"];
  for (const c of bad) assert.ok(COMMUNITY_BANNED.test(c), c);
  const good = ["const a = { top: 1, parent: 2 }", "o.parent.x", "type T = { self: number }", "s.with(1)", "import { x } from \"./x.ts\"", "const opened = 1", "ctx.events(\"hit\")"];
  for (const c of good) assert.ok(!COMMUNITY_BANNED.test(c), c);
  assert.ok(COMMUNITY_BANNED_KEYS.test(`o["constructor"]`));
  assert.ok(!COMMUNITY_BANNED_KEYS.test(`o["top"]`));
});
