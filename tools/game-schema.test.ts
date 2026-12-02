// 모든 게임(샘플·커뮤니티)의 조립된 정의(game.gen.json)가 그 게임이 쓰는 시스템(빌트인 + 켠 기능 모듈 + 게임 시스템)으로 만든 JSON Schema 를 만족하는지 검사한다.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { checkSchema, gameSchema } from "../engine/sim/schema.ts";
import type { SystemRegistry } from "../engine/sim/types.ts";
import { gameFolders } from "../engine/test/game-dirs.ts";
import { GEN_FILE, SYSTEMS_FILE } from "./assemble.ts";

// schema/ 아래 파일은 생성물이라 커밋하지 않는다. game.json 은 항목 폴더(prefabs/ 등)와 합쳐진 game.gen.json(npm run assemble) 으로 검사한다
for (const { id, dir } of gameFolders(".", ["games/sample", "games/community"])) {
  test(`[${id}] 조립된 게임 정의가 JSON Schema 를 만족한다`, async () => {
    const { systems } = (await import(pathToFileURL(join(dir, SYSTEMS_FILE)).href)) as { systems: SystemRegistry };
    assert.deepEqual(checkSchema(gameSchema(systems), JSON.parse(readFileSync(join(dir, GEN_FILE), "utf8"))), []);
  });
}
