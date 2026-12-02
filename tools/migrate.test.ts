// npm run migrate: 시험 마이그레이션(지금 버전 바로 전 → 지금 버전)으로, 옛 버전 game.json 이 그대로 돌고 파일을 고쳐 쓰면 지금 원본과 같아짐을 확인한다.
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { runHeadless } from "../engine/sim/headless.ts";
import { SCHEMA_VERSION, type Migration } from "../engine/sim/migrate.ts";
import type { GameDef } from "../engine/sim/types.ts";
import { bots, def as platformer, systems } from "../games/sample/platformer/index.ts";
import { assembleGame, COMPONENTS_FILE, gameDirs, GEN_FILE, SYSTEMS_FILE } from "./assemble.ts";
import { formatJson, jsonFiles } from "./format.ts";
import { migrateGame } from "./migrate.ts";

type Obj = Record<string, unknown>;
/** 객체의 키 하나를 같은 자리에서 다른 이름으로 바꾼다 (키 순서 유지) */
const renameKey = (o: Obj, from: string, to: string): Obj => Object.fromEntries(Object.entries(o).map(([k, v]) => [k === from ? to : k, v]));
const prefabsOf = (def: Obj) => (def.prefabs ?? {}) as Record<string, Obj>;

// 시험용 옛 형식 (지금 버전 바로 전 번호를 쓴다. 진짜 MIGRATIONS 대신 넣으므로 버전이 올라가도 그대로 돈다):
// tickRate 를 fps 라 불렀고, 프리팹의 collider 를 box 라 불렀다 (game.json 필드 하나 + 항목 파일 필드 하나)
const OLD = SCHEMA_VERSION - 1;
const trial: Record<number, Migration> = {
  [OLD]: (def) => ({
    ...renameKey(def, "fps", "tickRate"),
    ...(def.prefabs ? { prefabs: Object.fromEntries(Object.entries(prefabsOf(def)).map(([k, p]) => [k, renameKey(p, "box", "collider")])) } : {}),
  }),
};

const GENERATED = [GEN_FILE, COMPONENTS_FILE, SYSTEMS_FILE];
const sourceFiles = (dir: string) => jsonFiles(dir).map((f) => f.replaceAll("\\", "/").slice(dir.length + 1)).filter((f) => !GENERATED.includes(f) && !f.startsWith("images/") && !f.startsWith("maps/"));

/** 게임 폴더를 임시 폴더에 복사하고 원본 파일을 옛 형식으로 되돌려 쓴다 */
function oldCopy(dir: string): string {
  const tmp = mkdtempSync(join(tmpdir(), "arona-migrate-"));
  cpSync(dir, tmp, { recursive: true, filter: (src) => !GENERATED.some((g) => src.endsWith(g)) });
  for (const f of sourceFiles(tmp)) {
    const v = JSON.parse(readFileSync(join(tmp, f), "utf8")) as Obj;
    let old = v;
    if (f === "game.json") {
      old = renameKey({ ...v, schemaVersion: OLD }, "tickRate", "fps");
      if (v.prefabs) old.prefabs = Object.fromEntries(Object.entries(prefabsOf(v)).map(([k, p]) => [k, renameKey(p, "collider", "box")]));
    } else if (f.startsWith("prefabs/")) old = renameKey(v, "collider", "box");
    writeFileSync(join(tmp, f), formatJson(old));
  }
  return tmp;
}

