// 강타입 린트 (`npm run lint`, CI 에서 실행). 의존성 없는 작은 검사기:
//   - 코드에 `any` 타입 금지 (문자열·주석 안의 단어는 무시)
//   - 클래스 상속(class X extends Y) 금지: 정통 ECS 에서 컴포넌트는 데이터, 시스템은 함수
//   - `@ts-ignore`, `@ts-nocheck` 금지 (타입 오류는 고친다. 꼭 필요하면 이유와 함께 @ts-expect-error)
// 대상: src, games, tools 아래 .ts 파일.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** 주석·문자열·정규식 리터럴을 공백으로 바꾼 코드 (줄 번호 유지) */
export function codeOnly(src: string): string {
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
      i = end;
    } else if (c === "/" && n === "*") {
      const j = src.indexOf("*/", i + 2);
      const end = j < 0 ? src.length : j + 2;
      out += blank(src.slice(i, end));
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

export function lintSource(file: string, src: string): string[] {
  const errs: string[] = [];
  src.split("\n").forEach((line, n) => {
    if (/(\/\/|\/\*)\s*@ts-(ignore|nocheck)\b/.test(line)) errs.push(`${file}:${n + 1}: @ts-ignore/@ts-nocheck 금지`);
  });
  codeOnly(src)
    .split("\n")
    .forEach((line, n) => {
      if (/(?<![\w$.])any(?![\w$])/.test(line)) errs.push(`${file}:${n + 1}: any 금지 (unknown 으로 받고 좁히거나 정확한 타입을 쓴다)`);
    });
  // 클래스 상속: 여러 줄·익명 클래스·제네릭 매개변수(<T extends X> 는 상속 아님)까지 전체 코드에서 찾는다
  const code = codeOnly(src);
  const classExtends = /(?<![\w$.])class(?:\s+[\w$]+)?\s*(?:<(?:[^<>]|<(?:[^<>]|<[^<>]*>)*>)*>)?\s*extends\b/g;
  for (const m of code.matchAll(classExtends)) {
    const line = code.slice(0, m.index).split("\n").length;
    errs.push(`${file}:${line}: 클래스 상속 금지 (ECS: 컴포넌트는 데이터, 시스템은 함수. 데이터 기본값은 프리팹 extends)`);
  }
  return errs;
}

function* tsFiles(dir: string): Generator<string> {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) yield* tsFiles(p);
    else if (p.endsWith(".ts")) yield p;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dirs = ["engine", "games", "tools"];
  const errs = dirs.flatMap((d) => [...tsFiles(d)].flatMap((f) => lintSource(f.replaceAll("\\", "/"), readFileSync(f, "utf8"))));
  if (errs.length) {
    console.error(`린트 오류 ${errs.length}개:\n` + errs.map((e) => `  - ${e}`).join("\n"));
    process.exit(1);
  }
  console.log("린트 OK (any 없음)");
}
