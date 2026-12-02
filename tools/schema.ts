// 생성물 만들기 (`npm run schema`, postinstall·check 가 돌린다): schema/game.schema.json·game.schema.md·systems.md·api.md 와 3D 전용 game-3d.schema.md·systems-3d.md, 2D 전용 systems-2d.md. 커밋하지 않는다.
import { mkdirSync, writeFileSync } from "node:fs";
import { gameSchema, schemaSummary } from "../engine/sim/schema.ts";
import { systemsMarkdown } from "../engine/sim/catalog.ts";
import { apiMarkdown } from "./api-doc.ts";
import { PART_DIRS } from "./assemble.ts";
import { allSystems, modules } from "./modules.ts";
const schema = gameSchema(allSystems);
mkdirSync("schema", { recursive: true });
writeFileSync("schema/game.schema.json", JSON.stringify(schema, null, 2) + "\n");
writeFileSync("schema/game.schema.md", schemaSummary(schema));
writeFileSync("schema/systems.md", systemsMarkdown(modules));
writeFileSync("schema/game-3d.schema.md", schemaSummary(schema, "3d"));
writeFileSync("schema/systems-3d.md", systemsMarkdown(modules, "3d"));
writeFileSync("schema/systems-2d.md", systemsMarkdown(modules, "2d"));
writeFileSync("schema/api.md", apiMarkdown());
// 항목별 파일(games/<분류>/<id>/prefabs/x.json 등)용 스키마: 각 파일 첫 줄 "$schema": "../../../../schema/parts/prefabs.schema.json"
mkdirSync("schema/parts", { recursive: true });
const props = schema.properties as Record<string, { additionalProperties?: Record<string, unknown> }>;
for (const part of PART_DIRS) {
  const item = props[part]?.additionalProperties;
  if (!item) continue;
  const withSchema = item.properties ? { ...item, properties: { $schema: { type: "string" }, ...(item.properties as object) } } : item;
  writeFileSync(`schema/parts/${part}.schema.json`, JSON.stringify({ $schema: schema.$schema, title: `AronaEngine ${part} item`, ...withSchema }, null, 2) + "\n");
}
console.log("schema/game.schema.json schema/game.schema.md schema/systems.md schema/game-3d.schema.md schema/systems-3d.md schema/systems-2d.md schema/api.md schema/parts/*.schema.json");
