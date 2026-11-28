// 새 게임 만들기 (`npm run new -- <id> --from <샘플> [--title "제목"]`): 샘플 게임 폴더를 복사해 바로 `npm run check` 를 통과하는 게임을 만든다.
//   - games/<샘플> 을 games/<id> 로 복사 (생성물 game.gen.json·components.gen.ts 는 빼고 다시 조립)
//   - <샘플>.test.ts → <id>.test.ts, 테스트 안 baseline("<샘플>") → baseline("<id>")
//   - game.json 의 id·title·description, 샘플에 baseline.json 기준치가 있으면 <id> 로 복사 (새 키 추가라 사람 확인이 필요 없다)
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import { assembleAll, COMPONENTS_FILE, GEN_FILE } from "./assemble.ts";
import { formatJson } from "./format.ts";
import { GAME_ID } from "./layout.ts";

/** root 아래 games/·baseline.json 에 새 게임을 만든다. 만든 파일 목록을 돌려준다 */
export function newGame(root: string, id: string, from: string, title?: string): string[] {
  if (!GAME_ID.test(id)) throw new Error(`게임 id "${id}": 소문자·숫자·'-' 만 쓴다`);
  const src = join(root, "games", from);
  const dst = join(root, "games", id);
  if (!existsSync(join(src, "game.json"))) throw new Error(`샘플 games/${from} 이 없다 (가능: ${readdirSync(join(root, "games")).join(", ")})`);
  if (existsSync(dst)) throw new Error(`games/${id} 가 이미 있다`);
  const basePath = join(root, "baseline.json");
  const baseText = existsSync(basePath) ? readFileSync(basePath, "utf8") : undefined;
  const base = baseText ? (JSON.parse(baseText) as Record<string, unknown>) : undefined;
  if (base && Object.hasOwn(base, id)) throw new Error(`baseline.json 에 이미 "${id}" 기준치가 있다 (지운 게임의 기준치면 먼저 지운다)`);
  const made: string[] = [];
  const copy = (from: string, to: string) => {
    for (const name of readdirSync(from)) {
      if (name === GEN_FILE || name === COMPONENTS_FILE) continue;
      const a = join(from, name);
      const b = join(to, name);
      if (statSync(a).isDirectory()) {
        mkdirSync(b, { recursive: true });
        copy(a, b);
      } else {
        copyFileSync(a, b);
        made.push(b);
      }
    }
  };
  // 중간에 실패하면 만든 폴더를 지우고 baseline.json 을 되돌린다 (반쯤 만든 게임이 남지 않게)
  try {
    mkdirSync(dst, { recursive: true });
    copy(src, dst);
    // 테스트 파일 이름·기준치 이름
    const oldTest = join(dst, `${from}.test.ts`);
    const newTest = join(dst, `${id}.test.ts`);
    if (existsSync(oldTest)) {
      const text = readFileSync(oldTest, "utf8").replaceAll(`baseline("${from}")`, `baseline("${id}")`);
      rmSync(oldTest);
      writeFileSync(newTest, text);
      made.splice(made.indexOf(oldTest), 1, newTest);
    }
    const def = JSON.parse(readFileSync(join(dst, "game.json"), "utf8")) as Record<string, unknown>;
    def.id = id;
    def.title = title ?? id;
    def.description = `${String(def.title)}: games/${from} 샘플에서 시작한 새 게임 (설명을 고친다)`;
    writeFileSync(join(dst, "game.json"), formatJson(def));
    // 기준치: 샘플 값을 그대로 복사 (게임을 바꾸면 그에 맞게 고친다)
    if (base && Object.hasOwn(base, from)) {
      base[id] = structuredClone(base[from]);
      writeFileSync(basePath, formatJson(base));
    }
  } catch (e) {
    rmSync(dst, { recursive: true, force: true });
    if (baseText !== undefined) writeFileSync(basePath, baseText);
    throw e;
  }
  return made.map((p) => p.replaceAll("\\", "/"));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { positionals, values } = parseArgs({ allowPositionals: true, options: { from: { type: "string", default: "dodge" }, title: { type: "string" } } });
  const id = positionals[0];
  if (!id) throw new Error(`사용법: npm run new -- <id> --from <${readdirSync("games").join("|")}> [--title "제목"]`);
  const baseBefore = readFileSync("baseline.json", "utf8");
  newGame(".", id, values.from!, values.title);
  const errs = assembleAll();
  if (errs.length) {
    rmSync(join("games", id), { recursive: true, force: true }); // 반쯤 만든 게임을 남기지 않는다
    writeFileSync("baseline.json", baseBefore);
    throw new Error("조립 오류:\n" + errs.join("\n"));
  }
  console.log(`games/${id} 를 만들었다 (샘플: ${values.from}). 다음: game.json·항목 파일을 고치고 npm run sim -- ${id}, 그다음 npm run check.`);
}
