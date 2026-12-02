// 게임 정의 조립: 항목 폴더 합치기, 중복·잘못된 파일 오류, 저장소 게임의 game.gen.json 이 최신인지.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { assembleAll, assembleGame, componentsSource, systemsSource, usedModules } from "./assemble.ts";
import { newGame } from "./new.ts";
import { emits, system } from "../engine/sim/params.ts";

test("저장소 게임의 game.gen.json 이 항목 파일과 일치한다 (아니면 npm run assemble)", () => {
  assert.deepEqual(assembleAll(".", true), []);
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
    "game.json": JSON.stringify({ schemaVersion: 1, id: "x", prefabs: { a: { color: "#f00" } } }),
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
    "game.json": JSON.stringify({ schemaVersion: 1, id: "x", prefabs: { a: {} } }),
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
  const root = fixture({ "game.json": JSON.stringify({ schemaVersion: 1, id: "x", sprites: [1] }), "scenes/.keep": "" });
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
    "game.json": JSON.stringify({ schemaVersion: 1, id: "x", tilemap: { tiled: "start" } }),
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
    "game.json": JSON.stringify({ schemaVersion: 1, id: "x", tilemap: { tiled: "nope" }, scenes: { a: { tilemap: { tiled: "bad", rows: [] } }, b: { tilemap: { tiled: "inf" } } } }),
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

test("도시 레시피: tilemap.city 가 maps/<이름>.json 을 타일맵으로 바꾸고, 흩뿌린 프리팹은 그 씬의 initial 뒤에 붙는다", () => {
  const roads = Object.fromEntries(["ew", "ns", "nesw", "esw", "nsw", "new", "nes", "es", "sw", "ne", "nw"].map((k) => [k, "+"]));
  const city = { tileSize: 10, legend: { "+": { prefab: "road" }, h: { prefab: "house" } }, seed: 1, blocks: [1, 1], lot: [1, 1], roads, zones: [{ north: "h", south: "h", inner: "h" }], scatter: [{ prefab: "lamp", on: "h" }] };
  const root = fixture({
    "game.json": JSON.stringify({ schemaVersion: 1, id: "x", scenes: { play: { initial: [{ prefab: "hero", pos: { x: 1, y: 1 } }], tilemap: { city: "town" } } } }),
    "maps/town.json": JSON.stringify(city),
  });
  try {
    const { def, errors } = assembleGame(root);
    assert.deepEqual(errors, []);
    const play = (def.scenes as Record<string, { tilemap: unknown; initial: unknown }>).play;
    assert.deepEqual(play.tilemap, { tileSize: 10, legend: city.legend, rows: ["+++", "+h+", "+++"] });
    assert.deepEqual(play.initial, [{ prefab: "hero", pos: { x: 1, y: 1 } }, { prefab: "lamp", pos: { x: 15, y: 15 } }]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
  const broken = fixture({ "game.json": JSON.stringify({ schemaVersion: 1, id: "x", tilemap: { city: "town" }, scenes: { a: { tilemap: { city: "bad" } } } }), "maps/town.json": JSON.stringify(city), "maps/bad.json": JSON.stringify({ ...city, seed: "a" }) });
  try {
    const errs = assembleGame(broken).errors.join("\n");
    assert.match(errs, /maps\/bad\.json: seed: 0 이상/);
    assert.match(errs, /game\.json: tilemap\.city "town" 의 scatter 는 씬이 있는 게임에서는 씬의 tilemap 에 둔다/);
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
    "game.json": JSON.stringify({ schemaVersion: 1, id: "x", sprites: { whole: { image: "sheet" }, part: { image: "sheet", frame: [16, 0, 16, 16] } } }),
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
    "game.json": JSON.stringify({ schemaVersion: 1, id: "x", images: {}, sprites: { a: { image: "gone" } } }),
    "images/fake.png": "not a png",
    "images/notes.txt": "",
  });
  writeFileSync(join(root, "images", "spare.png"), pngHeader(8, 8));
  try {
    const errs = assembleGame(root).errors.join("\n");
    assert.match(errs, /game\.json: images 는 직접 쓰지 않는다/);
    assert.match(errs, /images\/fake\.png: PNG 파일이 아니다/);
    assert.match(errs, /images\/notes\.txt: images\/ 에는 <이름>\.png 와 Aseprite 가 내보낸 <이름>\.json 만/);
    assert.match(errs, /sprites\.a\.image "gone": .*images\/gone\.png 가 없다/);
    assert.match(errs, /images\/spare\.png: 어느 스프라이트도 쓰지 않는 이미지/);
  } finally {
    rmSync(root, { recursive: true });
  }
});

test("images/<이름>.json (Aseprite): 프레임·태그가 스프라이트·애니메이션으로 들어가고, 그 이미지는 쓰는 것으로 친다", () => {
  const ase = { frames: [0, 1].map((i) => ({ frame: { x: i * 16, y: 0, w: 16, h: 16 }, duration: 100 + i * 50 })), meta: { frameTags: [{ name: "run", from: 0, to: 1, direction: "forward" }] } };
  const root = fixture({
    "game.json": JSON.stringify({ schemaVersion: 1, id: "x", sprites: { dot: { pixels: ["a"], palette: { a: "#fff" } } }, prefabs: { hero: { sprite: "hero_run" } } }),
    "images/hero.json": JSON.stringify(ase),
  });
  writeFileSync(join(root, "images", "hero.png"), pngHeader(32, 16));
  try {
    const { def, errors } = assembleGame(root);
    assert.deepEqual(errors, []);
    assert.deepEqual(Object.keys(def.sprites as object), ["dot", "hero_0", "hero_1"]);
    assert.deepEqual(def.animations, { hero_run: { frames: ["hero_0", "hero_1"], frameMs: [100, 150] } });
    assert.deepEqual(Object.keys(def.images as object), ["hero"]);
  } finally {
    rmSync(root, { recursive: true });
  }
});

test("images/<이름>.json: 짝 PNG 가 없거나, 만든 이름이 이미 있거나, 가져올 수 없는 내보내기면 오류", () => {
  const frame = (trimmed: boolean) => ({ frames: [{ frame: { x: 0, y: 0, w: 8, h: 8 }, duration: 100, trimmed }] });
  const root = fixture({
    "game.json": JSON.stringify({ schemaVersion: 1, id: "x", sprites: { hero_0: { pixels: ["a"], palette: { a: "#fff" } } } }),
    "images/hero.json": JSON.stringify(frame(false)),
    "images/lone.json": JSON.stringify(frame(false)),
    "images/cut.json": JSON.stringify(frame(true)),
    "images/broken.json": "{",
    "images/num.json": JSON.stringify({ ...frame(false), meta: { frameTags: [{ name: "0", from: 0, to: 0 }] } }),
    "images/fake.json": JSON.stringify(frame(false)),
    "images/fake.png": "not a png",
  });
  for (const n of ["hero", "cut", "broken", "num"]) writeFileSync(join(root, "images", `${n}.png`), pngHeader(8, 8));
  try {
    const errs = assembleGame(root).errors.join("\n");
    assert.match(errs, /images\/hero\.json: sprites "hero_0" 이 game\.json 이나 sprites\/ 에도 있다/);
    assert.match(errs, /images\/lone\.json: 짝이 되는 lone\.png 가 없다/);
    assert.match(errs, /images\/cut\.json: frames\[0\]: 잘린\(Trim\) 프레임은 안 된다/);
    assert.match(errs, /images\/broken\.json: JSON 파싱 실패/);
    assert.match(errs, /images\/num\.json: "num_0" 이 스프라이트와 애니메이션 양쪽 이름이 된다/);
    assert.match(errs, /images\/fake\.png: PNG 파일이 아니다/);
    assert.doesNotMatch(errs, /fake\.png 가 없다/);
  } finally {
    rmSync(root, { recursive: true });
  }
});

test("시스템 목록: game.json(씬 포함)이 use 로 켠 기능 모듈만 import 하고, 게임 전용 시스템은 systems.ts 가 있을 때만", () => {
  const def = { systems: [{ use: "move" }, { use: "inputMove" }], scenes: { play: { systems: [{ use: "jump" }, { use: "rules" }] } } };
  assert.deepEqual(usedModules(def), ["input-move", "jump"]);
  const src = systemsSource(def, true);
  assert.match(src, /import \{ systems as inputMoveModule \} from "\.\.\/\.\.\/\.\.\/engine\/modules\/input-move\/index\.ts";/);
  assert.match(src, /import \{ systems as own \} from "\.\/systems\.ts";/);
  assert.match(src, /\{ \.\.\.builtinSystems, \.\.\.inputMoveModule, \.\.\.jumpModule, \.\.\.own \}/);
  assert.doesNotMatch(src, /modules\/patrol/);
  assert.doesNotMatch(systemsSource({ systems: [{ use: "move" }] }, false), /own|modules\//);
});

test("이벤트 상수 E: 게임 전용 시스템이 emits 파라미터로 내는 이벤트도 들어간다", () => {
  const gameSystems = { reachFlag: system({ event: emits() }, "깃발에 닿으면 event", () => {}) };
  const def = { systems: [{ use: "reachFlag", with: { event: "checkpoint" } }] };
  assert.doesNotMatch(componentsSource(def), /"checkpoint": "checkpoint"/);
  assert.match(componentsSource(def, gameSystems), /"checkpoint": "checkpoint"/);
});

test("audio/<이름>.ogg·mp3·wav: 정의의 audio 에 data URI 로 들어가고 sounds·music 의 file 이 가리킨다", () => {
  const ogg = Buffer.from("OggS\0\x02rest", "latin1"), wav = Buffer.from("RIFF\0\0\0\0WAVEfmt ", "latin1"), mp3 = Buffer.from("ID3\x04\0\0", "latin1");
  const root = fixture({
    "game.json": JSON.stringify({ schemaVersion: 1, id: "x", sounds: { boom: { file: "boom" }, ping: { file: "ping" } }, music: { song: { file: "song", bpm: 120 } } }),
  });
  mkdirSync(join(root, "audio"));
  writeFileSync(join(root, "audio", "song.ogg"), ogg);
  writeFileSync(join(root, "audio", "boom.wav"), wav);
  writeFileSync(join(root, "audio", "ping.mp3"), mp3);
  try {
    const { def, errors } = assembleGame(root);
    assert.deepEqual(errors, []);
    assert.deepEqual(def.audio, {
      boom: { src: `data:audio/wav;base64,${wav.toString("base64")}` },
      ping: { src: `data:audio/mpeg;base64,${mp3.toString("base64")}` },
      song: { src: `data:audio/ogg;base64,${ogg.toString("base64")}` },
    });
  } finally {
    rmSync(root, { recursive: true });
  }
});

test("audio/: 형식이 다른 파일·없는 파일·쓰지 않는 파일·같은 이름 둘·game.json 에 직접 쓴 audio 는 오류", () => {
  const root = fixture({
    "game.json": JSON.stringify({ schemaVersion: 1, id: "x", audio: {}, sounds: { a: { file: "gone" }, b: { file: "fake" }, c: { file: "twin" } } }),
    "audio/fake.ogg": "not ogg",
    "audio/notes.txt": "",
    "audio/twin.ogg": "OggS",
    "audio/twin.wav": "RIFF\0\0\0\0WAVE",
    "audio/spare.ogg": "OggS",
  });
  try {
    const errs = assembleGame(root).errors.join("\n");
    assert.match(errs, /game\.json: audio 는 직접 쓰지 않는다/);
    assert.match(errs, /audio\/fake\.ogg: ogg 파일이 아니다/);
    assert.match(errs, /audio\/notes\.txt: audio\/ 에는 <이름>\.ogg·mp3·wav 만/);
    assert.match(errs, /audio\/twin\.wav: 같은 이름 "twin"/);
    assert.match(errs, /sounds\.a\.file "gone": .*audio\/gone\.ogg·mp3·wav 가 없다/);
    assert.match(errs, /audio\/spare: 어느 sounds·music 도 쓰지 않는/);
  } finally {
    rmSync(root, { recursive: true });
  }
});

test("배포 빌드 조립(siteEvents): 커뮤니티 게임의 systems.ts 를 실행하지 않고 게임 전용 이벤트 이름은 받은 데이터로 E 에 넣는다", () => {
  const root = mkdtempSync(join(tmpdir(), "arona-site-"));
  try {
    newGame(root, "hop", "Hop", { author: "someone" });
    writeFileSync(join(root, "games/community/hop/systems.ts"), 'throw new Error("커뮤니티 코드가 실행됐다");\n');
    assert.match(assembleAll(root).join(), /커뮤니티 코드가 실행됐다/, "보통 조립은 systems.ts 를 읽는다");
    assert.deepEqual(assembleAll(root, false, { hop: ["hopLanded", 3] }), []);
    assert.match(readFileSync(join(root, "games/community/hop/components.gen.ts"), "utf8"), /"hopLanded": "hopLanded"/);
  } finally {
    rmSync(root, { recursive: true });
  }
});
