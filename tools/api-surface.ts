// 공개 API 표면 잠금 (`npm run api`, check·CI 에서 실행): 공개 이름 목록을 api.lock.json 에 두고, 바뀌면 semver 단계의 변경 조각(changes/<이름>.md, tools/release.ts)을 요구한다.
// 표면 = ctx 멤버 · 게임이 import 하는 엔진 함수·상수 · __engine · 시스템과 파라미터 · 빌트인 컴포넌트 필드 · game.json 필드 · npm 명령. 이름만 본다 (뜻이 바뀐 것은 리뷰가 본다).
//   npm run api                 잠금 파일이 지금 코드와 같은지, 조각 꼴이 맞는지, CHANGELOG.md 에 지금 버전 항목이 있는지 검사
//   npm run api -- --update     잠금 파일을 지금 코드로 다시 쓴다 (그 뒤 changes/ 조각을 더한다)
//   npm run api -- --base <ref> 위 검사 + 기준 커밋과 비교: 1.0 부터 이름이 사라지면 major, 생기면 minor 이상 조각을 이 PR 이 더해야 통과.
//                               버전은 PR 이 올리지 않는다 (npm run release 가 기준의 조각을 지우며 올린 것만 통과). CI 는 HEAD^1
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { BUILTIN_COMPONENTS } from "../engine/sim/components.ts";
import { gameSchema } from "../engine/sim/schema.ts";
import { exportedValues, members } from "./api-doc.ts";
import { GAME_API, GAME_TEST_API, MAIN_API } from "./deps.ts";
import { formatJson } from "./format.ts";
import { allSystems } from "./modules.ts";
import { bump, CHANGES_DIR, type Fragment, highest, type Level, LEVELS, readFragments } from "./release.ts";

export const LOCK_FILE = "api.lock.json";
export const CHANGELOG_FILE = "CHANGELOG.md";

export interface ApiLock {
  surface: string[];
}

type S = Record<string, unknown>;
const nameOf = (sign: string) => /^\w+/.exec(sign)?.[0] ?? sign;

/** game.json 스키마의 필드 경로 (맵의 값은 `*`, 배열의 원소는 `[]`). systems 의 with 는 시스템 파라미터로 따로 센다 */
function schemaPaths(s: S, path: string, out: Set<string>): Set<string> {
  for (const alt of (s.oneOf as S[] | undefined) ?? []) schemaPaths(alt, path, out);
  if (s.items) schemaPaths(s.items as S, `${path}[]`, out);
  if (typeof s.additionalProperties === "object" && s.additionalProperties) schemaPaths(s.additionalProperties as S, `${path}.*`, out);
  for (const [k, v] of Object.entries((s.properties as Record<string, S> | undefined) ?? {})) {
    if (k === "$schema") continue;
    const p = path ? `${path}.${k}` : k;
    out.add(`game.json ${p}`);
    schemaPaths(v, p, out);
  }
  return out;
}

