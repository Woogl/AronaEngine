// 코드 이름 규칙 검사 (`npm run naming`, CI): 파일은 케밥, 타입은 PascalCase, 함수·변수는 camelCase, 모듈 최상위 상수만 UPPER_SNAKE.
// game.json 데이터 이름(snake_case 등)은 validateDef 가 검사한다 (npm test·sim). 규칙 원본: docs/rules/engine.md "이름".
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { GAME_ROOTS } from "../engine/test/game-dirs.ts";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { codeOnly } from "./lint.ts";
import { NAME_RULES, paramNameErrors } from "../engine/sim/validate.ts";
import { allSystems } from "./modules.ts";

const PASCAL = /^[A-Z][a-zA-Z0-9]*$/;
const UPPER_SNAKE = /^[A-Z][A-Z0-9]*(_[A-Z0-9]+)*$/;
const CAMEL = NAME_RULES.camel.re;
/** 소스 파일 이름: 소문자 케밥, 테스트는 .test */
const FILE_NAME = /^[a-z0-9]+(-[a-z0-9]+)*(\.test)?\.(ts|mjs)$/;

/** 한 파일의 선언 이름 위반 (주석·문자열 안은 무시) */
export function namingErrors(file: string, src: string): string[] {
  const errs: string[] = [];
  const code = codeOnly(src);
  const lineOf = (i: number) => code.slice(0, i).split("\n").length;
  const bad = (i: number, name: string, rule: string) => errs.push(`${file}:${lineOf(i)}: "${name}" 은 ${rule}`);
  // 타입·인터페이스·클래스·enum → PascalCase
  for (const m of code.matchAll(/(?<![\w$.])(?:(type)\s+([\w$]+)\s*[<=]|(?:interface|class|enum)\s+([\w$]+))/g)) {
    const name = m[2] ?? m[3];
    if (!PASCAL.test(name)) bad(m.index, name, "PascalCase 타입 이름이어야 함 (예: GameDef)");
  }
  // 함수 → camelCase
  for (const m of code.matchAll(/(?<![\w$.])function\s*\*?\s*([\w$]+)/g)) {
    if (!CAMEL.test(m[1])) bad(m.index, m[1], "camelCase 함수 이름이어야 함 (예: moveAndCollide)");
  }
  // 변수 (const 타입 매개변수 <const T> 제외): 모듈 최상위 const 만 UPPER_SNAKE 허용 (고정 표·한계값·정규식), 나머지는 camelCase. 구조 분해는 건너뜀
  for (const m of code.matchAll(/(^|(?<![\w$.]|[<,]\s*))(export\s+)?(declare\s+)?(const|let|var)\s+([\w$]+)/gm)) {
    const name = m[5];
    const topConst = m[4] === "const" && (m.index === 0 || code[m.index - 1] === "\n");
    if (CAMEL.test(name) || (topConst && UPPER_SNAKE.test(name))) continue;
    bad(m.index, name, topConst ? "camelCase 또는 (고정 상수면) UPPER_SNAKE 여야 함" : "camelCase 여야 함 (UPPER_SNAKE 는 모듈 최상위 const 만)");
  }
  return errs;
}

/** 파일 이름 위반 */
export function fileNameError(path: string): string | undefined {
  return FILE_NAME.test(basename(path)) ? undefined : `${path}: 파일 이름은 소문자 케밥 (예: render-canvas.ts, 테스트는 <대상>.test.ts)`;
}

function* sourceFiles(dir: string): Generator<string> {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f).replaceAll("\\", "/");
    if (statSync(p).isDirectory()) yield* sourceFiles(p);
    else if (/\.(ts|mjs)$/.test(p)) yield p;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const errs: string[] = [];
  for (const dir of ["engine", "modules", "tools", ...GAME_ROOTS].filter((d) => existsSync(d))) {
    for (const f of sourceFiles(dir)) {
      // 게임 폴더(games/·community/)의 파일 이름은 npm run layout 이 정한다 (index.ts, <id>.test.ts …)
      const fe = (GAME_ROOTS as readonly string[]).includes(dir) ? undefined : fileNameError(f);
      if (fe) errs.push(fe);
      errs.push(...namingErrors(f, readFileSync(f, "utf8")));
    }
  }
  errs.push(...paramNameErrors(allSystems)); // 빌트인·모든 기능 모듈 (게임 시스템 파라미터 이름은 자유)
  if (errs.length) {
    console.error(`이름 규칙 오류 ${errs.length}개 (docs/rules/engine.md "이름"):\n` + errs.map((e) => `  - ${e}`).join("\n"));
    process.exit(1);
  }
  console.log("이름 규칙 OK");
}
