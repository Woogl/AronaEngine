// Tiled 맵 가져오기: 손으로 쓴 작은 Tiled JSON 맵으로 타일·오브젝트·오류를 확인한다.
import assert from "node:assert/strict";
import { test } from "node:test";
import { tiledToTilemap } from "./tiled.ts";

const GROUND = [0, 0, 0, 3, 3, 0, 0, 0, 2, 0, 0, 0, 1, 1, 1, 1, 4, 1];
const prop = (name: string, value: unknown, type = typeof value === "boolean" ? "bool" : "string") => ({ name, type, value });
/** 6×3 맵, 칸 16px. 타일셋 firstgid 1: 0=풀(solid), 1=오르막, 2=발판(platform), 3=가시(hazard, tags) */
const map = (over: Record<string, unknown> = {}) => ({
  type: "map",
  version: "1.10",
  tiledversion: "1.10.2",
  orientation: "orthogonal",
  renderorder: "right-down",
  infinite: false,
  width: 6,
  height: 3,
  tilewidth: 16,
  tileheight: 16,
  tilesets: [
    {
      firstgid: 1,
      name: "ground",
      tilewidth: 16,
      tileheight: 16,
      tilecount: 4,
      columns: 4,
      tiles: [
        { id: 0, properties: [prop("solid", true), prop("sprite", "grass")] },
        { id: 1, properties: [prop("slope", "up"), prop("sprite", "grass_up")] },
        { id: 2, properties: [prop("platform", true), prop("color", "#a0522d")] },
        { id: 3, properties: [prop("hazard", true), prop("tags", "spike, sharp")] },
      ],
    },
  ],
  layers: [
    { id: 1, name: "ground", type: "tilelayer", width: 6, height: 3, x: 0, y: 0, opacity: 1, visible: true, data: GROUND },
    {
      id: 2,
      name: "things",
      type: "objectgroup",
      objects: [
        { id: 1, name: "", type: "player", x: 8, y: 8, width: 0, height: 0, point: true, rotation: 0, visible: true }, // 점: 칸 (0, 0)
        { id: 2, name: "", class: "coin", x: 48, y: 16, width: 16, height: 16, rotation: 0, visible: true }, // 사각형 (class): 위 왼쪽 기준, 중심 (56, 24) → 칸 (3, 1)
        { id: 3, name: "", type: "coin", gid: 1, x: 80, y: 16, width: 16, height: 16, rotation: 0, visible: true }, // 타일 오브젝트: 아래 왼쪽 기준, 중심 (88, 8) → 칸 (5, 0)
      ],
    },
  ],
  ...over,
});

test("Tiled: 타일 속성이 legend 한 칸, 오브젝트 type·class 가 프리팹 마커, 처음 나온 칸 순서로 문자", () => {
  const { tilemap, errors } = tiledToTilemap(map());
  assert.deepEqual(errors, []);
  assert.deepEqual(tilemap, {
    tileSize: 16,
    legend: {
      "!": { prefab: "player" },
      "#": { platform: true, color: "#a0522d" },
      $: { prefab: "coin" },
      "%": { slope: "up", sprite: "grass_up" },
      "&": { solid: true, sprite: "grass" },
      "'": { hazard: true, tags: ["spike", "sharp"] },
    },
    rows: ["!  ##$", "  %$  ", "&&&&'&"],
  });
  assert.deepEqual(tiledToTilemap(map()), tiledToTilemap(map()), "같은 입력이면 같은 결과");
});

test("Tiled: 지원하지 않는 것은 이유와 함께 오류 (타일맵을 만들지 않는다)", () => {
  const bad = (over: Record<string, unknown>, pattern: RegExp) => {
    const r = tiledToTilemap(map(over));
    assert.equal(r.tilemap, undefined);
    assert.match(r.errors.join(" / "), pattern);
  };
  const ground = map().layers[0];
  const things = map().layers[1];
  bad({ infinite: true }, /무한 맵/);
  bad({ orientation: "isometric" }, /직교/);
  bad({ tileheight: 8 }, /tilewidth·tileheight/);
  bad({ tilesets: [{ firstgid: 1, source: "ground.tsx" }] }, /외부 타일셋/);
  bad({ layers: [{ ...ground, data: "AAAA", encoding: "base64" }] }, /CSV/);
  bad({ layers: [{ ...ground, data: [...GROUND.slice(0, 17), 0x80000001] }] }, /뒤집거나 돌렸다/);
  bad({ layers: [{ ...ground, data: [...GROUND.slice(0, 17), 9] }] }, /gid 9 에 속성이 없다/);
  bad({ layers: [{ ...ground, data: GROUND.slice(1) }] }, /크기가 맵/);
  bad({ layers: [ground, { ...things, objects: [{ id: 9, type: "coin", x: 8, y: 40, width: 0, height: 0, point: true }] }] }, /이미 다른 타일·오브젝트/);
  bad({ layers: [ground, { ...things, objects: [{ id: 9, type: "", x: 8, y: 8, point: true }] }] }, /프리팹 이름이 없다/);
  bad({ layers: [ground, { ...things, objects: [{ id: 9, type: "coin", x: 200, y: 8, point: true }] }] }, /맵 밖/);
  bad({ layers: [{ id: 3, name: "g", type: "group", layers: [] }] }, /층 종류 group/);
  const tilesets = map().tilesets;
  bad({ tilesets: [{ ...tilesets[0], tiles: [{ id: 0, properties: [prop("bouncy", true)] }] }] }, /모르는 속성 bouncy/);
  bad({ tilesets: [{ ...tilesets[0], tiles: [{ id: 0, properties: [prop("slope", "left")] }] }] }, /모르는 속성 slope/);
  bad({ tilesets: [{ ...tilesets[0], tiles: [{ id: 0, properties: [prop("sprite", "grass.png", "file")] }] }] }, /모르는 속성 sprite.*file 형/);
  bad({ tilesets: [{ ...tilesets[0], tiles: [{ id: 0, properties: [prop("solid", 1, "int")] }] }] }, /모르는 속성 solid.*int 형/);
  bad({ layers: [{ ...ground, visible: false }] }, /숨긴 층/);
  bad({ layers: [ground, { ...things, objects: [{ id: 9, type: "coin", x: 8, y: 8, point: true, visible: false }] }] }, /숨긴 오브젝트/);
  bad({ layers: [ground, { ...things, offsetx: 16 }] }, /층 오프셋/);
  bad({ layers: [ground, { ...things, objects: [{ id: 9, type: "coin", x: 8, y: 8, width: 16, height: 16, rotation: 45 }] }] }, /회전한 오브젝트/);
  bad({ layers: [{ ...ground, data: [...GROUND.slice(0, 17), 0x10000001] }] }, /뒤집거나 돌렸다/);
});