/** 지금 코드의 공개 이름 목록 (정렬됨). read 는 저장소 기준 경로의 파일 글을 준다 */
export function apiSurface(read: (path: string) => string = (p) => readFileSync(p, "utf8")): string[] {
  const out = new Set<string>();
  for (const m of members(read("engine/sim/types.ts"), /^export interface Ctx \{/)) out.add(`ctx ${nameOf(m.sign)}`);
  for (const f of [...new Set([...GAME_API, ...GAME_TEST_API, ...MAIN_API])]) for (const e of exportedValues(read(`engine/${f}`))) out.add(`import engine/${f} ${nameOf(e.sign)}`);
  for (const m of members(read("engine/browser/browser.ts"), /^\s*const api = \{/)) out.add(`__engine ${nameOf(m.sign)}`);
  for (const [name, sys] of Object.entries(allSystems)) {
    out.add(`system ${name}`);
    for (const k of Object.keys(sys.shape)) out.add(`system ${name}.${k}`);
  }
  for (const [name, c] of Object.entries(BUILTIN_COMPONENTS)) {
    out.add(`component ${name}`);
    for (const k of Object.keys(c.fields)) out.add(`component ${name}.${k}`);
  }
  schemaPaths(gameSchema({}), "", out);
  const scripts = (JSON.parse(read("package.json")) as { scripts: Record<string, string> }).scripts;
  for (const k of Object.keys(scripts)) if (!/^(pre|post)/.test(k)) out.add(`npm run ${k}`);
  return [...out].sort();
}

/** "1.2.3" → [1, 2, 3] (꼴이 다르면 undefined) */
export function parseVersion(v: string): [number, number, number] | undefined {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(v);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : undefined;
}

export interface ApiCheck {
  /** 지금 코드의 표면 */
  current: string[];
  lock: ApiLock;
  /** package.json 버전 */
  version: string;
  changelog: string;
  /** changes/ 의 조각 (꼴이 틀린 것은 fragmentErrors) */
  fragments: Fragment[];
  fragmentErrors: string[];
  /** 기준 커밋의 잠금 파일·package.json 버전·조각 (비교하지 않으면 없음) */
  base?: { lock: ApiLock; version: string; fragments: Fragment[] };
}

/** 규칙 위반 목록 (없으면 []) */
export function apiErrors(c: ApiCheck): string[] {
  const errs: string[] = [...c.fragmentErrors];
  const now = parseVersion(c.version);
  if (!now) return [`package.json version "${c.version}": major.minor.patch 꼴이어야 한다`, ...errs];
  const locked = new Set(c.lock.surface), cur = new Set(c.current);
  const stale = [...c.current.filter((n) => !locked.has(n)).map((n) => `+ ${n}`), ...c.lock.surface.filter((n) => !cur.has(n)).map((n) => `- ${n}`)];
  if (stale.length) errs.push(`${LOCK_FILE} 이 지금 코드와 다르다 (의도한 변경이면 npm run api -- --update 뒤 ${CHANGES_DIR}/ 조각을 더한다):\n${stale.map((s) => `      ${s}`).join("\n")}`);
  const heading = new RegExp(`^## ${c.version.replaceAll(".", "\\.")}(\\s|$)`, "m");
  if (!heading.test(c.changelog)) errs.push(`${CHANGELOG_FILE}: 지금 버전 항목 "## ${c.version}" 이 없다`);
  if (!c.base) return errs;
  const was = parseVersion(c.base.version);
  if (!was) return errs; // 기준이 버전 꼴을 갖추기 전
  const baseFiles = new Set(c.base.fragments.map((f) => f.file)), curFiles = new Set(c.fragments.map((f) => f.file));
  const added = c.fragments.filter((f) => !baseFiles.has(f.file)), released = c.base.fragments.filter((f) => !curFiles.has(f.file));
  const level = highest(released.map((f) => f.level));
  const isRelease = level !== undefined && c.version === bump(c.base.version, level);
  if (c.version !== c.base.version && !isRelease)
    errs.push(`package.json version ${c.base.version} → ${c.version}: PR 은 버전을 올리지 않는다. 변경 로그 글과 단계(major·minor·patch)는 ${CHANGES_DIR}/<이름>.md 조각에 쓰고, 버전·${CHANGELOG_FILE} 는 머지 뒤 npm run release 가 고친다`);
  // 기준에 쌓인 조각(머지된 다른 PR 의 것)은 npm run release 만 지운다. 고치거나 지우면 그 PR 의 버전 단계·변경 로그가 사라진다
  const curByFile = new Map(c.fragments.map((f) => [f.file, f]));
  const changed = c.base.fragments.filter((f) => curByFile.has(f.file) && (curByFile.get(f.file)!.level !== f.level || curByFile.get(f.file)!.body !== f.body));
  if (changed.length || (released.length && !isRelease))
    errs.push(`기준에 있던 조각을 고치거나 지웠다 (조각은 npm run release 만 지운다. 충돌을 풀 때도 남의 조각은 그대로 둔다):\n${[...changed.map((f) => `      ~ ${CHANGES_DIR}/${f.file}`), ...(isRelease ? [] : released.map((f) => `      - ${CHANGES_DIR}/${f.file}`))].join("\n")}`);
  if (was[0] < 1) return errs; // 1.0 전 버전에는 semver 를 약속하지 않았다 (CHANGELOG.md 0.1.0)
  const before = new Set(c.base.lock.surface);
  const removedNames = c.base.lock.surface.filter((n) => !locked.has(n)), addedNames = c.lock.surface.filter((n) => !before.has(n));
  const need: Level | undefined = removedNames.length ? "major" : addedNames.length ? "minor" : undefined;
  const have = highest(added.map((f) => f.level));
  if (need && (!have || LEVELS.indexOf(have) < LEVELS.indexOf(need))) {
    const names = removedNames.length ? removedNames.map((s) => `      - ${s}`) : addedNames.map((s) => `      + ${s}`);
    const why = removedNames.length ? "공개 이름이 사라졌다 (호환이 깨진다)" : "공개 이름이 생겼다";
    const extra = removedNames.length ? ". game.json 필드면 SCHEMA_VERSION 과 MIGRATIONS 도" : "";
    errs.push(`${why}: 이 PR 에 첫 줄이 ${need} 인 ${CHANGES_DIR}/<이름>.md 조각을 더한다${have ? ` (지금 조각은 ${have})` : ""}${extra}:\n${names.join("\n")}`);
  }
  return errs;
}

const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
/** 기준 커밋의 파일 글 (그 커밋에 없으면 undefined) */
function shown(ref: string, file: string): string | undefined {
  try {
    return git("show", `${ref}:${file}`);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (!/does not exist in|exists on disk, but not in/.test(msg)) throw e;
    return undefined;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const version = (JSON.parse(readFileSync("package.json", "utf8")) as { version: string }).version;
  const current = apiSurface();
  if (process.argv.includes("--update")) {
    writeFileSync(LOCK_FILE, formatJson({ surface: current } satisfies ApiLock));
    console.log(`${LOCK_FILE}: 공개 이름 ${current.length}개`);
    process.exit(0);
  }
  const i = process.argv.indexOf("--base");
  const ref = i > 0 ? process.argv[i + 1] : undefined;
  if (i > 0 && !ref) {
    console.error("사용법: node tools/api-surface.ts --base <git ref>");
    process.exit(2);
  }
  const baseLock = ref ? shown(ref, LOCK_FILE) : undefined, basePkg = ref ? shown(ref, "package.json") : undefined;
  const baseFragments = () => {
    const list = () => git("ls-tree", "--name-only", `${ref}`, `${CHANGES_DIR}/`).split("\n").filter(Boolean).map((p) => p.slice(CHANGES_DIR.length + 1));
    return readFragments(CHANGES_DIR, list, (p) => shown(`${ref}`, p) ?? "").fragments;
  };
  const base = baseLock !== undefined && basePkg !== undefined ? { lock: JSON.parse(baseLock) as ApiLock, version: (JSON.parse(basePkg) as { version: string }).version, fragments: baseFragments() } : undefined;
  const { fragments, errors: fragmentErrors } = readFragments();
  const errs = apiErrors({
    current,
    lock: JSON.parse(readFileSync(LOCK_FILE, "utf8")) as ApiLock,
    version,
    changelog: readFileSync(CHANGELOG_FILE, "utf8"),
    fragments,
    fragmentErrors,
    base,
  });
  if (errs.length) {
    console.error(`공개 API 검사 오류 ${errs.length}개:\n` + errs.map((e) => `  - ${e}`).join("\n"));
    process.exit(1);
  }
  console.log(`공개 API 표면 ${current.length}개, 버전 ${version}${ref ? (base ? ` (기준 ${ref} 버전 ${base.version} 과 비교함)` : ` (기준 ${ref} 에 ${LOCK_FILE} 이 없어 비교하지 않음)`) : ""}`);
}
