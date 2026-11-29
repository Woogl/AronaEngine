// 게임 뿌리(games·games-local) 찾기: 없는 뿌리는 건너뛰고, 같은 id 가 두 곳에 있으면 오류
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { gameDir, gameIds, gameRoots } from "./game-roots.ts";

function inTemp(dirs: string[], run: () => void) {
  const root = mkdtempSync(join(tmpdir(), "roots-"));
  const cwd = process.cwd();
  for (const d of dirs) {
    mkdirSync(join(root, d), { recursive: true });
    writeFileSync(join(root, d, "game.json"), "{}");
  }
  process.chdir(root);
  try {
    run();
  } finally {
    process.chdir(cwd);
    rmSync(root, { recursive: true, force: true });
  }
}

test("게임 뿌리: games-local 이 없으면 games 만, 있으면 둘 다 (games 먼저)", () => {
  inTemp(["games/a"], () => {
    assert.deepEqual(gameRoots(), ["games"]);
    assert.deepEqual(gameIds(), ["a"]);
  });
  inTemp(["games/b", "games-local/a"], () => {
    assert.deepEqual(gameIds(), ["b", "a"]);
    assert.equal(gameDir("a"), "games-local/a");
    assert.equal(gameDir("b"), "games/b");
  });
});

test("게임 뿌리: 같은 id 가 games 와 games-local 에 둘 다 있으면 오류", () => {
  inTemp(["games/a", "games-local/a"], () => assert.throws(() => gameIds(), /같은 게임 id/));
});