for (const dir of gameDirs()) {
  test(`${dir}: 옛 형식 원본을 그대로 조립하면 지금 정의와 같고, npm run migrate 가 고쳐 쓴 파일은 지금 원본과 같다`, () => {
    const tmp = oldCopy(dir);
    try {
      const now = assembleGame(dir);
      assert.deepEqual(now.errors, []);
      // 옛 형식은 마이그레이션 없이는 읽지 못한다 (시험이 실제로 형식을 바꿨다)
      assert.match(assembleGame(tmp, {}).errors.join("\n"), new RegExp(`${OLD} → ${SCHEMA_VERSION} 마이그레이션이 없다`));
      const old = assembleGame(tmp, trial);
      assert.deepEqual(old.errors, []);
      assert.deepEqual(old.def, now.def);
      // 조립은 파일을 고치지 않는다
      assert.equal(JSON.parse(readFileSync(join(tmp, "game.json"), "utf8")).schemaVersion, OLD);
      assert.deepEqual(migrateGame(tmp, false, trial), { from: OLD, changed: true, errors: [] });
      assert.equal(JSON.parse(readFileSync(join(tmp, "game.json"), "utf8")).schemaVersion, OLD, "--check 는 쓰지 않는다");
      assert.deepEqual(migrateGame(tmp, true, trial), { from: OLD, changed: true, errors: [] });
      assert.deepEqual(sourceFiles(tmp), sourceFiles(dir));
      for (const f of sourceFiles(dir)) assert.equal(readFileSync(join(tmp, f), "utf8"), readFileSync(join(dir, f), "utf8"), f);
      // 올린 뒤에는 마이그레이션 없이 읽힌다, 다시 돌려도 바뀌지 않는다
      assert.deepEqual(assembleGame(tmp).def, now.def);
      assert.deepEqual(migrateGame(tmp, true), { from: SCHEMA_VERSION, changed: false, errors: [] });
    } finally {
      rmSync(tmp, { recursive: true });
    }
  });
}

test("옛 형식의 platformer 를 올린 정의로 봇이 플레이하면 지금 게임과 끝 상태 해시가 같다", () => {
  const tmp = oldCopy("games/sample/platformer");
  try {
    const old = assembleGame(tmp, trial);
    assert.deepEqual(old.errors, []);
    const run = (def: GameDef) => runHeadless(def, systems, { seed: 3, maxTicks: 1800, policy: bots.jumper });
    const a = run(platformer), b = run(old.def as unknown as GameDef);
    assert.ok(a.ticks > 60);
    assert.equal(b.hash, a.hash);
    assert.equal(b.ticks, a.ticks);
  } finally {
    rmSync(tmp, { recursive: true });
  }
});

test("마이그레이션이 지운 항목의 파일은 지우고, 새 항목은 항목 폴더에 파일로 쓴다", () => {
  const tmp = oldCopy("games/sample/platformer");
  try {
    const moved: Record<number, Migration> = {
      [OLD]: (def) => {
        const { coin, ...rest } = prefabsOf(trial[OLD](def));
        return { ...trial[OLD](def), prefabs: { ...rest, coin_new: coin } };
      },
    };
    assert.ok(existsSync(join(tmp, "prefabs/coin.json")));
    assert.deepEqual(migrateGame(tmp, true, moved).errors, []);
    assert.ok(!existsSync(join(tmp, "prefabs/coin.json")));
    assert.equal(readFileSync(join(tmp, "prefabs/coin_new.json"), "utf8"), readFileSync("games/sample/platformer/prefabs/coin.json", "utf8"));
    assert.ok(!("prefabs" in JSON.parse(readFileSync(join(tmp, "game.json"), "utf8"))));
  } finally {
    rmSync(tmp, { recursive: true });
  }
});

test("game.json 에 직접 적은 항목은 game.json 에, $schema 가 없거나 다른 항목 파일은 그 값 그대로 다시 쓴다", () => {
  const tmp = mkdtempSync(join(tmpdir(), "arona-migrate-"));
  try {
    const files: Record<string, unknown> = {
      "game.json": { schemaVersion: OLD, id: "x", fps: 60, prefabs: { inline: { box: { w: 1, h: 1 } } }, sounds: {} },
      "prefabs/plain.json": { box: { w: 2, h: 2 } },
      "prefabs/custom.json": { $schema: "../my.schema.json", box: { w: 3, h: 3 } },
    };
    mkdirSync(join(tmp, "prefabs"));
    for (const [f, v] of Object.entries(files)) writeFileSync(join(tmp, f), formatJson(v));
    assert.deepEqual(migrateGame(tmp, true, trial).errors, []);
    const read = (f: string) => JSON.parse(readFileSync(join(tmp, f), "utf8")) as unknown;
    assert.deepEqual(read("game.json"), { schemaVersion: SCHEMA_VERSION, id: "x", tickRate: 60, prefabs: { inline: { collider: { w: 1, h: 1 } } }, sounds: {} });
    assert.deepEqual(read("prefabs/plain.json"), { collider: { w: 2, h: 2 } });
    assert.deepEqual(read("prefabs/custom.json"), { $schema: "../my.schema.json", collider: { w: 3, h: 3 } });
    assert.ok(!existsSync(join(tmp, "prefabs/inline.json")));
  } finally {
    rmSync(tmp, { recursive: true });
  }
});
