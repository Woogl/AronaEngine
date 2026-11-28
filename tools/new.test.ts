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
    cpSync("games/barrage", join(root, "games/barrage"), { recursive: true, filter: (p) => !p.endsWith(".gen.json") && !p.endsWith(".gen.ts") });
    cpSync("baseline.json", join(root, "baseline.json"));
    newGame(root, "new-test-game", "barrage", "My Game");
    const dir = join(root, "games/new-test-game");
    assert.ok(existsSync(join(dir, "new-test-game.test.ts")) && !existsSync(join(dir, "barrage.test.ts")));
    assert.match(readFileSync(join(dir, "new-test-game.test.ts"), "utf8"), /baseline\("new-test-game"\)/);
    const def = JSON.parse(readFileSync(join(dir, "game.json"), "utf8"));
    assert.equal(def.id, "new-test-game");
    assert.equal(def.title, "My Game");
    const base = JSON.parse(readFileSync(join(root, "baseline.json"), "utf8"));
    assert.deepEqual(base["new-test-game"], base.barrage);
    assert.deepEqual(checkLayout(join(root, "games")), []);
    assert.throws(() => newGame(root, "new-test-game", "barrage"), /이미 있다/);
    assert.throws(() => newGame(root, "Bad_Id", "barrage"), /소문자/);
    // 지운 게임의 기준치가 남아 있으면 거부하고, 아무것도 만들지 않는다
    rmSync(dir, { recursive: true });
    assert.throws(() => newGame(root, "new-test-game", "barrage"), /baseline\.json 에 이미/);
    assert.ok(!existsSync(dir));
  } finally {
    rmSync(root, { recursive: true });
  }
});
