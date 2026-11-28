// game.json 들이 JSON Schema(schema.ts)를 만족하는지 검사한다.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { checkSchema, gameSchema } from "./schema.ts";
import { builtinSystems } from "./systems.ts";

// schema/ 아래 파일은 생성물이라 커밋하지 않는다 (npm install·npm run check 가 npm run schema 로 만든다).
// game.json 은 항목 폴더(prefabs/ 등)와 합쳐진 game.gen.json(npm run assemble) 으로 검사한다
for (const g of readdirSync("games").filter((g) => existsSync(`games/${g}/game.json`))) {
  test(`[${g}] 조립된 게임 정의가 JSON Schema 를 만족한다`, () => {
    assert.deepEqual(checkSchema(gameSchema(builtinSystems), JSON.parse(readFileSync(`games/${g}/game.gen.json`, "utf8"))), []);
  });
}
