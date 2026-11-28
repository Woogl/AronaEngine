// 타입이 막아야 하는 것을 정말 막는지: 시스템이 저장소 구조를 직접 바꾸면 컴파일 오류 (명령 버퍼로만 생성·삭제).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";

const engine = resolve("engine").replaceAll("\\", "/");
const tsc = resolve("node_modules/typescript/bin/tsc");

/** 코드 조각을 엔진 타입과 함께 타입 검사해 오류 줄을 돌려준다 */
function typeErrors(body: string): string[] {
  const dir = mkdtempSync(join(tmpdir(), "nolda-types-"));
  try {
    const file = join(dir, "fixture.ts");
    writeFileSync(file, `import { system } from "${engine}/sim/params.ts";\nimport { core } from "${engine}/sim/ecs.ts";\nexport const s = system({}, "", (ctx) => {\n${body}\n});\n`);
    try {
      execFileSync(process.execPath, [tsc, "--ignoreConfig", "--noEmit", "--strict", "--skipLibCheck", "--allowImportingTsExtensions", "--module", "nodenext", "--moduleResolution", "nodenext", "--target", "es2022", "--lib", "es2022,dom", "--types", "node", file], { encoding: "utf8" });
      return [];
    } catch (e) {
      return String((e as { stdout?: string }).stdout ?? e).split("\n").filter((l) => l.includes("error TS"));
    }
  } finally {
    rmSync(dir, { recursive: true });
  }
}

test("명령 버퍼 강제: 열 값 쓰기는 되고, 행·테이블 구조를 직접 바꾸면 타입 오류", () => {
  assert.deepEqual(typeErrors(`for (const t of ctx.tables("a")) { const c = core(t); for (let r = 0; r < t.ids.length; r++) c.x[r] += 1; }`), []);
  for (const bad of [
    `ctx.tables("a")[0].ids.push(1);`,
    `core(ctx.tables("a")[0]).x.push(1);`,
    `core(ctx.tables("a")[0]).x = [];`,
    `ctx.tables("a")[0].cols.x.length = 0;`,
    `(ctx.state.ecs.tables).length = 0;`,
  ]) {
    const errs = typeErrors(bad);
    // 엉뚱한 오류(경로 등)가 아니라 "없는 속성"·"읽기 전용" 오류여야 한다
    assert.ok(errs.length > 0 && errs.every((e) => /TS2339|TS2540/.test(e)), `막혀야 한다: ${bad}\n${errs.join("\n")}`);
  }
});
