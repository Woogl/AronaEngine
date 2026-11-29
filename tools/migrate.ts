// game.json 마이그레이션 (`npm run migrate`): 옛 schemaVersion 의 게임 원본(game.json + 항목 파일)을 지금 버전으로 고쳐 쓴다.
// 조립은 읽을 때마다 메모리에서 올리므로 옛 게임도 그대로 돈다. 이 명령은 그 결과를 파일로 남겨 다음부터 올릴 일이 없게 한다.
//   npm run migrate            모든 게임을 올려 쓴다
//   npm run migrate -- --check 쓰지 않고, 옛 버전 게임이 있으면 실패
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { MIGRATIONS, migrateDef, SCHEMA_VERSION, type Migration } from "../engine/sim/migrate.ts";
import { gameDirs, PART_DIRS, readSources } from "./assemble.ts";
import { formatJson } from "./format.ts";
import { gameRoots } from "./game-roots.ts";

const record = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** 게임 폴더 하나를 올려 쓴다 (write 가 false 면 쓰지 않는다). from = 원래 버전, changed = 고쳐 쓴(쓸) 게임인가.
 * 항목은 있던 자리(game.json 또는 항목 파일)에 다시 쓴다. 마이그레이션이 지운 항목의 파일은 지우고, 새로 만든 항목은 그 항목 폴더가 있으면 파일로 쓴다 */
export function migrateGame(dir: string, write: boolean, migrations: Readonly<Record<number, Migration>> = MIGRATIONS, target = SCHEMA_VERSION): { from: number; changed: boolean; errors: string[] } {
  dir = dir.replaceAll("\\", "/");
  const src = readSources(dir);
  if (src.errors.length) return { from: -1, changed: false, errors: src.errors };
  const { def, from, errors } = migrateDef(src.def, migrations, target);
  if (errors.length) return { from, changed: false, errors: errors.map((e) => `${dir}/game.json: ${e}`) };
  if (from === target) return { from, changed: false, errors: [] };
  if (!write) return { from, changed: true, errors: [] };
  const main: Record<string, unknown> = { ...def };
  for (const part of PART_DIRS) {
    const sub = join(dir, part);
    const items = record(def[part]);
    const old = new Map(src.files.filter((f) => f.part === part).map((f) => [f.name, f]));
    const inMain = new Set(Object.keys(record(src.inline[part])));
    const rest: Record<string, unknown> = {};
    for (const [name, value] of Object.entries(items)) {
      const file = old.get(name);
      if (!file && (inMain.has(name) || !existsSync(sub))) {
        rest[name] = value;
        continue;
      }
      // 항목 파일은 첫 줄 "$schema" 를 원래 값 그대로 (없었으면 없이, 새 파일에는 붙인다)
      const schemaLine = file ? file.schemaLine : `../../../schema/parts/${part}.schema.json`;
      const isObject = typeof value === "object" && value !== null && !Array.isArray(value);
      const body = isObject && schemaLine !== undefined ? { $schema: schemaLine, ...value } : value;
      mkdirSync(sub, { recursive: true });
      writeFileSync(join(sub, `${name}.json`), formatJson(body));
    }
    for (const name of old.keys()) if (!Object.hasOwn(items, name)) rmSync(join(sub, `${name}.json`));
    if (existsSync(sub) && readdirSync(sub).length === 0) rmSync(sub, { recursive: true }); // 항목이 다 지워진 폴더는 남기지 않는다
    if (Object.keys(rest).length || (def[part] !== undefined && src.inline[part] !== undefined)) main[part] = rest;
    else delete main[part];
  }
  writeFileSync(join(dir, "game.json"), formatJson(main));
  return { from, changed: true, errors: [] };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes("--check");
  const errs: string[] = [];
  let changed = 0;
  for (const dir of gameRoots().flatMap((r) => gameDirs(r))) {
    const r = migrateGame(dir, !check);
    errs.push(...r.errors);
    if (!r.changed) continue;
    changed++;
    if (check) errs.push(`${dir}/game.json: schemaVersion ${r.from} (지금 ${SCHEMA_VERSION}). npm run migrate 로 올린다`);
    else console.log(`${dir}: schemaVersion ${r.from} → ${SCHEMA_VERSION}`);
  }
  if (errs.length) {
    console.error(`마이그레이션 오류 ${errs.length}개:\n` + errs.map((e) => `  - ${e}`).join("\n"));
    process.exit(1);
  }
  console.log(changed ? `${changed}개 게임을 schemaVersion ${SCHEMA_VERSION} 로 올렸다` : `모든 게임이 schemaVersion ${SCHEMA_VERSION} 다`);
}
