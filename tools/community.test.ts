// tools/community.ts: 커뮤니티 게임이 목록에 오를 조건 (만든 사람·태그·에셋 출처·크기·PR 범위).
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { communityErrors, creditsErrors, scopeErrors } from "./community.ts";
import { newGame } from "./new.ts";

test("저장소의 커뮤니티 게임이 검사를 통과한다", () => {
  assert.deepEqual(communityErrors(), []);
});

test("CREDITS.md: 에셋마다 허용 라이선스, 가져온 에셋은 출처 주소, 없는 파일 줄은 실패", () => {
  const assets = ["images/hero.png", "audio/theme.ogg"];
  const good = "# 출처\n- images/hero.png: 직접 만듦\n- audio/theme.ogg: CC0 (누군가, https://opengameart.org/x)\n";
  assert.deepEqual(creditsErrors("C", good, assets), []);
  const errs = creditsErrors("C", "- images/hero.png: 모름\n- audio/theme.ogg: CC-BY 4.0\n- images/old.png: CC0 (https://a.b)\n", assets).join("\n");
  assert.match(errs, /라이선스 "모름"/);
  assert.match(errs, /출처 주소/);
  assert.match(errs, /images\/old\.png 는 게임 폴더에 없는/);
  assert.match(creditsErrors("C", "# 출처\n", assets).join("\n"), /images\/hero\.png 의 출처 줄이 없다/);
});

test("새 커뮤니티 게임 PR 은 그 폴더 하나만 고친다 (기존 게임 고치기·엔진 PR 은 상관없다)", () => {
  assert.deepEqual(scopeErrors(["games/community/a/game.json", "games/community/a/CREDITS.md"], ["a"]), []);
  assert.match(scopeErrors(["games/community/a/game.json", "tools/deps.ts"], ["a"]).join(), /community\/a\/ 만 고친다.*tools\/deps\.ts/);
  assert.match(scopeErrors(["games/community/a/game.json", "games/community/b/game.json"], ["a", "b"]).join(), /하나씩/);
  assert.deepEqual(scopeErrors(["engine/sim/world.ts", "games/community/a/game.json"], []), []);
  assert.deepEqual(scopeErrors(["games/community/a/game.json"], ["a"], "Alice", "alice"), [], "author 는 PR 을 연 사람 (대소문자 무시)");
  assert.match(scopeErrors(["games/community/a/game.json"], ["a"], "Alice", "bob").join(), /author 는 PR 을 연 사람의 GitHub 아이디 "Alice"/);
});

test("npm run new --community 템플릿은 검사를 통과하고, author·tags 가 빠지면 실패. 샘플은 author 를 쓰지 않는다", () => {
  const root = mkdtempSync(join(tmpdir(), "arona-community-"));
  try {
    newGame(root, "hop", "Hop", { author: "someone" });
    assert.deepEqual(communityErrors(root), []);
    symlinkSync("../../package.json", join(root, "games/community/hop/link.json"));
    assert.match(communityErrors(root).join(), /link\.json: 심볼릭 링크/);
    rmSync(join(root, "games/community/hop/link.json"));
    const def = JSON.parse(readFileSync(join(root, "games/community/hop/game.json"), "utf8")) as Record<string, unknown>;
    writeFileSync(join(root, "games/community/hop/game.json"), JSON.stringify({ ...def, author: "내 이름" }));
    assert.match(communityErrors(root).join(), /GitHub 아이디/, "author 는 GitHub 아이디 모양");
    writeFileSync(join(root, "games/community/hop/game.json"), JSON.stringify({ id: "hop" }));
    mkdirSync(join(root, "games/sample/s"), { recursive: true });
    writeFileSync(join(root, "games/sample/s/game.json"), JSON.stringify({ id: "s", author: "x" }));
    const errs = communityErrors(root).join("\n");
    assert.match(errs, /community\/hop\/game\.json: 게시자 "author" 에 올리는 사람의 GitHub 아이디/);
    assert.match(errs, /community\/hop\/game\.json: 플레이어용 태그 "tags"/);
    assert.match(errs, /games\/sample\/s\/game\.json: author 는 커뮤니티 게임/);
  } finally {
    rmSync(root, { recursive: true });
  }
});
