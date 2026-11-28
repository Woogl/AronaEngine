import { mkdirSync, writeFileSync } from "node:fs";
import { gameSchema, schemaSummary } from "../src/engine/schema.ts";
mkdirSync("schema", { recursive: true });
writeFileSync("schema/game.schema.json", JSON.stringify(gameSchema, null, 2) + "\n");
writeFileSync("schema/game.schema.md", schemaSummary());
console.log("schema/game.schema.json schema/game.schema.md");
