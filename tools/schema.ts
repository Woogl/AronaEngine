import { mkdirSync, writeFileSync } from "node:fs";
import { gameSchema } from "../src/engine/schema.ts";
mkdirSync("schema", { recursive: true });
writeFileSync("schema/game.schema.json", JSON.stringify(gameSchema, null, 2) + "\n");
console.log("schema/game.schema.json");
