// npm run new: 샘플을 복사해 이름·기준치를 바꾼 새 게임 폴더를 만든다.
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { checkLayout } from "./layout.ts";
import { newGame } from "./new.ts";

test("npm run new: 테스트 파일 이름·baseline 이름·game.json id 를 바꾸고 기준치를 복사한다", () => {
  const root = mkdtempSync(join(tmpdir(), "ruon-new-"));
  try {
    cpSync("games/dodge", join(root, "games/dodge"), { recursive: true, filter: (p) => !p.endsWith(".gen.json") && !p.endsWith(".gen.ts") });
    cpSync("baseline.json", join(root, "baseline.json"));
    newGame(root, "my-game", "dodge", "My Game");
    const dir = join(root, "games/my-game");
    assert.ok(existsSync(join(dir, "my-game.test.ts")) && !existsSync(join(dir, "dodge.test.ts")));
    assert.match(readFileSync(join(dir, "my-game.test.ts"), "utf8"), /baseline\("my-game"\)/);
    const def = JSON.parse(readFileSync(join(dir, "game.json"), "utf8"));
    assert.equal(def.id, "my-game");
    assert.equal(def.title, "My Game");
    const base = JSON.parse(readFileSync(join(root, "baseline.json"), "utf8"));
    assert.deepEqual(base["my-game"], base.dodge);
    assert.deepEqual(checkLayout(join(root, "games")), []);
    assert.throws(() => newGame(root, "my-game", "dodge"), /이미 있다/);
    assert.throws(() => newGame(root, "Bad_Id", "dodge"), /소문자/);
  } finally {
    rmSync(root, { recursive: true });
  }
});