test("Tiled: color 형 속성(#AARRGGBB)은 엔진의 #RRGGBBAA 로, 타일셋이 여럿이면 firstgid 로 나눈다, 속성 순서가 달라도 같은 칸", () => {
  const two = map({
    tilesets: [
      ...map().tilesets,
      { firstgid: 5, name: "deco", tiles: [{ id: 0, properties: [prop("color", "#80ff0000", "color")] }, { id: 1, properties: [prop("sprite", "grass"), prop("solid", true)] }] },
    ],
    layers: [{ ...map().layers[0], data: [5, 0, 0, 0, 0, 6, ...GROUND.slice(6)] }],
  });
  const { tilemap, errors } = tiledToTilemap(two);
  assert.deepEqual(errors, []);
  assert.ok(tilemap);
  assert.deepEqual(tilemap.legend["!"], { color: "#ff000080" });
  const ch = tilemap.rows[0][5];
  assert.deepEqual(tilemap.legend[ch], { solid: true, sprite: "grass" }, "속성 순서만 다른 풀 타일은 첫 풀과 같은 문자");
  assert.equal(tilemap.rows[2][0], ch);
});

test("Tiled: z 속성이 있는 타일 층은 그리기 전용 층 (parallaxx → parallax), z 없는 층들은 본 층으로 합친다", () => {
  const ground = map().layers[0];
  const deco = (z: number, data: number[], over: Record<string, unknown> = {}) => ({ ...ground, id: 5 + z, name: `deco${z}`, data, properties: [{ name: "z", type: "int", value: z }], ...over });
  const tilesets = [{ ...map().tilesets[0], tiles: [...map().tilesets[0].tiles, { id: 4, properties: [prop("sprite", "bush")] }] }];
  const back = [5, 5, 5, 5, 5, 5, ...Array(12).fill(0)];
  const front = [...Array(12).fill(0), 0, 0, 5, 0, 0, 0];
  const { tilemap, errors } = tiledToTilemap(map({ tilesets, layers: [deco(-1, back, { parallaxx: 0.5, parallaxy: 0.5 }), ...map().layers, deco(1, front)] }));
  assert.deepEqual(errors, []);
  assert.ok(tilemap);
  assert.deepEqual(tilemap.rows, ["!  ##$", "  %$  ", "&&&&'&"], "본 층은 그대로 (같은 칸에 그리기 층 타일이 있어도 겹침 오류가 아니다)");
  const bush = Object.entries(tilemap.legend).find(([, t]) => t.sprite === "bush")?.[0];
  assert.deepEqual(tilemap.layers, [
    { rows: [bush?.repeat(6), "      ", "      "], z: -1, parallax: 0.5 },
    { rows: ["      ", "      ", `  ${bush}   `], z: 1 },
  ]);
  const bad = (layers: unknown[], pattern: RegExp) => assert.match(tiledToTilemap(map({ tilesets, layers })).errors.join(" / "), pattern);
  bad([{ ...ground, parallaxx: 0.5, parallaxy: 0.5 }], /시차.*z 속성이 있는/);
  bad([deco(1, back, { parallaxx: 0.5, parallaxy: 1 })], /parallaxx·parallaxy 가 다르다/);
  bad([{ ...ground, properties: [{ name: "depth", type: "int", value: 1 }] }], /모르는 층 속성 depth/);
  bad([ground, { ...map().layers[1], properties: [{ name: "z", type: "int", value: 1 }] }], /z 속성은 타일 층에만/);
  const anim = [{ ...map().tilesets[0], tiles: [{ id: 0, properties: [prop("sprite", "a")], animation: [{ tileid: 0, duration: 100 }] }] }];
  assert.match(tiledToTilemap(map({ tilesets: anim })).errors.join(" / "), /Tiled 타일 애니메이션은 안 된다/);
});
