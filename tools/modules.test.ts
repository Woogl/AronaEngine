// 기능 모듈 폴더 규칙: 모듈·게임 시스템 데이터(dataMap) 키가 엔진 항목·다른 모듈과 겹치면 거부한다.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { gameSystemErrors, moduleErrors } from "./modules.ts";

const params = pathToFileURL(resolve("engine/sim/params.ts")).href;
const withData = (name: string, key: string) =>
  `import { dataMap, str, system } from "${params}";\nexport const systems = { ${name}: system({}, "t", () => {}, { data: [dataMap("${key}", str(), "t")] }) };\n`;

test("모듈·게임 시스템 데이터 키가 엔진 game.json 항목이나 다른 모듈과 겹치면 거부한다", async () => {
  const root = mkdtempSync(join(tmpdir(), "arona-modules-"));
  try {
    for (const [dir, body] of [["one", withData("oneSys", "notes")], ["two", withData("twoSys", "notes")], ["three", withData("threeSys", "prefabs")]]) {
      mkdirSync(join(root, "engine", "modules", dir), { recursive: true });
      writeFileSync(join(root, "engine", "modules", dir, "index.ts"), body);
    }
    const errs = (await moduleErrors(root)).join("\n");
    assert.match(errs, /engine\/modules\/two: 데이터 키 "notes" 가 engine\/modules\/one 와 겹친다/);
    assert.match(errs, /modules\/three: 데이터 키 "prefabs" 가 엔진 game.json 항목 와 겹친다/);
    assert.doesNotMatch(errs, /modules\/one:/);
    mkdirSync(join(root, "games", "sample", "g"), { recursive: true });
    writeFileSync(join(root, "games", "sample", "g", "game.json"), "{}");
    writeFileSync(join(root, "games", "sample", "g", "systems.ts"), withData("gameSys", "memo"));
    assert.deepEqual(await gameSystemErrors(root), []); // 게임 시스템도 data 를 가질 수 있다
    mkdirSync(join(root, "games", "sample", "h"), { recursive: true }); // 다른 파일: 같은 경로는 import 캐시가 옛 모듈을 돌려준다
    writeFileSync(join(root, "games", "sample", "h", "game.json"), "{}");
    writeFileSync(join(root, "games", "sample", "h", "systems.ts"), withData("otherSys", "notes"));
    assert.match((await gameSystemErrors(root)).join("\n"), /games\/sample\/h\/systems.ts: 시스템 otherSys 의 데이터 키 "notes" 가 engine\/modules\/(one|two) 와 겹친다/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
