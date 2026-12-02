// 게임 폴더 구조 검사기 테스트.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { checkAllLayouts, checkLayout, requiredFiles } from "./layout.ts";

test("저장소의 games/<분류>/ 가 폴더 구조 규칙을 지킨다", () => {
  assert.deepEqual(checkAllLayouts(), []);
});

function fixture(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "arona-layout-"));
  for (const [path, body] of Object.entries(files)) {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), body);
  }
  return root;
}
const ok = (id: string) => Object.fromEntries(requiredFiles(id).map((f) => [`${id}/${f}`, f === "game.json" ? JSON.stringify({ id }) : ""]));

test("규칙대로면 통과, systems.ts 와 나눈 코드 파일 <이름>.ts 는 선택", () => {
  const root = fixture({ ...ok("demo"), "demo/systems.ts": "", "demo/boss_ai.ts": "", "demo/helpers.ts": "" });
  try {
    assert.deepEqual(checkLayout(root), []);
  } finally {
    rmSync(root, { recursive: true });
  }
});

test("빠진 필수 파일, 모르는 파일/폴더, id 불일치, 잘못된 폴더 이름을 잡는다", () => {
  const files = ok("demo");
  delete files["demo/bots.ts"];
  const root = fixture({ ...files, "demo/Helpers.ts": "", "demo/extra.test.ts": "", "demo/assets/x.txt": "", "Bad_Name/game.json": "{}", "stray.txt": "" });
  writeFileSync(join(root, "demo/game.json"), JSON.stringify({ id: "other" }));
  try {
    const errs = checkLayout(root).join("\n");
    assert.match(errs, /demo\/bots\.ts: 필수 파일이 없음/);
    assert.match(errs, /demo\/Helpers\.ts: 모르는 파일/);
    assert.match(errs, /demo\/extra\.test\.ts: 모르는 파일/);
    assert.match(errs, /demo\/assets: 모르는 폴더/);
    assert.match(errs, /demo\/game\.json: "id" 는 폴더 이름/);
    assert.match(errs, /Bad_Name: 게임 id 는/);
    assert.match(errs, /stray\.txt: .+\/ 에는 게임 폴더만/);
  } finally {
    rmSync(root, { recursive: true });
  }
});

test("thumbnail.png 는 game.json 의 thumbnail.image 선언과 짝이 맞아야 한다", () => {
  const declared = JSON.stringify({ id: "demo", thumbnail: { image: "thumbnail.png" } });
  const a = fixture({ ...ok("demo"), "demo/game.json": declared, "demo/thumbnail.png": "" });
  const b = fixture({ ...ok("demo"), "demo/game.json": declared });
  const c = fixture({ ...ok("demo"), "demo/thumbnail.png": "" });
  try {
    assert.deepEqual(checkLayout(a), []);
    assert.match(checkLayout(b).join("\n"), /thumbnail\.png: .*파일이 없음/);
    assert.match(checkLayout(c).join("\n"), /thumbnail\.png: 쓰려면/);
  } finally {
    for (const r of [a, b, c]) rmSync(r, { recursive: true });
  }
});

test("항목 폴더(prefabs/ 등)와 game.gen.json 은 허용, 안에는 <이름>.json 만", () => {
  const root = fixture({ ...ok("demo"), "demo/game.gen.json": "{}", "demo/prefabs/hero.json": "{}", "demo/scenes/title.json": "{}", "demo/prefabs/readme.md": "" });
  try {
    const errs = checkLayout(root);
    assert.deepEqual(errs.length, 1);
    assert.match(errs[0], /demo\/prefabs\/readme\.md: prefabs\/ 에는 <이름>\.json 파일만/);
  } finally {
    rmSync(root, { recursive: true });
  }
});

test("가져온 그림 폴더 images/ 는 허용, 안에는 <이름>.png 와 Aseprite 의 <이름>.json 만", () => {
  const root = fixture({ ...ok("demo"), "demo/images/hero.png": "", "demo/images/hero.json": "{}", "demo/images/Bad.png": "", "demo/images/hero.aseprite": "" });
  try {
    const errs = checkLayout(root).sort();
    assert.equal(errs.length, 2);
    assert.match(errs[0], /demo\/images\/Bad\.png: images\/ 에는 <이름>\.png·<이름>\.json 파일만/);
    assert.match(errs[1], /demo\/images\/hero\.aseprite: images\/ 에는 <이름>\.png·<이름>\.json 파일만/);
  } finally {
    rmSync(root, { recursive: true });
  }
});

test("가져온 모델 폴더 models/ 는 허용, 안에는 glTF 파일(.glb·.gltf 와 그 .bin·그림)만", () => {
  const root = fixture({ ...ok("demo"), "demo/models/fox.glb": "", "demo/models/tree.gltf": "{}", "demo/models/tree.bin": "", "demo/models/tree.png": "", "demo/models/Bad.glb": "", "demo/models/fox.blend": "" });
  try {
    const errs = checkLayout(root).sort();
    assert.equal(errs.length, 2);
    assert.match(errs[0], /demo\/models\/Bad\.glb: models\/ 에는/);
    assert.match(errs[1], /demo\/models\/fox\.blend: models\/ 에는/);
  } finally {
    rmSync(root, { recursive: true });
  }
});

test("Tiled 맵 폴더 maps/ 는 허용, 안에는 <이름>.json 만 (.tmx·.tsx 는 안 된다)", () => {
  const root = fixture({ ...ok("demo"), "demo/maps/stage3.json": "{}", "demo/maps/stage3.tmx": "", "demo/maps/Bad.json": "{}" });
  try {
    assert.deepEqual(checkLayout(root).sort(), [
      `${root}/demo/maps/Bad.json: maps/ 에는 <이름>.json 파일만 둔다 (이름은 소문자·숫자·_)`.replaceAll("\\", "/"),
      `${root}/demo/maps/stage3.tmx: maps/ 에는 <이름>.json 파일만 둔다 (이름은 소문자·숫자·_)`.replaceAll("\\", "/"),
    ].map((e) => e.replace(root.replaceAll("\\", "/"), root)).sort());
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("커뮤니티 게임은 CREDITS.md 가 필수이고, 샘플과 id 가 겹치거나 사이트가 쓰는 이름이면 실패", () => {
  const files = ok("demo");
  const root = fixture({ ...Object.fromEntries(Object.entries(files).map(([k, v]) => [`games/sample/${k}`, v])), ...Object.fromEntries(Object.entries(files).map(([k, v]) => [`games/community/${k}`, v])) });
  mkdirSync(join(root, "games/community/index"));
  mkdirSync(join(root, "games/demo")); // 분류 폴더 없이 games/ 바로 아래 둔 게임
  try {
    const errs = checkAllLayouts(root).join("\n");
    assert.match(errs, /games\/community\/demo\/CREDITS\.md: 필수 파일이 없음/);
    assert.match(errs, /games\/community\/demo: games\/sample\/demo 와 id 가 겹친다/);
    assert.match(errs, /games\/demo: games\/ 에는 분류 폴더\(sample·community·local\)만 둔다/);
    assert.match(errs, /games\/community\/index: "index" 는 배포 사이트가 쓰는 이름/);
    assert.doesNotMatch(errs, /games\/sample\/demo\/CREDITS/, "샘플은 docs/credits.md 를 쓴다");
  } finally {
    rmSync(root, { recursive: true });
  }
});
