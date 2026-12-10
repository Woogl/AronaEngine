// 린트 (`npm run lint`, CI 에서 실행). 의존성 없는 작은 검사기:
//   - 어디서나 (검증을 지킨다): 억제 주석 금지 (타입 검사 @ts-…·eslint·biome·prettier·커버리지 무시 지시어. 오류는 고치지 숨기지 않는다),
//     테스트 건너뛰기 금지 (test.skip/todo/only, { skip }, { todo }, { only }. 실패하는 테스트는 고친다)
//   - 엔진·도구 코드만: `any` 타입 금지 (문자열·주석 안의 단어는 무시), 클래스 상속(class X extends Y) 금지 (정통 ECS: 컴포넌트는 데이터, 시스템은 함수)
//   - 게임 코드(games/)의 `any` 는 경고만 (verify 끝에 보인다), 클래스 상속은 자유
// 대상: engine, games, tools 아래 .ts (억제 주석은 .js/.mjs 도).
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { GAME_ROOTS } from "../engine/test/game-dirs.ts";
import { warn } from "../engine/test/warnings.ts";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** 주석·문자열·정규식 리터럴을 공백으로 바꾼 코드 (줄 번호 유지) */
export function codeOnly(src: string, comments?: [number, number][]): string {
  let out = "";
  let i = 0;
  const stack: number[] = []; // 템플릿 리터럴 안의 ${ } 중첩: 각 단계의 중괄호 깊이
  let prev = ""; // 직전의 의미 있는 문자 (정규식/나눗셈 구분)
  const blank = (s: string) => s.replace(/[^\n]/g, " ");
  const template = () => {
    // i 는 ` 다음 또는 } 다음 (템플릿 본문 시작)
    let j = i;
    while (j < src.length && src[j] !== "`") {
      if (src[j] === "\\") j += 2;
      else if (src[j] === "$" && src[j + 1] === "{") {
        out += blank(src.slice(i, j)) + "${";
        i = j + 2;
        stack.push(0);
        prev = "{";
        return;
      } else j++;
    }
    out += blank(src.slice(i, j)) + "`";
    i = j + 1;
    prev = "`";
  };
  while (i < src.length) {
    const c = src[i];
    const n = src[i + 1];
    if (c === "/" && n === "/") {
      const j = src.indexOf("\n", i);
      const end = j < 0 ? src.length : j;
      out += blank(src.slice(i, end));
      comments?.push([i, end]);
      i = end;
    } else if (c === "/" && n === "*") {
      const j = src.indexOf("*/", i + 2);
      const end = j < 0 ? src.length : j + 2;
      out += blank(src.slice(i, end));
      comments?.push([i, end]);
      i = end;
    } else if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < src.length && src[j] !== c && src[j] !== "\n") j += src[j] === "\\" ? 2 : 1;
      out += c + blank(src.slice(i + 1, j));
      if (src[j] === c) out += c; // 닫히지 않은 따옴표면 줄바꿈을 건너뛰지 않는다 (줄 번호 유지)
      i = src[j] === c ? j + 1 : j;
      prev = c;
    } else if (c === "`") {
      out += "`";
      i++;
      template();
    } else if ((c === "+" || c === "-") && n === c) {
      // ++·-- 뒤의 / 는 나눗셈이다 (x++ / 2). 정규식으로 읽으면 그 사이 코드가 지워져 검사를 피해 간다
      out += c + c;
      i += 2;
      prev = "w";
    } else if (c === "/" && (prev === "" || prev === "kw" || "(,=:[!&|?{};+-*%<>~^".includes(prev))) {
      // 정규식 리터럴
      let j = i + 1;
      let cls = false;
      while (j < src.length && src[j] !== "\n" && (cls || src[j] !== "/")) {
        if (src[j] === "\\") j++;
        else if (src[j] === "[") cls = true;
        else if (src[j] === "]") cls = false;
        j++;
      }
      out += "/" + blank(src.slice(i + 1, j)) + "/";
      i = j + 1;
      prev = "/r";
    } else if (stack.length && c === "}" && stack[stack.length - 1] === 0) {
      stack.pop();
      out += "}";
      i++;
      template();
    } else {
      if (stack.length && c === "{") stack[stack.length - 1]++;
      if (stack.length && c === "}") stack[stack.length - 1]--;
      out += c;
      if (/[\w$]/.test(c)) {
        // 식별자 전체를 읽어 정규식 앞에 올 수 있는 키워드인지 본다
        const word = /[\w$]+/y;
        word.lastIndex = i;
        const m = word.exec(src)![0];
        out += m.slice(1);
        i += m.length;
        prev = /^(return|typeof|case|yield|await|void|delete|in|of|instanceof|new|else|do)$/.test(m) ? "kw" : "w";
        continue;
      }
      if (!/\s/.test(c)) prev = /[)\]]/.test(c) ? "w" : c;
      i++;
    }
  }
  return out;
}

