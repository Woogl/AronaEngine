// 의존 방향 검사 테스트: 저장소가 규칙을 지키고, 규칙 위반을 잡는다.
import assert from "node:assert/strict";
import { test } from "node:test";
import { codeOnly } from "./lint.ts";
import { BYPASS, checkDeps, importsOf, violation } from "./deps.ts";

test("저장소가 의존 방향 규칙을 지킨다", () => {
  assert.deepEqual(checkDeps(), []);
});

test("import 문을 찾는다 (여러 줄·type·재수출·동적)", () => {
  const src = 'import {\n  a,\n  b,\n} from "./x.ts";\nimport type { T } from "./t.ts";\nexport { c } from "./c.ts";\nimport "./side.ts";\nconst y = Array.from(z);\nawait import("./d.ts");\n';
  assert.deepEqual(importsOf(src).sort(), ["./c.ts", "./d.ts", "./side.ts", "./t.ts", "./x.ts"]);
  assert.deepEqual(importsOf('import a from "./a.ts"; import b from "./b.ts";\n/* x */ import c from "./c.ts";\nexport * from "./e.ts";').sort(), ["./a.ts", "./b.ts", "./c.ts", "./e.ts"]);
});

test("규칙 위반을 잡는다", () => {
  assert.match(violation("src/engine/world.ts", "./render-canvas.ts") ?? "", /sim 층이 browser 층/);
  assert.equal(violation("src/engine/browser.ts", "./world.ts"), undefined);
  assert.match(violation("src/engine/world.ts", "./contract.ts") ?? "", /sim 은 sim 만/);
  assert.match(violation("src/engine/world.ts", "./render-canvas.js") ?? "", /ENGINE 표에 없는/);
  assert.match(violation("games/a/bots.ts", "../../src/engine/contract.ts") ?? "", /공개 API 가 아니다/);
  assert.equal(violation("games/a/a.test.ts", "../../src/engine/contract.ts"), undefined);
  assert.match(violation("src/engine/new.ts", "./types.ts") ?? "", /ENGINE 표에 없다/);
  assert.match(violation("src/engine/world.ts", "node:fs") ?? "", /test 층만/);
  assert.equal(violation("src/engine/world.test.ts", "node:fs"), undefined);
  assert.match(violation("src/engine/world.ts", "../../games/dodge/index.ts") ?? "", /src\/engine 밖/);
  assert.match(violation("src/engine/world.ts", "esbuild") ?? "", /npm 패키지/);
  assert.match(violation("games/a/bots.ts", "../b/bots.ts") ?? "", /다른 게임/);
  assert.match(violation("games/a/bots.ts", "../../src/engine/world.ts") ?? "", /공개 API 가 아니다/);
  assert.match(violation("games/a/systems.ts", "../../src/engine/browser.ts") ?? "", /공개 API 가 아니다/);
  assert.equal(violation("games/a/main.ts", "../../src/engine/browser.ts"), undefined);
  assert.match(violation("games/a/bots.ts", "../../tools/sim.ts") ?? "", /엔진\(src\/engine\) 외에/);
  assert.equal(violation("tools/sim.ts", "../src/engine/world.ts"), undefined);
});

test("엔진 우회 호출을 잡는다 (주석·문자열·속성 이름은 무시)", () => {
  const hit = (src: string) => BYPASS.exec(codeOnly(src))?.[1];
  for (const s of ["Math.random()", "Date.now()", "new Date()", "performance.now()", "setTimeout(f, 1)", "setInterval(f)", "queueMicrotask(f)", "crypto.getRandomValues(a)", "globalThis.x", "process.env.X", "Math\n  .random()", "Math[k]()", "const { random } = Math;"])
    assert.ok(hit(s), s);
  assert.equal(hit('// Math.random\nconst s = "setTimeout"; o.performance = 1; const Dates = 2; ctx.rng.next(); Math.floor(1);'), undefined);
  assert.equal(hit("const o = { performance: 1, process: 2 }; type T = { Date?: number };"), undefined);
});
