// 결정론 가드 테스트: 시뮬레이션 코드에 Math.random·Date·performance 를 쓰지 못하게 막는다.
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

// 결정론 가드: 시뮬레이션 코드에서 비결정적 API 사용 금지 (engine/browser/, 테스트, main.ts 제외)
test("시뮬레이션 코드에 Math.random / Date.now / performance 사용 금지", () => {
  const banned = /Math\.random|Date\.now|new Date|performance\.now/;
  const walk = (d: string): string[] =>
    readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
  const files = [...walk("engine"), ...walk("games")].filter(
    (f) => f.endsWith(".ts") && !f.endsWith(".test.ts") && !f.replaceAll("\\", "/").endsWith("engine/browser/browser.ts") && !f.endsWith("main.ts"),
  );
  const bad = files.filter((f) => banned.test(readFileSync(f, "utf8")));
  assert.deepEqual(bad, []);
});
