// npm run new: 빈 템플릿 또는 샘플을 복사해 이름·기준치를 바꾼 새 게임 폴더를 만든다.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { assembleAll } from "./assemble.ts";
import { checkLayout } from "./layout.ts";
import { newGame } from "./new.ts";

test("npm run new: 테스트 파일 이름·baseline 이름·game.json id 를 바꾸고 기준치를 복사한다", () => {
  const root = mkdtempSync(join(tmpdir(), "arona-new-"));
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

test("npm run new (기본): 빈 템플릿은 샘플을 복사하지 않고 구조·조립을 통과한다", () => {
  const root = mkdtempSync(join(tmpdir(), "arona-new-"));
  try {
    mkdirSync(join(root, "games"));
    const made = newGame(root, "blank", undefined, "Blank");
    const dir = join(root, "games/blank");
    assert.ok(made.some((p) => p.endsWith("blank.test.ts")));
    assert.deepEqual(checkLayout(join(root, "games")), []);
    const def = JSON.parse(readFileSync(join(dir, "game.json"), "utf8"));
    assert.equal(def.id, "blank");
    assert.equal(def.title, "Blank");
    assert.ok(!("music" in def) && !("backdrop" in def), "템플릿은 샘플 음악·배경을 갖지 않는다");
    assert.deepEqual(assembleAll(join(root, "games")), []);
    assert.throws(() => newGame(root, "blank"), /이미 있다/);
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
