// JSON 정규 포맷 (`npm run format` 이 고치고, `npm run format:check` 가 CI 에서 검사한다).
// 대상: games/·community/ 아래 모든 .json. 규칙은 값만 보고 정해지므로 누가 어떤 편집기로 고쳐도 같은 바이트가 나온다.
//   - 키 순서는 파일에 쓴 순서 그대로 (다시 정렬하지 않는다). 단 "2" 같은 정수 모양 키는 JSON.parse 규칙대로 맨 앞에 오름차순
//   - 객체·배열은 한 줄로 쓴 결과(공백 없는 JSON)가 들여쓰기 포함 WIDTH 글자 안에 들어가면 한 줄, 아니면 원소마다 한 줄
//   - 그림 격자(GRID_KEYS: 스프라이트 pixels, 타일맵 rows)는 짧아도 항상 한 줄에 한 행
//   - 들여쓰기 2칸, LF, 파일 끝 줄바꿈 하나
// 충돌을 풀 때는 내용만 맞추고 `npm run format` 을 다시 돌리면 된다.
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { GAME_ROOTS } from "../engine/test/game-dirs.ts";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const WIDTH = 120;
export const GRID_KEYS = ["pixels", "rows"];

export function formatJson(value: unknown): string {
  return emit(value, "", "") + "\n";
}

function emit(v: unknown, indent: string, prefix: string): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  const inline = JSON.stringify(v);
  const entries: [string, unknown][] = Array.isArray(v)
    ? v.map((x): [string, unknown] => ["", x])
    : Object.entries(v).map(([k, x]): [string, unknown] => [JSON.stringify(k) + ": ", x]);
  const [open, close] = Array.isArray(v) ? ["[", "]"] : ["{", "}"];
  const grid = (Array.isArray(v) && GRID_KEYS.some((k) => prefix === JSON.stringify(k) + ": ")) || hasGrid(v);
  if (entries.length === 0 || (!grid && indent.length + prefix.length + inline.length + 1 <= WIDTH)) return inline;
  const inner = indent + "  ";
  const lines = entries.map(([k, x]) => inner + k + emit(x, inner, k));
  return `${open}\n${lines.join(",\n")}\n${indent}${close}`;
}

/** 안쪽 어딘가에 그림 격자가 있으면 한 줄로 접지 않는다. */
function hasGrid(v: object): boolean {
  if (Array.isArray(v)) return v.some((x) => x !== null && typeof x === "object" && hasGrid(x));
  return Object.entries(v).some(
    ([k, x]) => x !== null && typeof x === "object" && ((GRID_KEYS.includes(k) && Array.isArray(x)) || hasGrid(x)),
  );
}

export function jsonFiles(dir = "games"): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...jsonFiles(p));
    else if (name.endsWith(".json")) out.push(p);
  }
  return out;
}

/** 정규 포맷이 아닌 파일 목록 (fix 면 고쳐 쓴다). */
export function formatFiles(files: string[], fix: boolean): string[] {
  const bad: string[] = [];
  for (const f of files) {
    const src = readFileSync(f, "utf8");
    let value: unknown;
    try {
      value = JSON.parse(src.replace(new RegExp("^" + String.fromCharCode(0xfeff)), ""));
    } catch (e) {
      throw new Error(`${f}: JSON 이 아니다 (${e instanceof Error ? e.message : String(e)})`);
    }
    const want = formatJson(value);
    if (src === want) continue;
    bad.push(f);
    if (fix) writeFileSync(f, want);
  }
  return bad;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes("--check");
  const bad = formatFiles(GAME_ROOTS.filter((r) => existsSync(r)).flatMap((r) => jsonFiles(r)), !check);
  if (check && bad.length) {
    console.error(`정규 포맷이 아닌 JSON: ${bad.join(", ")}\n→ npm run format`);
    process.exit(1);
  }
  console.log(bad.length ? `고침: ${bad.join(", ")}` : "JSON 포맷 OK");
}
