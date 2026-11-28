// 게임 정의 조립: 항목 폴더 합치기, 중복·잘못된 파일 오류, 저장소 게임의 game.gen.json 이 최신인지.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { assembleAll, assembleGame } from "./assemble.ts";

test("저장소 게임의 game.gen.json 이 항목 파일과 일치한다 (아니면 npm run assemble)", () => {
  assert.deepEqual(assembleAll("games", true), []);
});

function fixture(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "ruon-asm-"));
  for (const [p, body] of Object.entries(files)) {
    mkdirSync(join(root, p, ".."), { recursive: true });
    writeFileSync(join(root, p), body);
  }
  return root;
}

test("항목 폴더의 <이름>.json 을 game.json 의 같은 항목에 합치고 $schema 는 뺀다", () => {
  const root = fixture({
    "game.json": JSON.stringify({ id: "x", prefabs: { a: { color: "#f00" } } }),
    "prefabs/b.json": JSON.stringify({ $schema: "../s.json", color: "#0f0" }),
    "scenes/play.json": JSON.stringify({ bgm: "m" }),
  });
  try {
    const { def, errors } = assembleGame(root);
    assert.deepEqual(errors, []);
    assert.deepEqual(def.prefabs, { a: { color: "#f00" }, b: { color: "#0f0" } });
    assert.deepEqual(def.scenes, { play: { bgm: "m" } });
  } finally {
    rmSync(root, { recursive: true });
  }
});

test("같은 이름이 두 곳에 있거나, 잘못된 파일·JSON 이면 오류", () => {
  const root = fixture({
    "game.json": JSON.stringify({ id: "x", prefabs: { a: {} } }),
    "prefabs/a.json": "{}",
    "prefabs/bad name.json": "{}",
    "prefabs/notes.txt": "",
    "sprites/broken.json": "{",
  });
  try {
    const errs = assembleGame(root).errors.join("\n");
    assert.match(errs, /prefabs\/a\.json: "a" 이 game\.json 의 prefabs 에도 있다/);
    assert.match(errs, /prefabs\/bad name\.json: prefabs\/ 에는 <이름>\.json 만/);
    assert.match(errs, /prefabs\/notes\.txt: prefabs\/ 에는/);
    assert.match(errs, /sprites\/broken\.json: JSON 파싱 실패/);
  } finally {
    rmSync(root, { recursive: true });
  }
});
