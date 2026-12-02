// game.json 들이 JSON Schema(schema.ts)를 만족하는지 검사한다.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { checkSchema, gameSchema, schemaSummary } from "./schema.ts";
import { builtinSystems } from "./systems.ts";

// 샘플 게임의 조립된 정의는 tools/game-schema.test.ts 가 그 게임의 시스템(기능 모듈 데이터 포함)으로 만든 스키마로 검사한다

test("tilemap 은 rows 꼴과 {tiled} 꼴 중 하나: 꼴 안의 잘못된 필드도 잡고, 조립 결과에는 rows 꼴만 남는다", () => {
  const schema = gameSchema(builtinSystems);
  const def = JSON.parse(readFileSync("games/sample/platformer/game.gen.json", "utf8"));
  const bad = structuredClone(def);
  bad.tilemap.legend["#"].soild = true; // 오타
  assert.match(checkSchema(schema, bad).join("\n"), /soild: 스키마에 없는 필드/);
  bad.tilemap = { tileSize: "x", legend: {}, rows: [] };
  assert.match(checkSchema(schema, bad).join("\n"), /tileSize: number 이어야 함/);
  bad.tilemap = { tiled: "stage3", rows: [] };
  assert.ok(checkSchema(schema, bad).length > 0, "두 꼴을 섞으면 거부");
  for (const g of readdirSync("games/sample").filter((g) => existsSync(`games/sample/${g}/game.json`))) {
    const d = JSON.parse(readFileSync(`games/sample/${g}/game.gen.json`, "utf8"));
    for (const tm of [d.tilemap, ...Object.values(d.scenes ?? {}).map((s) => (s as { tilemap?: unknown }).tilemap)])
      assert.ok(tm === undefined || (typeof tm === "object" && tm !== null && "rows" in tm && !("tiled" in tm)), `[${g}] 조립 결과 tilemap 은 rows 꼴`);
  }
});

test("스키마 요약은 씬 필드가 최상위 필드와 같은 꼴이면 다시 풀지 않고 `= 이름` 으로 적는다", () => {
  const summary = schemaSummary(gameSchema(builtinSystems));
  const line = (k: string) => summary.split("\n").find((l) => l.startsWith(`${k}?: `)) ?? "";
  assert.match(line("camera"), /^camera\?: \{follow: string/);
  assert.match(line("scenes"), /camera\?: = camera, tilemap\?: = tilemap,/);
  assert.match(line("scenes"), /result\?: "won"\|"lost"/);
  assert.doesNotMatch(line("scenes"), /lookahead/);
  // 이름이 다른 필드는 꼴이 같아도 풀어 쓰고 설명도 남긴다 (camera.deadzone 과 view, post.ripple 과 shake)
  assert.match(line("camera"), /deadzone\?: \{width: number, height: number\} \/\*화면 가운데/);
  assert.doesNotMatch(summary, /= view|= shake|= fx/);
});
