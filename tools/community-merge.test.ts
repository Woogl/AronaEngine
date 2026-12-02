// tools/community-merge.ts: 커뮤니티 PR 은 자기 게임 폴더 하나만 고치고 올린 사람이 author 일 때만 자동 머지한다.
import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_LISTED_FILES, mergeDecision, type ChangedFile } from "./community-merge.ts";

const files = (...names: string[]): ChangedFile[] => names.map((filename) => ({ filename, status: "added" }));
const fresh = { login: "Alice", baseAuthor: undefined, existed: false };
/** 목록이 전부인 입력 (changedFiles = 목록 길이) */
const full = <T extends { files: ChangedFile[] }>(i: T) => ({ ...i, changedFiles: i.files.length });

test("새 게임: games/community/<id>/ 만 고치고 author 가 PR 을 연 사람(대소문자 무시)이면 머지", () => {
  assert.deepEqual(mergeDecision(full({ ...fresh, files: files("games/community/hop/game.json", "games/community/hop/main.ts"), headAuthor: "alice" })), { id: "hop" });
  assert.match(String(Object.values(mergeDecision(full({ ...fresh, files: files("games/community/hop/game.json"), headAuthor: "bob" })))), /author\("bob"\).*Alice/);
});

test("폴더 밖·두 게임·이름 바꿔 밖으로 옮김·빈 PR 은 머지하지 않는다", () => {
  for (const f of [
    files("games/community/hop/game.json", ".github/workflows/ci.yml"),
    files("games/community/hop/game.json", "games/community/jump/game.json"),
    [{ filename: "games/community/hop/x.ts", status: "renamed", previous_filename: "tools/build.ts" }],
    files("games/community/game.json"),
    files("games/community/Hop/game.json"),
    files("games/sample/hop/game.json"),
    [],
  ])
    assert.ok("reason" in mergeDecision(full({ ...fresh, files: f, headAuthor: "Alice" })), JSON.stringify(f));
});

test("있던 게임: main 의 author 가 PR 을 연 사람이고 author 를 바꾸지 않을 때만 (지우는 PR 도)", () => {
  const upd = { login: "Alice", existed: true, files: files("games/community/hop/systems.ts"), changedFiles: 1 };
  assert.deepEqual(mergeDecision({ ...upd, baseAuthor: "Alice", headAuthor: "Alice" }), { id: "hop" });
  assert.deepEqual(mergeDecision({ ...upd, baseAuthor: "Alice", headAuthor: undefined }), { id: "hop" });
  assert.ok("reason" in mergeDecision({ ...upd, baseAuthor: "Bob", headAuthor: "Bob" }), "남의 게임");
  assert.ok("reason" in mergeDecision({ ...upd, baseAuthor: "Alice", headAuthor: "Bob" }), "author 바꾸기");
  assert.ok("reason" in mergeDecision({ ...upd, baseAuthor: undefined, headAuthor: "Alice" }), "main 에 author 가 없다");
});

test("파일 목록이 PR 의 바뀐 파일 수와 다르거나 목록 API 상한에 닿으면 머지하지 않는다 (목록 밖 파일을 못 본다)", () => {
  const f = files("games/community/hop/game.json");
  assert.ok("reason" in mergeDecision({ ...fresh, files: f, changedFiles: 2, headAuthor: "Alice" }));
  const many = Array.from({ length: MAX_LISTED_FILES }, (_, i) => `games/community/hop/f${i}.png`);
  assert.ok("reason" in mergeDecision(full({ ...fresh, files: files(...many), headAuthor: "Alice" })));
});
