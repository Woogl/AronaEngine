// npm run new: 빈 템플릿으로 새 게임 폴더를 만든다.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { assembleAll } from "./assemble.ts";
import { checkLayout } from "./layout.ts";
import { newGame } from "./new.ts";

test("npm run new: 빈 템플릿은 샘플을 복사하지 않고 구조·조립을 통과한다", () => {
  const root = mkdtempSync(join(tmpdir(), "arona-new-"));
  try {
    mkdirSync(join(root, "games/sample"), { recursive: true });
    const made = newGame(root, "blank", "Blank");
    const dir = join(root, "games/sample/blank");
    assert.ok(made.some((p) => p.endsWith("blank.test.ts")));
    assert.deepEqual(checkLayout(join(root, "games/sample")), []);
    const def = JSON.parse(readFileSync(join(dir, "game.json"), "utf8"));
    assert.equal(def.id, "blank");
    assert.equal(def.title, "Blank");
    assert.ok(!("music" in def) && !("backdrop" in def), "템플릿은 샘플 음악·배경을 갖지 않는다");
    assert.deepEqual(assembleAll(root), []);
    assert.throws(() => newGame(root, "blank"), /이미 있다/);
    assert.throws(() => newGame(root, "Bad_Id"), /소문자/);
    assert.throws(() => newGame(root, "blank", "B", { author: "a" }), /games\/sample\/blank 가 이미 있다/, "커뮤니티 게임도 샘플과 id 가 겹치지 않는다");
    newGame(root, "hop", "Hop", { author: "someone" });
    const hop = JSON.parse(readFileSync(join(root, "games/community/hop/game.json"), "utf8"));
    assert.equal(hop.author, "someone");
    assert.match(readFileSync(join(root, "games/community/hop/CREDITS.md"), "utf8"), /에셋 출처/);
    assert.deepEqual(checkLayout(join(root, "games/community"), true), []);
    assert.deepEqual(assembleAll(root), []);
    // 템플릿 TS 는 new.ts 안의 문자열이라 저장소 tsc 가 못 본다 → 만든 폴더를 엔진·모듈과 함께 타입 검사한다
    for (const d of ["engine", "modules", "node_modules"]) symlinkSync(resolve(d), join(root, d), "junction");
    writeFileSync(join(root, "package.json"), JSON.stringify({ type: "module" }));
    writeFileSync(join(root, "tsconfig.json"), JSON.stringify({ ...JSON.parse(readFileSync("tsconfig.json", "utf8")), include: ["games"] }));
    const tsc = spawnSync(process.execPath, [resolve("node_modules/typescript/bin/tsc"), "-p", root], { encoding: "utf8" });
    assert.equal(tsc.status, 0, tsc.stdout + tsc.stderr);
  } finally {
    rmSync(root, { recursive: true });
  }
});
