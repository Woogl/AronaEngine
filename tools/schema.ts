import { mkdirSync, writeFileSync } from "node:fs";
import { gameSchema, schemaSummary } from "../src/engine/schema.ts";
import { systemsMarkdown } from "../src/engine/systems.ts";
mkdirSync("schema", { recursive: true });
writeFileSync("schema/game.schema.json", JSON.stringify(gameSchema, null, 2) + "\n");
writeFileSync("schema/game.schema.md", schemaSummary());
writeFileSync("schema/systems.md", systemsMarkdown());
console.log("schema/game.schema.json schema/game.schema.md schema/systems.md");
