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
  const root = mkdtempSync(join(tmpdir(), "arona-asm-"));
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
    assert.match(errs, /prefabs\/bad name\.json: prefabs\/ 에는 <이름>\.json 파일만/);
    assert.match(errs, /prefabs\/notes\.txt: prefabs\/ 에는/);
    assert.match(errs, /sprites\/broken\.json: JSON 파싱 실패/);
  } finally {
    rmSync(root, { recursive: true });
  }
});

test("빈 항목 폴더는 항목을 만들지 않고, game.json 의 항목이 객체가 아니면 오류", () => {
  const root = fixture({ "game.json": JSON.stringify({ id: "x", sprites: [1] }), "scenes/.keep": "" });
  rmSync(join(root, "scenes/.keep"));
  mkdirSync(join(root, "sprites"));
  try {
    const { def, errors } = assembleGame(root);
    assert.equal(def.scenes, undefined);
    assert.match(errors.join("\n"), /game\.json: sprites 는 \{ 이름: 값 \} 객체여야 함/);
  } finally {
    rmSync(root, { recursive: true });
  }
});

test("Tiled: game.json·씬의 tilemap.tiled 가 maps/<이름>.json 을 타일맵으로 바꿔 넣는다", () => {
  const tiled = {
    width: 2, height: 1, tilewidth: 8, tileheight: 8, orientation: "orthogonal", infinite: false,
    tilesets: [{ firstgid: 1, tiles: [{ id: 0, properties: [{ name: "solid", type: "bool", value: true }] }] }],
    layers: [{ type: "tilelayer", name: "t", width: 2, height: 1, data: [1, 0] }, { type: "objectgroup", name: "o", objects: [{ id: 1, type: "hero", x: 12, y: 4, point: true }] }],
  };
  const root = fixture({
    "game.json": JSON.stringify({ id: "x", tilemap: { tiled: "start" } }),
    "scenes/two.json": JSON.stringify({ tilemap: { tiled: "start" } }),
    "maps/start.json": JSON.stringify(tiled),
  });
  try {
    const { def, errors } = assembleGame(root);
    assert.deepEqual(errors, []);
    const want = { tileSize: 8, legend: { "!": { solid: true }, "#": { prefab: "hero" } }, rows: ["!#"] };
    assert.deepEqual(def.tilemap, want);
    assert.deepEqual((def.scenes as Record<string, { tilemap: unknown }>).two.tilemap, want);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
  const broken = fixture({
    "game.json": JSON.stringify({ id: "x", tilemap: { tiled: "nope" }, scenes: { a: { tilemap: { tiled: "bad", rows: [] } }, b: { tilemap: { tiled: "inf" } } } }),
    "maps/inf.json": JSON.stringify({ ...tiled, infinite: true }),
    "maps/spare.json": JSON.stringify(tiled),
  });
  try {
    const errs = assembleGame(broken).errors.join("\n");
    assert.match(errs, /maps\/nope\.json 가 없다/);
    assert.match(errs, /game\.json scenes\.a: tilemap\.tiled 는 maps\/<이름>\.json 의 이름 하나만/);
    assert.match(errs, /maps\/inf\.json: infinite/);
    assert.match(errs, /maps\/spare\.json: 어느 tilemap 도 쓰지 않는 맵/);
  } finally {
    rmSync(broken, { recursive: true, force: true });
  }
});

/** 헤더만 있는 PNG (조립은 서명과 IHDR 의 크기만 읽는다) */
const pngHeader = (width: number, height: number) => {
  const b = Buffer.alloc(33);
  Buffer.from("89504e470d0a1a0a0000000d49484452", "hex").copy(b);
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  return b;
};

test("images/<이름>.png: 정의의 images 에 data URI 와 크기로 들어가고, frame 없는 image 스프라이트는 그림 전체가 된다", () => {
  const png = pngHeader(48, 16);
  const root = fixture({
    "game.json": JSON.stringify({ id: "x", sprites: { whole: { image: "sheet" }, part: { image: "sheet", frame: [16, 0, 16, 16] } } }),
  });
  mkdirSync(join(root, "images"));
  writeFileSync(join(root, "images", "sheet.png"), png);
  try {
    const { def, errors } = assembleGame(root);
    assert.deepEqual(errors, []);
    assert.deepEqual(def.images, { sheet: { src: `data:image/png;base64,${png.toString("base64")}`, width: 48, height: 16 } });
    assert.deepEqual(def.sprites, { whole: { image: "sheet", frame: [0, 0, 48, 16] }, part: { image: "sheet", frame: [16, 0, 16, 16] } });
  } finally {
    rmSync(root, { recursive: true });
  }
});

test("images/: PNG 가 아닌 파일·없는 이미지·쓰지 않는 이미지·game.json 에 직접 쓴 images 는 오류", () => {
  const root = fixture({
    "game.json": JSON.stringify({ id: "x", images: {}, sprites: { a: { image: "gone" } } }),
    "images/fake.png": "not a png",
    "images/notes.txt": "",
  });
  writeFileSync(join(root, "images", "spare.png"), pngHeader(8, 8));
  try {
    const errs = assembleGame(root).errors.join("\n");
    assert.match(errs, /game\.json: images 는 직접 쓰지 않는다/);
    assert.match(errs, /images\/fake\.png: PNG 파일이 아니다/);
    assert.match(errs, /images\/notes\.txt: images\/ 에는 <이름>\.png 파일만/);
    assert.match(errs, /sprites\.a\.image "gone": .*images\/gone\.png 가 없다/);
    assert.match(errs, /images\/spare\.png: 어느 스프라이트도 쓰지 않는 이미지/);
  } finally {
    rmSync(root, { recursive: true });
  }
});