/** 검사를 끄는 지시어. 주석 안 어디서든 잡는다 (줄 앞에 * 가 없는 여러 줄 블록 주석도) */
export const SUPPRESS =
  /(@ts-(?:ignore|nocheck|expect-error)|eslint-(?:disable|enable)|tslint:disable|biome-ignore|deno-lint-ignore|oxlint-disable|prettier-ignore|c8 ignore|istanbul ignore|node:coverage)/;
/** 테스트 건너뛰기 (테스트 파일의 코드 부분에서): test.skip(...), { skip: … }, 실행 중 t.skip()/t.todo() */
const SKIP = /(?<![\w$.])(?:test|it|describe|suite)\.(skip|todo|only)\b|[{,]\s*(skip|todo|only)\s*:|\.(skip|todo)\s*\(/;

/** 주석 내용만 남긴 텍스트 (나머지는 공백, 줄 번호 유지). 지시어는 주석에서만 동작하므로 주석만 본다 */
function commentsOnly(src: string): string {
  const ranges: [number, number][] = [];
  codeOnly(src, ranges);
  let out = src.replace(/[^\n]/g, " ");
  for (const [a, b] of ranges) out = out.slice(0, a) + src.slice(a, b) + out.slice(b);
  return out;
}

/** 억제 지시어 검사 (.js/.mjs 는 이것만) */
export function lintSuppress(file: string, src: string): string[] {
  const errs: string[] = [];
  commentsOnly(src)
    .split("\n")
    .forEach((line, n) => {
      const m = SUPPRESS.exec(line);
      if (m) errs.push(`${file}:${n + 1}: 억제 주석 금지 (${m[1]}): 오류는 고친다. 규칙이 틀렸으면 규칙을 고치는 PR 을 따로 연다`);
    });
  return errs;
}

/** `any` 를 쓴 줄마다 한 문장 (엔진·도구는 오류, 게임은 경고) */
export function anyLines(file: string, src: string): string[] {
  const out: string[] = [];
  codeOnly(src)
    .split("\n")
    .forEach((line, n) => {
      if (/(?<![\w$.])any(?![\w$])/.test(line)) out.push(`${file}:${n + 1}: any 금지 (unknown 으로 받고 좁히거나 정확한 타입을 쓴다)`);
    });
  return out;
}

/** game = 게임 코드: 억제 주석·테스트 건너뛰기만 본다 */
export function lintSource(file: string, src: string, game = false): string[] {
  const errs = lintSuppress(file, src);
  if (file.endsWith(".test.ts")) {
    codeOnly(src)
      .split("\n")
      .forEach((line, n) => {
        const m = SKIP.exec(line);
        if (m) errs.push(`${file}:${n + 1}: 테스트 건너뛰기 금지 (${m[1] ?? m[2] ?? m[3]}): 실패하면 고친다`);
      });
  }
  if (game) return errs;
  errs.push(...anyLines(file, src));
  // 클래스 상속: 여러 줄·익명 클래스·제네릭 매개변수(<T extends X> 는 상속 아님)까지 전체 코드에서 찾는다
  const code = codeOnly(src);
  const classExtends = /(?<![\w$.])class(?:\s+[\w$]+)?\s*(?:<(?:[^<>]|<(?:[^<>]|<[^<>]*>)*>)*>)?\s*extends\b/g;
  for (const m of code.matchAll(classExtends)) {
    const line = code.slice(0, m.index).split("\n").length;
    errs.push(`${file}:${line}: 클래스 상속 금지 (ECS: 컴포넌트는 데이터, 시스템은 함수. 데이터 기본값은 프리팹 extends)`);
  }
  return errs;
}

function* sourceFiles(dir: string): Generator<string> {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) yield* sourceFiles(p);
    else if (/\.[mc]?[jt]s$/.test(p)) yield p;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dirs = ["engine", ...GAME_ROOTS, "tools"].filter((d) => existsSync(d));
  const games = (GAME_ROOTS as readonly string[]).filter((d) => existsSync(d));
  const errs: string[] = [];
  const warnings: string[] = [];
  for (const d of dirs) {
    const game = games.includes(d);
    for (const f of sourceFiles(d)) {
      const name = f.replaceAll("\\", "/");
      const src = readFileSync(f, "utf8");
      if (!/\.[mc]?ts$/.test(name)) errs.push(...lintSuppress(name, src));
      else {
        errs.push(...lintSource(name, src, game));
        if (game) warnings.push(...anyLines(name, src).map((w) => w.replace("any 금지 (", "any (경고, ")));
      }
    }
  }
  warn("lint", warnings);
  if (errs.length) {
    console.error(`린트 오류 ${errs.length}개:\n` + errs.map((e) => `  - ${e}`).join("\n"));
    process.exit(1);
  }
  console.log("린트 OK (억제 주석·테스트 건너뛰기 없음, 엔진·도구 코드에 any·클래스 상속 없음)");
}
