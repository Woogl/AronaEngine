// 코드 지도 (`npm run map`): 폴더·파일마다 하는 일 한 줄. 코드를 다 읽지 말고 이걸 보고 어디를 열지 정한다.
// 파일 설명은 각 파일 첫 줄 `// …` 주석에서 뽑는다 (생성물이라 커밋하지 않는다). `--check` 는 첫 줄 주석이 없으면 실패하고 큰 파일을 경고한다 (CI).
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { layerOf, SOURCE_FILE } from "./deps.ts";
import { MODULES_DIR } from "./modules.ts";
import { GAME_ROOTS, gameFolders } from "../engine/test/game-dirs.ts";

/** 이 줄 수를 넘으면 쪼개라고 경고한다 (실패는 아님) */
export const BIG_FILE_LINES = 400;
const BOM = new RegExp("^" + String.fromCharCode(0xfeff)); // 일부 Windows 편집기가 붙이는 BOM

const FOLDERS: Record<string, string> = {
  "engine": "엔진. 폴더가 곧 층: sim/ 결정론 시뮬레이션(DOM 모름) · browser/ 렌더·소리·입력 · test/ 계약 테스트 (tools/deps.ts)",
  [MODULES_DIR]: "기능 모듈: 게임 행동 하나씩(점프 조작·순찰·밟기·스폰 등), game.json 의 use 로 켠다 (docs/rules/engine.md)",
  tools: "npm 스크립트로 돌리는 CLI·검사기 (package.json scripts)",
  "games/sample": "샘플 게임: 게임 하나 = 폴더 하나 (구조: docs/reference/game-folder.md)",
  "games/community": "커뮤니티 게임: 다른 사람이 PR 로 올린 게임, 구조는 games/sample/ 와 같다 (CONTRIBUTING.md)",
  "games/local": "로컬 전용 게임: 공개할 수 없는 에셋을 쓰는 게임, 구조는 games/sample/ 와 같다 (.gitignore, 저장소에 없음)",
};

/** 첫 줄 `// 설명` (BOM 무시). 없으면 undefined */
export function headerOf(src: string): string | undefined {
  const first = src.replace(BOM, "").split("\n", 1)[0].trim();
  const m = /^\/\/\s*(\S.*)$/.exec(first);
  return m ? m[1] : undefined;
}

/** dir 아래 코드 파일. 기능 모듈(engine/modules/)은 엔진 절에서 빼고 따로 적는다 */
function files(dir: string): string[] {
  return readdirSync(dir).sort().flatMap((n) => {
    const p = join(dir, n).replaceAll("\\", "/");
    if (p === MODULES_DIR) return [];
    return statSync(p).isDirectory() ? files(p) : SOURCE_FILE.test(n) ? [p] : [];
  });
}

export interface MapResult { text: string; missing: string[]; big: string[] }

export function codeMap(): MapResult {
  const out = ["# 코드 지도 (npm run map 이 만든다. 설명 = 각 파일 첫 줄 주석)", ""];
  const missing: string[] = [];
  const big: string[] = [];
  const section = (dir: string, title: string) => {
    out.push(`${dir}/ — ${title}`);
    for (const f of files(dir)) {
      const src = readFileSync(f, "utf8");
      const lines = src.split("\n").length - (src.endsWith("\n") ? 1 : 0);
      const head = headerOf(src);
      if (!head) missing.push(f);
      if (lines > BIG_FILE_LINES) big.push(`${f} (${lines}줄)`);
      const name = f.slice(dir.length + 1);
      const layer = dir === "engine" ? layerOf(f) : undefined;
      out.push(`  ${name}${layer ? ` [${layer}]` : ""} (${lines}) ${head ?? "⚠ 첫 줄 설명 주석 없음"}`);
    }
  };
  section("engine", FOLDERS["engine"]);
  if (existsSync(MODULES_DIR)) section(MODULES_DIR, FOLDERS[MODULES_DIR]);
  section("tools", FOLDERS.tools);
  for (const root of GAME_ROOTS) {
    if (!existsSync(root)) continue;
    out.push(`${root}/ — ${FOLDERS[root]}`);
    for (const { id, dir } of gameFolders(".", [root])) {
    const json = `${dir}/game.json`;
    let def: { title?: unknown; description?: unknown };
    try {
      def = JSON.parse(readFileSync(json, "utf8").replace(BOM, "")) as typeof def;
    } catch {
      def = { title: "⚠ game.json 을 읽을 수 없음", description: "npm run format 으로 확인" };
    }
    out.push(`  ${id}/ — ${String(def.title)}: ${String(def.description)}`);
    }
  }
  out.push("  (게임 폴더 파일의 역할은 모든 게임이 같다: docs/reference/game-folder.md)", "");
  return { text: out.join("\n"), missing, big };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { text, missing, big } = codeMap();
  if (!process.argv.includes("--check")) console.log(text);
  for (const b of big) console.warn(`경고: ${b} 가 ${BIG_FILE_LINES}줄을 넘는다. 역할별로 쪼개는 것을 고려한다.`);
  if (missing.length) {
    console.error(`첫 줄에 '// 하는 일' 주석이 없는 파일:\n  ${missing.join("\n  ")}`);
    process.exit(1);
  }
  if (process.argv.includes("--check")) console.log("코드 지도 OK (모든 파일에 설명 주석)");
}
