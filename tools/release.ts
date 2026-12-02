// 변경 조각으로 버전 올리기 (`npm run release`, 최신 main 에서 돌려 그 변경만 담은 release PR 로 낸다. docs/reference/debug-ops.md "릴리스"). PR 은 버전·변경 로그를 직접 고치지 않고 changes/<이름>.md 조각을 더한다.
// 조각 = 첫 줄 major|minor|patch + 변경 로그 글. 쌓인 조각 중 가장 큰 단계로 package.json 버전을 (package-lock.json 도) 올리고 CHANGELOG.md 맨 위에 "## 새 버전" 항목을 넣은 뒤 조각을 지운다. 조각이 없으면 아무것도 하지 않는다.
import { readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const CHANGES_DIR = "changes";
export const LEVELS = ["patch", "minor", "major"] as const;
export type Level = (typeof LEVELS)[number];

export interface Fragment {
  /** changes/ 안의 파일 이름 */
  file: string;
  level: Level;
  /** 변경 로그에 들어갈 글 */
  body: string;
}

/** 조각 파일 글 → 조각 (꼴이 틀리면 이유 문자열) */
export function parseFragment(file: string, text: string): Fragment | string {
  const [first = "", ...rest] = text.replace(/\r\n/g, "\n").split("\n");
  const level = first.trim();
  if (!(LEVELS as readonly string[]).includes(level)) return `${CHANGES_DIR}/${file}: 첫 줄은 major·minor·patch 중 하나여야 한다 ("${level}")`;
  const body = rest.join("\n").trim();
  if (!body) return `${CHANGES_DIR}/${file}: 둘째 줄부터 변경 로그 글이 있어야 한다`;
  return { file, level: level as Level, body };
}

/** 조각 파일 이름: 소문자·숫자·- 와 .md */
export const FRAGMENT_NAME = /^[a-z0-9]+(-[a-z0-9]+)*\.md$/;

/** 폴더의 조각들 (이름 순)과 꼴 오류 */
export function readFragments(dir = CHANGES_DIR, list: (d: string) => string[] = listDir, read: (p: string) => string = (p) => readFileSync(p, "utf8")): { fragments: Fragment[]; errors: string[] } {
  const fragments: Fragment[] = [], errors: string[] = [];
  for (const file of list(dir).sort()) {
    if (!FRAGMENT_NAME.test(file)) {
      errors.push(`${CHANGES_DIR}/${file}: 조각 파일 이름은 <소문자-이름>.md 여야 한다`);
      continue;
    }
    const f = parseFragment(file, read(join(dir, file)));
    if (typeof f === "string") errors.push(f);
    else fragments.push(f);
  }
  return { fragments, errors };
}

function listDir(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw e;
  }
}

/** 조각 단계들 중 가장 큰 것 (없으면 undefined) */
export const highest = (levels: readonly Level[]): Level | undefined => levels.reduce<Level | undefined>((a, l) => (!a || LEVELS.indexOf(l) > LEVELS.indexOf(a) ? l : a), undefined);

/** "1.2.3" 을 단계만큼 올린다 */
export function bump(version: string, level: Level): string {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (!m) throw new Error(`버전 "${version}": major.minor.patch 꼴이 아니다`);
  const [a, b, c] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return level === "major" ? `${a + 1}.0.0` : level === "minor" ? `${a}.${b + 1}.0` : `${a}.${b}.${c + 1}`;
}

/** 변경 로그 맨 위(첫 "## " 앞)에 새 버전 항목을 넣는다 */
export function addEntry(changelog: string, version: string, fragments: readonly Fragment[]): string {
  const entry = `## ${version}\n${fragments.map((f) => f.body).join("\n")}\n\n`;
  const i = changelog.search(/^## /m);
  return i < 0 ? `${changelog.trimEnd()}\n\n${entry}` : changelog.slice(0, i) + entry + changelog.slice(i);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { fragments, errors } = readFragments();
  if (errors.length) {
    console.error(`조각 오류 ${errors.length}개:\n` + errors.map((e) => `  - ${e}`).join("\n"));
    process.exit(1);
  }
  const level = highest(fragments.map((f) => f.level));
  if (!level) {
    console.log("올릴 조각이 없다");
    process.exit(0);
  }
  const pkgText = readFileSync("package.json", "utf8");
  const pkg = JSON.parse(pkgText) as { version: string };
  const version = bump(pkg.version, level);
  writeFileSync("package.json", pkgText.replace(`"version": "${pkg.version}"`, `"version": "${version}"`));
  const lock = JSON.parse(readFileSync("package-lock.json", "utf8")) as { version: string; packages: Record<string, { version?: string }> };
  lock.version = version;
  if (lock.packages[""]) lock.packages[""].version = version;
  writeFileSync("package-lock.json", `${JSON.stringify(lock, null, 2)}\n`);
  writeFileSync("CHANGELOG.md", addEntry(readFileSync("CHANGELOG.md", "utf8"), version, fragments));
  for (const f of fragments) rmSync(join(CHANGES_DIR, f.file));
  console.log(`${pkg.version} → ${version} (${level}, 조각 ${fragments.length}개)`);
}
