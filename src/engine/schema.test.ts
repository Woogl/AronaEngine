import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { checkSchema, gameSchema, schemaSummary } from "./schema.ts";
import { systemsMarkdown } from "./systems.ts";

for (const g of readdirSync("games").filter((g) => existsSync(`games/${g}/game.json`))) {
  test(`[${g}] game.json 이 JSON Schema 를 만족한다`, () => {
    assert.deepEqual(checkSchema(gameSchema, JSON.parse(readFileSync(`games/${g}/game.json`, "utf8"))), []);
  });
}

test("schema/game.schema.json 이 최신이다 (아니면 npm run schema)", () => {
  assert.equal(readFileSync("schema/game.schema.json", "utf8"), JSON.stringify(gameSchema, null, 2) + "\n");
});

test("schema/game.schema.md 가 최신이다 (아니면 npm run schema)", () => {
  assert.equal(readFileSync("schema/game.schema.md", "utf8"), schemaSummary());
});

test("schema/systems.md 가 최신이다 (아니면 npm run schema)", () => {
  assert.equal(readFileSync("schema/systems.md", "utf8"), systemsMarkdown());
});
