// 그리기 목록(draw.ts)과 WebGPU 색 해석: 백엔드와 무관하게 같은 화면이 나오도록 목록 자체를 검사한다.
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildFrame, tileSprite } from "./draw.ts";
import { core, numCol } from "./ecs.ts";
import { triangulate } from "./picture.ts";
import { buildAtlas, parseColor } from "../browser/render-atlas.ts";
import { builtinSystems } from "./systems.ts";
import { validateDef } from "./validate.ts";
import { createState } from "./world.ts";
import type { GameDef, State } from "./types.ts";

const px = (c: string) => ({ pixels: [c + c, c + c], palette: { a: "#f00", b: "#0f0" } });
const def = (patch: Partial<GameDef> = {}): GameDef => ({
  id: "t",
  title: "t",
  description: "t",
  tickRate: 10,
  world: { width: 100, height: 80, background: "#123" },
  actions: {},
  vars: { score: 7 },
  components: { hero: {} },
  sprites: { a: { pixels: Array(20).fill("a".repeat(20)), palette: { a: "#f00" } }, b: px("b") }, // a: 20x20
  prefabs: { hero: { components: { hero: {} }, sprite: "a", collider: { w: 10, h: 10 }, facing: -1 }, dot: { collider: { shape: "circle", w: 6, h: 6 }, color: "#0f0" } },
  initial: [{ prefab: "hero", pos: { x: 50, y: 40 } }, { prefab: "dot", pos: { x: 10, y: 10 } }],
  systems: [],
  hud: [{ text: "SCORE {score}", x: 90, y: 12, align: "right", size: 10 }],
  ...patch,
});

test("view.expand: 창 비율에 맞춰 view 둘레를 더 그리고, view 는 가운데에, HUD 는 가까운 화면 가장자리에 붙는다 (안 켜면 그대로)", () => {
  const d = def({ view: { width: 100, height: 80, expand: true } }), s = createState(d, 1), measure = (t: string) => t.length * 5;
  const wide = buildFrame(d, s, { aspect: 2, measure }); // 160×80: 좌우로 30 씩 더
  assert.deepEqual([wide.width, wide.height], [160, 80]);
  assert.deepEqual(wide.cmds[0], { k: "rect", x: 0, y: 0, w: 160, h: 80, color: "#123" }, "넓힌 화면 전체를 칠한다");
  const sp = wide.cmds[1];
  assert.ok(sp.k === "sprite" && sp.x === 40 + 30 && sp.y === 25, "월드는 view 만큼 가운데로 옮겨 그린다");
  const tx = wide.cmds.at(-1);
  assert.ok(tx?.k === "text" && tx.x === 90 + 60 - 35 && tx.y === 12, "오른쪽 1/3 의 HUD 는 오른쪽 끝에 붙는다");
  const tall = buildFrame(d, s, { aspect: 0.5, measure }); // 100×200: 위아래로 60 씩 더
  assert.deepEqual([tall.width, tall.height], [100, 200]);
  const tt = tall.cmds.at(-1);
  assert.ok(tt?.k === "text" && tt.y === 12, "위 1/3 의 HUD 는 위 끝에 남는다");
  assert.deepEqual(buildFrame(def(), s, { aspect: 2, measure }).width, 100, "expand 가 없으면 창 비율과 상관없이 view 그대로");
  assert.match(validateDef({ ...d, camera: { follow: "hero", orbit: { distance: 10 } } }, builtinSystems).join("\n"), /view\.expand: 3D 씬/);
});

test("view.expand: 배경 레이어·타일은 넓힌 화면에서도 view 안의 월드와 같은 자리에 맞고, 화면 끝까지 이어진다", () => {
  const tilemap = { tileSize: 10, legend: { "#": { color: "#456" } }, rows: ["", "", "", "", "", "", "", "##########"] };
  const d = def({ view: { width: 100, height: 80, expand: true }, backdrop: { sky: ["#111"], layers: [{ sprite: "b", y: 50, parallax: 0.5, fillBelow: "#222" }] }, tilemap, initial: [] });
  const s = createState(d, 1), plain = buildFrame({ ...d, view: { width: 100, height: 80 } }, s), tall = buildFrame(d, s, { aspect: 0.5 }); // 100×200: 위아래로 60 씩 더
  const layerY = (f: typeof plain) => f.cmds.find((c) => c.k === "sprite")?.y;
  assert.equal(layerY(tall), Number(layerY(plain)) + 60, "레이어는 view 와 함께 60 아래로");
  const fill = tall.cmds.find((c) => c.k === "rect" && c.color === "#222");
  assert.ok(fill?.k === "rect" && fill.y + fill.h === 200, "아래 채움은 넓힌 화면 바닥까지");
  const tiles = (f: typeof plain) => f.cmds.filter((c) => c.k === "rect" && c.color === "#456").map((c) => (c.k === "rect" ? c.y : 0));
  assert.deepEqual([...new Set(tiles(tall))], [70 + 60], "타일 줄도 view 와 함께");
});

test("그리기 목록: 배경 → 월드(스프라이트·원) → HUD 순서, 좌우 반전 스프라이트는 같은 칸에, 그림은 원래 크기로 collider 아래쪽 가운데에", () => {
  const f = buildFrame(def(), createState(def(), 1), { measure: (t) => t.length * 5 });
  assert.deepEqual(f.cmds.map((c) => c.k), ["rect", "sprite", "circle", "text"]);
  assert.deepEqual(f.cmds[0], { k: "rect", x: 0, y: 0, w: 100, h: 80, color: "#123" });
  const sp = f.cmds[1];
  assert.ok(sp.k === "sprite" && sp.flip === true && sp.x === 40 && sp.y === 25 && sp.w === 20);
  const tx = f.cmds[3];
  assert.ok(tx.k === "text" && tx.text === "SCORE 7" && tx.x === 90 - 35, "오른쪽 정렬은 측정한 너비만큼 왼쪽에서 시작");
});

test("게임 그리기(view): back 은 엔티티 밑·front 는 엔티티 위에 카메라를 빼고, screen 은 HUD 위에 그대로. 올린 씬 밑의 층은 그 씬의 State 로 부른다", () => {
  const d = def({ view: { width: 50, height: 40 }, scenes: { play: {}, pause: {} }, startScene: "play" });
  const s = createState(d, 1);
  s.camera = { x: 5, y: 4, zoom: 1 };
  const seen: string[] = [];
  const view = (l: State) => {
    seen.push(l.scene);
    return { back: [{ k: "line" as const, x: 10, y: 10, x2: 20, y2: 10, width: 2, color: "#fff" }], front: [{ k: "circle" as const, x: 30, y: 20, r: 3, color: "#f0f" }], screen: [{ k: "rect" as const, x: 1, y: 2, w: 3, h: 4, color: "#000" }] };
  };
  const f = buildFrame(d, s, { view, measure: (t) => t.length * 5 });
  assert.deepEqual(f.cmds.map((c) => c.k), ["rect", "line", "sprite", "circle", "circle", "text", "rect"]);
  assert.ok(f.cmds[1].k === "line" && f.cmds[1].x === 5 && f.cmds[1].y === 6, "월드 좌표에서 카메라를 뺀다");
  assert.ok(f.cmds[4].k === "circle" && f.cmds[4].color === "#f0f", "front 는 엔티티 뒤에");
  assert.deepEqual(f.cmds.at(-1), { k: "rect", x: 1, y: 2, w: 3, h: 4, color: "#000" });
  const paused: State = { ...s, scene: "pause", below: [{ scene: "play", sceneTick: 3, camera: s.camera, ecs: s.ecs, touching: {}, held: [] }] };
  seen.length = 0;
  buildFrame(d, paused, { view });
  assert.deepEqual(seen, ["play", "pause"]);
});

test("그리기 목록: 카메라는 월드 층만 옮기고, 끝난 판은 덮개 위에 문구", () => {
  const d = def({ view: { width: 50, height: 40 } });
  const s = createState(d, 1);
  s.status = "lost";
  s.camera = { x: 5, y: 4, zoom: 1 };
  const f = buildFrame(d, s);
  const circle = f.cmds.find((c) => c.k === "circle");
  assert.ok(circle && circle.x === 10 - 5 && circle.y === 10 - 4);
  assert.deepEqual(f.cmds.slice(-3).map((c) => c.k), ["rect", "text", "text"]);
});

test("그리기 목록: 화면 밖 엔티티는 건너뛰고, 가장자리에 걸친 것은 그린다", () => {
  const d = def({ view: { width: 50, height: 40 } });
  const s = createState(d, 1);
  const kinds = (x: number, y: number) => ((s.camera = { x, y, zoom: 1 }), buildFrame(d, s).cmds.map((c) => c.k).filter((k) => k !== "text"));
  // dot: 중심 (10,10) 지름 6, hero: 그림 20x20 (x 40..60, y 25..45)
  assert.deepEqual(kinds(0, 0), ["rect", "sprite", "circle"]);
  assert.deepEqual(kinds(12, 0), ["rect", "sprite", "circle"], "원이 왼쪽 가장자리에 1px 걸침");
  assert.deepEqual(kinds(14, 0), ["rect", "sprite"], "원이 화면 왼쪽 밖");
  assert.deepEqual(kinds(0, 14), ["rect", "sprite"], "원이 화면 위쪽 밖");
  assert.deepEqual(kinds(50, 0), ["rect", "sprite"], "그림이 왼쪽 가장자리에 걸침");
  assert.deepEqual(kinds(62, 0), ["rect"], "그림도 화면 밖");
});

test("그리기 목록: 카메라 배율은 월드 층(타일·엔티티·추가 명령)만 키우고 HUD 는 그대로, 타일은 틈 없이 이어진다", () => {
  const d = def({ tilemap: { tileSize: 10, legend: { "#": { color: "#333" } }, rows: Array.from({ length: 8 }, () => "#".repeat(10)) } });
  const s = createState(d, 1);
  s.camera = { x: 10, y: 5, zoom: 1.5 };
  const f = buildFrame(d, s, { world: [{ k: "rect", x: 20, y: 15, w: 4, h: 2, color: "#fff" }], measure: (t) => t.length * 5 });
  const tiles = f.cmds.filter((c) => c.k === "rect" && c.color === "#333");
  // 타일 x: (10·tx − 10) × 1.5 = 0, 15, 30 … 두 끝을 반올림해 너비가 15 로 이어진다
  for (const t of tiles) assert.ok(t.k === "rect" && tiles.some((u) => u.k === "rect" && (u.x === t.x + t.w || t.x + t.w >= 100) && u.y === t.y), "오른쪽 이웃이 바로 붙는다");
  const sp = f.cmds.find((c) => c.k === "sprite");
  // hero 그림 월드 상자 (40..60, 25..45) → 화면 ((40−10)×1.5, (25−5)×1.5) 크기 30
  assert.ok(sp && sp.k === "sprite" && sp.x === 45 && sp.y === 30 && sp.w === 30 && sp.h === 30);
  assert.deepEqual(f.cmds.find((c) => c.k === "circle"), { k: "circle", x: 0, y: 7.5, r: 4.5, color: "#0f0" });
  assert.deepEqual(f.cmds.find((c) => c.k === "rect" && c.color === "#fff"), { k: "rect", x: 15, y: 15, w: 6, h: 3, color: "#fff" });
  const tx = f.cmds.find((c) => c.k === "text");
  assert.ok(tx && tx.k === "text" && tx.x === 90 - 35 && tx.size === 10, "HUD 는 화면 좌표 그대로");
});

test("벡터 그림: 그릴 상자로 늘린 선·원(고리)으로 펼치고, 좌우 반전·카메라 이동은 선의 두 끝점에 함께", () => {
  const vec = { size: { x: 20, y: 20 }, shapes: [{ line: [0, 0, 20, 0, 20, 20], closed: true, color: "#0ff", width: 4 }, { circle: [10, 10, 4], color: "#f0f", width: 2 }] };
  const d = def({ sprites: { a: vec, b: px("b") } });
  const s = createState(d, 1);
  s.camera = { x: 5, y: 0, zoom: 1 };
  const f = buildFrame(d, s);
  const lines = f.cmds.filter((c) => c.k === "line");
  // hero: 20x20 상자 (x 40..60, y 25..45), facing -1 → 좌우 반전, 카메라 x 5
  assert.equal(lines.length, 3); // 닫힌 꺾은선 = 선 3개
  assert.deepEqual(lines[0], { k: "line", x: 60 - 5, y: 25, x2: 40 - 5, y2: 25, width: 4, color: "#0ff" });
  assert.deepEqual(f.cmds.find((c) => c.k === "circle" && c.color === "#f0f"), { k: "circle", x: 50 - 5, y: 35, r: 4, color: "#f0f", ring: 2 });
  assert.ok(!f.cmds.some((c) => c.k === "sprite" && c.sprite === (vec as unknown)));
  // 화면 가장자리: 벡터 그림은 선 굵기만큼 상자(y 25..45) 밖으로 나가므로, 상자가 화면을 막 벗어나도 그린다
  s.camera = { x: 0, y: 46, zoom: 1 };
  assert.equal(buildFrame(d, s).cmds.filter((c) => c.k === "line").length, 3, "오른쪽 변 선(굵기 4)의 둥근 끝이 아직 화면에 걸친다");
  s.camera = { x: 0, y: 70, zoom: 1 };
  assert.equal(buildFrame(d, s).cmds.filter((c) => c.k === "line").length, 0, "충분히 벗어나면 건너뛴다");
});

test("WebGPU 색 해석: #rgb #rrggbb #rrggbbaa rgba()", () => {
  assert.deepEqual(parseColor("#fff"), [1, 1, 1, 1]);
  assert.deepEqual(parseColor("#ff000080").map((v) => Math.round(v * 255)), [255, 0, 0, 128]);
  assert.deepEqual(parseColor("rgba(0, 0, 0, 0.55)"), [0, 0, 0, 0.55]);
});

test("그리기 순서: 프리팹 z 가 클수록 나중에(위에) 그리고, 같으면 생성 순", () => {
  const base = def();
  const d = def({ prefabs: { ...base.prefabs, dot: { ...base.prefabs.dot, z: -1 } } });
  const f = buildFrame(d, createState(d, 1), { measure: (t) => t.length * 5 });
  assert.deepEqual(f.cmds.map((c) => c.k), ["rect", "circle", "sprite", "text"]);
});

test("drawOrder y: 같은 z 안에서 발 자리(pos.y + h/2)가 위쪽인 것부터 그리고, z 가 먼저다", () => {
  // hero(10x10, 발 y 45) 가 먼저 생겼지만 dot(지름 6, 발 y 53) 이 더 아래라 앞(나중)에. 없으면 생성 순
  const at = (drawOrder?: "y", dotZ = 0) => {
    const base = def();
    const d = def({ ...(drawOrder ? { drawOrder } : {}), prefabs: { ...base.prefabs, dot: { ...base.prefabs.dot, z: dotZ } }, initial: [{ prefab: "hero", pos: { x: 50, y: 40 } }, { prefab: "dot", pos: { x: 10, y: 50 } }] });
    return buildFrame(d, createState(d, 1), { measure: (t) => t.length * 5 }).cmds.map((c) => c.k).filter((k) => k === "sprite" || k === "circle");
  };
  assert.deepEqual(at(), ["sprite", "circle"]);
  assert.deepEqual(at("y"), ["sprite", "circle"]);
  const base = def();
  const d = def({ drawOrder: "y", initial: [{ prefab: "dot", pos: { x: 10, y: 50 } }, { prefab: "hero", pos: { x: 50, y: 40 } }], prefabs: base.prefabs });
  assert.deepEqual(buildFrame(d, createState(d, 1), { measure: (t) => t.length * 5 }).cmds.map((c) => c.k).filter((k) => k === "sprite" || k === "circle"), ["sprite", "circle"], "생성 순과 반대여도 위쪽(hero)이 먼저");
  assert.deepEqual(at("y", -1), ["circle", "sprite"], "z 가 작으면 아래쪽이어도 먼저");
});

test("아이소: 엔티티는 pos 를 투영한 자리에 그림의 anchor 점(없으면 아래 가운데)을 놓고, 같은 z 안에서 투영한 발 자리가 아래인 것이 앞", () => {
  // cell 20 을 40×20 마름모로: 바닥 (x, y) → 평면 (x − y, (x + y) / 2). 화면 100×80, 카메라는 따라갈 것이 없어 (0, 0)
  const d = def({
    drawOrder: "y",
    camera: { follow: "nobody", iso: { cell: 20, tileW: 40, tileH: 20 } },
    sprites: { a: { ...px("a"), anchor: [1, 0] }, b: px("b") },
    prefabs: { front: { sprite: "a", collider: { w: 20, h: 20 } }, back: { sprite: "b", collider: { w: 20, h: 20 } } },
    initial: [{ prefab: "front", pos: { x: 40, y: 30 } }, { prefab: "back", pos: { x: 30, y: 20 } }],
    hud: [],
  });
  const cmds = buildFrame(d, createState(d, 1)).cmds.filter((c) => c.k === "sprite");
  // back (30,20) → 평면 (10, 25), 그림 b 2×2 아래 가운데 → 왼쪽 위 (9, 23). front (40,30) → (10, 35), anchor [1,0] → (9, 35)
  assert.deepEqual(cmds.map((c) => [c.x, c.y]), [[9, 23], [9, 35]], "투영한 발이 위쪽인 back 이 먼저");
});

test("아이소: height.z 는 그림을 화면 위로 그만큼 들어 올리고, 그리는 순서는 발 자리 그대로다", () => {
  // 같은 칸 (40, 30) 에 바닥과 z 8 인 위층: 위층은 8px 위에 그려지고, 발 자리가 같으니 나중에 만든 위층이 뒤에 (위에) 그려진다
  const d = def({
    drawOrder: "y",
    camera: { follow: "nobody", iso: { cell: 20, tileW: 40, tileH: 20 } },
    prefabs: { ground: { sprite: "b", collider: { w: 20, h: 20 } }, upper: { sprite: "a", collider: { w: 20, h: 20 }, components: { height: { z: 8 } } }, front: { sprite: "b", collider: { w: 20, h: 20 } } },
    initial: [{ prefab: "ground", pos: { x: 40, y: 30 } }, { prefab: "upper", pos: { x: 40, y: 30 } }, { prefab: "front", pos: { x: 50, y: 40 } }],
    hud: [],
  });
  const cmds = buildFrame(d, createState(d, 1)).cmds.filter((c) => c.k === "sprite");
  // (40,30) → 평면 (10, 35): 바닥 b 2×2 → (9, 33), 위층 a 20×20 → (0, 15) 에서 8 위로 (0, 7). 앞 칸 (50,40) → (10, 45) → (9, 43) 이 가장 나중
  assert.deepEqual(cmds.map((c) => [c.x, c.y]), [[9, 33], [0, 7], [9, 43]]);
});

test("아이소: 글자(label)가 붙은 엔티티도 투영한 자리를 가운데로 글자를 그린다", () => {
  const d = def({
    drawOrder: "y",
    camera: { follow: "nobody", iso: { cell: 20, tileW: 40, tileH: 20 } },
    prefabs: { sign: { collider: { w: 20, h: 20 }, color: "#fff", components: { label: { text: "hi" } } } },
    initial: [{ prefab: "sign", pos: { x: 40, y: 30 } }],
    hud: [],
  });
  // (40, 30) → 평면 (10, 35): 글자 가로 가운데 x 10
  const text = buildFrame(d, createState(d, 1), { measure: (t) => t.length * 5 }).cmds.find((c) => c.k === "text");
  assert.equal(text?.k === "text" ? text.x : undefined, 10);
});

test("HUD 막대: vars[value]/vars[max] 만큼 채우고 back 은 전체, 0 이면 채움 없음, max 가 0 이면 숨김", () => {
  const d = def({ vars: { time: 30, timeMax: 120 }, hud: [{ x: 5, y: 6, color: "#0f0", bar: { value: "time", max: "timeMax", w: 40, h: 4, back: "#000" } }] });
  const s = createState(d, 1);
  assert.deepEqual(buildFrame(d, s).cmds.slice(-2), [
    { k: "rect", x: 5, y: 6, w: 40, h: 4, color: "#000" },
    { k: "rect", x: 5, y: 6, w: 10, h: 4, color: "#0f0" },
  ]);
  s.vars.time = 0;
  assert.deepEqual(buildFrame(d, s).cmds.at(-1), { k: "rect", x: 5, y: 6, w: 40, h: 4, color: "#000" });
  s.vars.timeMax = 0;
  assert.ok(!buildFrame(d, s).cmds.some((c) => c.k === "rect" && c.x === 5 && c.y === 6), "max 가 0 이면 막대를 숨긴다");
});

test("PNG 조각 그림: 크기는 frame, 픽셀아트와 같은 sprite 명령으로 나가고 아틀라스에 조각만 복사된다", () => {
  const src = "data:image/png;base64,";
  const piece = { image: "sheet", frame: [2, 1, 2, 2] };
  const d = def({ images: { sheet: { src, width: 4, height: 3 } }, sprites: { a: piece, b: px("b") } });
  const f = buildFrame(d, createState(d, 1));
  // 2x2 조각을 원래 크기로: collider(10x10, 가운데 50,40) 의 가로 가운데·아래쪽(y 45)에 맞춘다
  assert.deepEqual(f.cmds.find((c) => c.k === "sprite"), { k: "sprite", sprite: piece, x: 49, y: 43, w: 2, h: 2, flip: true });
  // 4x3 시트: 픽셀 값 = 칸 번호 (r), 불투명
  const data = new Uint8ClampedArray(4 * 3 * 4);
  for (let i = 0; i < 12; i++) data.set([i, 0, 0, 255], i * 4);
  const atlas = buildAtlas([d.sprites!.b as ReturnType<typeof px>, piece], { sheet: { width: 4, height: 3, data } });
  const [ax, ay, w, h] = atlas.rects.get(piece)!;
  assert.deepEqual([w, h], [2, 2]);
  const at = (x: number, y: number) => [...atlas.data.subarray((y * atlas.W + x) * 4, (y * atlas.W + x) * 4 + 4)];
  assert.deepEqual([at(ax, ay), at(ax + 1, ay), at(ax, ay + 1), at(ax + 1, ay + 1)], [[6, 0, 0, 255], [7, 0, 0, 255], [10, 0, 0, 255], [11, 0, 0, 255]]);
  assert.deepEqual(at(ax + 2, ay), [0, 0, 0, 0], "조각 밖 (옆 칸 5·8 등) 은 복사하지 않는다: 여백은 투명");
  assert.deepEqual(at(ax - 1, ay), [0, 0, 0, 0]);
  const [bx, by] = atlas.rects.get(d.sprites!.b as ReturnType<typeof px>)!;
  assert.deepEqual(at(bx, by), [0, 255, 0, 255], "픽셀아트도 같은 아틀라스에");
});

test("look.blend: 그림·벡터·상자 명령에 섞는 방식이 실리고, normal 이면 싣지 않는다", () => {
  const vec = { size: { x: 4, y: 4 }, shapes: [{ circle: [2, 2, 2], color: "#fff" }] };
  const d = def({
    sprites: { a: px("a"), v: vec },
    prefabs: {
      glow: { components: { look: { blend: "add" } }, sprite: "a", collider: { w: 2, h: 2 }, facing: 1 },
      neon: { components: { look: { blend: "screen" } }, sprite: "v", collider: { w: 4, h: 4 }, facing: 1 },
      shade: { components: { look: { blend: "multiply" } }, collider: { w: 4, h: 4 }, color: "#000" },
      flat: { components: { look: { blend: "normal" } }, collider: { w: 4, h: 4 }, color: "#000" },
    },
    initial: [{ prefab: "glow", pos: { x: 10, y: 10 } }, { prefab: "neon", pos: { x: 20, y: 10 } }, { prefab: "shade", pos: { x: 30, y: 10 } }, { prefab: "flat", pos: { x: 40, y: 10 } }],
    hud: [],
  });
  const cmds = buildFrame(d, createState(d, 1)).cmds.slice(1);
  assert.deepEqual(cmds.map((c) => ("blend" in c ? c.blend : undefined)), ["add", "screen", "multiply", undefined]);
});

test("채운 다각형: 오목해도 삼각형으로 빈틈없이 나누고, 다각형의 바깥 변만 표시한다", () => {
  // ㄷ 자 (오목): 넓이 4×4 − 2×2 = 12 (오른쪽 가운데가 파였다)
  const p = [0, 0, 4, 0, 4, 1, 2, 1, 2, 3, 4, 3, 4, 4, 0, 4];
  const t = triangulate(p);
  assert.equal(t.length / 4, 6, "점 n 개 → 삼각형 n − 2 개");
  const pt = (k: number) => [p[k * 2], p[k * 2 + 1]];
  let area = 0, outer = 0;
  for (let i = 0; i < t.length; i += 4) {
    const [a, b, c] = [pt(t[i]), pt(t[i + 1]), pt(t[i + 2])];
    area += Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2;
    for (let e = 0; e < 3; e++) {
      const u = t[i + e], v = t[i + ((e + 1) % 3)], adjacent = v === (u + 1) % 8 || u === (v + 1) % 8;
      assert.equal(((t[i + 3] >> e) & 1) === 1, adjacent, `삼각형 ${i / 4} 의 변 ${u}-${v}`);
      if (adjacent) outer++;
    }
  }
  assert.equal(area, 12);
  assert.equal(outer, 8, "바깥 변 8개가 한 번씩");
  assert.equal(triangulate(p), t, "모양마다 한 번만 계산 (같은 배열이면 같은 결과)");
});

test("채운 다각형: 이어서 겹친 점(처음·끝 포함)은 하나로 쳐서 넓이를 잃지 않는다", () => {
  for (const p of [[0, 0, 0, 0, 10, 0, 10, 10, 0, 10], [0, 0, 10, 0, 10, 10, 0, 10, 0, 0]]) {
    const t = triangulate(p);
    const pt = (k: number) => [p[k * 2], p[k * 2 + 1]];
    let area = 0, outer = 0;
    for (let i = 0; i < t.length; i += 4) {
      const [a, b, c] = [pt(t[i]), pt(t[i + 1]), pt(t[i + 2])];
      area += Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2;
      for (let e = 0; e < 3; e++) outer += (t[i + 3] >> e) & 1;
    }
    assert.equal(t.length / 4, 2, `${p}`);
    assert.equal(area, 100, `${p}`);
    assert.equal(outer, 4, `${p}: 네모의 바깥 변 4개`);
  }
});

test("채운 다각형 그리기: 삼각형 명령, color2 면 꼭짓점마다 세로 위치(0..1), 좌우 반전·돌리기는 꼭짓점에", () => {
  const vec = { size: { x: 10, y: 10 }, shapes: [{ poly: [0, 0, 10, 0, 10, 10], color: "#f00", color2: "#00f" }] };
  const d = def({
    sprites: { v: vec, b: px("b") },
    prefabs: {
      tri: { sprite: "v", collider: { w: 10, h: 10 }, facing: 1 },
      back: { sprite: "v", collider: { w: 10, h: 10 }, facing: -1 },
      spun: { components: { look: { angle: 90 } }, sprite: "v", collider: { w: 10, h: 10 }, facing: 1 },
    },
    initial: [{ prefab: "tri", pos: { x: 20, y: 20 } }, { prefab: "back", pos: { x: 50, y: 20 } }, { prefab: "spun", pos: { x: 80, y: 20 } }],
    hud: [],
  });
  const [a, b, c] = buildFrame(d, createState(d, 1)).cmds.slice(1);
  assert.deepEqual(a, { k: "tri", x: 15, y: 15, x2: 25, y2: 15, x3: 25, y3: 25, color: "#f00", color2: "#00f", t: [0, 0, 1], edges: 7 });
  assert.ok(b.k === "tri" && b.x === 55 && b.x2 === 45 && b.x3 === 45, "좌우 반전은 x 를 뒤집는다");
  // 가운데 (80, 20) 둘레로 90°: (75,15) → (85,15), (85,15) → (85,25), (85,25) → (75,25)
  assert.ok(c.k === "tri" && [c.x, c.y, c.x2, c.y2, c.x3, c.y3].every((v, i) => Math.abs(v - [85, 15, 85, 25, 75, 25][i]) < 1e-9));
  assert.deepEqual(c.k === "tri" && c.t, [0, 0, 1], "그라데이션은 그림 안의 위치라 함께 돈다");
});

test("아틀라스: 너비 1024 로 높이가 한도를 넘으면 너비를 넓혀 한도 안에 담고, 조각끼리 겹치지 않는다", () => {
  const data = new Uint8ClampedArray(300 * 300 * 4);
  const pieces = Array.from({ length: 64 }, () => ({ image: "sheet", frame: [0, 0, 300, 300] }));
  const atlas = buildAtlas(pieces, { sheet: { width: 300, height: 300, data } }, 4096);
  assert.ok(atlas.W > 1024 && atlas.W <= 4096 && atlas.H <= 4096, `${atlas.W}x${atlas.H}`);
  const rs = pieces.map((p) => atlas.rects.get(p)!);
  for (const [i, a] of rs.entries())
    for (const b of rs.slice(i + 1)) assert.ok(a[0] + a[2] < b[0] || b[0] + b[2] < a[0] || a[1] + a[3] < b[1] || b[1] + b[3] < a[1], "겹침");
  assert.ok(rs.every(([x, y, w, h]) => x + w <= atlas.W && y + h <= atlas.H));
});

test("아틀라스: 가장 넓혀도 한도를 넘으면 빈 화면 대신 분명한 오류를 낸다", () => {
  const data = new Uint8ClampedArray(300 * 300 * 4);
  const pieces = Array.from({ length: 64 }, () => ({ image: "sheet", frame: [0, 0, 300, 300] }));
  assert.throws(() => buildAtlas(pieces, { sheet: { width: 300, height: 300, data } }, 1024), /GPU 텍스처 한도 1024/);
});

test("smooth PNG 조각: 아틀라스에서 투명 픽셀 색을 이웃 불투명 색으로 채운다 (투명도 0 그대로), 선명한 조각은 그대로", () => {
  // 3x1 시트: 가운데만 불투명 빨강, 양옆은 투명 검정
  const data = new Uint8ClampedArray([0, 0, 0, 0, 200, 0, 0, 255, 0, 0, 0, 0]);
  const soft = { image: "sheet", frame: [0, 0, 3, 1], smooth: true }, crisp = { image: "sheet", frame: [0, 0, 3, 1] };
  const atlas = buildAtlas([soft, crisp], { sheet: { width: 3, height: 1, data } });
  const row = (sp: typeof crisp) => {
    const [ax, ay] = atlas.rects.get(sp)!;
    return [0, 1, 2].map((x) => [...atlas.data.subarray((ay * atlas.W + ax + x) * 4, (ay * atlas.W + ax + x) * 4 + 4)]);
  };
  assert.deepEqual(row(soft), [[200, 0, 0, 0], [200, 0, 0, 255], [200, 0, 0, 0]]);
  assert.deepEqual(row(crisp), [[0, 0, 0, 0], [200, 0, 0, 255], [0, 0, 0, 0]]);
});

test("배경 레이어: 줌으로 크기가 소수가 되어도 이어 붙인 그림 사이와 아래 채움 사이에 틈이 없다", () => {
  const d = def({ backdrop: { layers: [{ sprite: "b", y: 20, scale: 7, parallax: 0.4, fillBelow: "#456" }] } });
  for (const [x, zoom] of [[0, 1], [13, 1.1], [57.3, 1.37], [5, 0.83]]) {
    const s = createState(d, 1);
    s.camera = { x, y: 0, zoom };
    const f = buildFrame(d, s);
    const tiles = f.cmds.flatMap((c) => (c.k === "sprite" && c.sprite === d.sprites!.b ? [c] : []));
    const fill = f.cmds.find((c) => c.k === "rect" && c.color === "#456");
    assert.ok(tiles.length > 3 && fill && fill.k === "rect");
    for (const [i, c] of tiles.entries()) {
      if (i) assert.equal(c.x, tiles[i - 1].x + tiles[i - 1].w, `줌 ${zoom}: 그림 ${i} 가 앞 그림에 바로 붙는다`);
      assert.equal(c.y + c.h, fill.y, `줌 ${zoom}: 그림 아래가 채움 위에 바로 붙는다`);
      assert.ok(Number.isInteger(c.x) && Number.isInteger(c.w) && Number.isInteger(c.h));
    }
    assert.ok(tiles[0].x <= 0 && tiles[tiles.length - 1].x + tiles[tiles.length - 1].w >= 100, "화면을 다 덮는다");
  }
});

test("look: 그림 가운데를 중심으로 돌리고 키우고 비치게 그린다 (그림·상자·벡터), 기본값이면 명령이 그대로", () => {
  const vec = { size: { x: 20, y: 20 }, shapes: [{ line: [10, 0, 10, 20], color: "#fff", width: 2 }, { circle: [20, 10, 2], color: "#fff" }] };
  const d = def({
    sprites: { a: px("a"), v: vec },
    prefabs: {
      pic: { components: { look: { angle: 90, scale: 2, alpha: 0.5 } }, sprite: "a", collider: { w: 2, h: 2 }, facing: 1 },
      box: { components: { look: { angle: 30, alpha: 0.25 } }, collider: { w: 10, h: 4 }, color: "#0f0" },
      vec: { components: { look: { angle: 90 } }, sprite: "v", collider: { w: 20, h: 20 }, facing: 1 },
      same: { components: { look: {} }, sprite: "a", collider: { w: 2, h: 2 }, facing: 1 },
      gone: { components: { look: { alpha: 0 } }, sprite: "a" },
      tall: { components: { look: { angle: 180, scale: 2 } }, sprite: "a", collider: { w: 2, h: 40 }, facing: 1 },
    },
    initial: [{ prefab: "pic", pos: { x: 50, y: 40 } }, { prefab: "box", pos: { x: 20, y: 20 } }, { prefab: "vec", pos: { x: 70, y: 30 } }, { prefab: "same", pos: { x: 30, y: 60 } }, { prefab: "gone", pos: { x: 30, y: 30 } }, { prefab: "tall", pos: { x: 10, y: 50 } }],
    hud: [],
  });
  const cmds = buildFrame(d, createState(d, 1)).cmds.slice(1);
  assert.equal(cmds.length, 6, "alpha 0 은 그리지 않는다");
  // 그림(2×2)이 collider(높이 40) 아래쪽에 맞춰져 있어도 그 그림 가운데 (10, 69) 에서 제자리로 돌고 커진다 (pos 둘레를 돌지 않는다)
  assert.deepEqual(cmds[5], { k: "sprite", sprite: d.sprites!.a, x: 8, y: 67, w: 4, h: 4, flip: false, angle: 180 });
  // 2×2 그림을 2배: pos 가운데의 4×4 상자, 가운데 기준으로 90°
  assert.deepEqual(cmds[0], { k: "sprite", sprite: d.sprites!.a, x: 48, y: 38, w: 4, h: 4, flip: false, alpha: 0.5, angle: 90 });
  assert.deepEqual(cmds[1], { k: "rect", x: 15, y: 18, w: 10, h: 4, color: "#0f0", alpha: 0.25, angle: 30 });
  // 벡터: 세로선 (70,20)-(70,40) 이 90° 돌아 가로선 (80,30)-(60,30), 오른쪽 가운데 점 (80,30) 은 아래 (70,40)
  const [line, dot] = [cmds[2], cmds[3]];
  assert.ok(line.k === "line" && [line.x, line.y, line.x2, line.y2].every((v, i) => Math.abs(v - [80, 30, 60, 30][i]) < 1e-9));
  assert.ok(dot.k === "circle" && Math.abs(dot.x - 70) < 1e-9 && Math.abs(dot.y - 40) < 1e-9);
  assert.deepEqual(cmds[4], { k: "sprite", sprite: d.sprites!.a, x: 29, y: 59, w: 2, h: 2, flip: false });
});

test("9분할(slice): 테두리는 카메라 배율만큼만 커지고, 상자가 테두리보다 작으면 테두리를 줄이고, 좌우 반전은 조각 자리도 뒤집는다", () => {
  const frame = { pixels: ["abbbba", "b....b", "abbbba"], palette: { a: "#f00", b: "#0f0" }, slice: [2, 1, 1, 1] }; // 6×3
  const d = def({ sprites: { frame }, prefabs: { box: { sprite: "frame", collider: { w: 40, h: 20 }, facing: 1 } }, initial: [{ prefab: "box", pos: { x: 50, y: 40 } }], hud: [] });
  const cmds = (s = createState(d, 1)) => buildFrame(d, s).cmds.flatMap((c) => (c.k === "sprite" ? [[c.x, c.y, c.w, c.h, ...(c.part ?? [])]] : []));
  assert.deepEqual(cmds()[0], [30, 30, 2, 1, 0, 0, 2, 1], "왼쪽 위 모서리는 2×1 그대로");
  assert.deepEqual(cmds()[4], [32, 31, 37, 18, 2, 1, 3, 1], "가운데가 늘어난다");
  assert.equal(cmds().length, 9);
  const zoomed = createState(d, 1);
  zoomed.camera = { x: 25, y: 20, zoom: 2 };
  assert.deepEqual(cmds(zoomed)[0], [10, 20, 4, 2, 0, 0, 2, 1], "배율 2: 모서리도 두 배");
  const flipped = createState(d, 1);
  for (const t of flipped.ecs.tables) core(t).facing[0] = -1;
  assert.deepEqual(cmds(flipped)[0], [68, 30, 2, 1, 0, 0, 2, 1], "반전: 왼쪽 모서리 조각이 오른쪽 끝에");
  // 상자(3×20)가 좌우 테두리(2+1)와 같다: 가운데 열은 사라지고 양 옆만 남는다
  const thin = def({ sprites: { frame }, prefabs: { box: { sprite: "frame", collider: { w: 3, h: 20 }, facing: 1 } }, initial: [{ prefab: "box", pos: { x: 50, y: 40 } }], hud: [] });
  assert.equal(buildFrame(thin, createState(thin, 1)).cmds.filter((c) => c.k === "sprite").length, 6);
});

test("9분할(slice): 테두리가 0 인 쪽은 가운데 조각이 상자 너비를 다 채운다", () => {
  const bar = { pixels: ["aaaa", "bbbb", "aaaa"], palette: { a: "#f00", b: "#0f0" }, slice: [0, 1, 0, 1] };
  const d = def({ sprites: { bar }, prefabs: { box: { sprite: "bar", collider: { w: 41, h: 20 }, facing: 1 } }, initial: [{ prefab: "box", pos: { x: 50, y: 40 } }], hud: [] });
  const parts = buildFrame(d, createState(d, 1)).cmds.flatMap((c) => (c.k === "sprite" ? [[c.x, c.w]] : []));
  assert.deepEqual(parts, [[30, 41], [30, 41], [30, 41]]);
});

test("타일 층: z<0 층은 본 층 뒤, z≥0 층은 z 가 그 이하인 엔티티 위·더 큰 엔티티 아래, parallax 는 카메라를 그 배만큼만 따라간다", () => {
  const d = def({
    world: { width: 100, height: 80, background: "#123" },
    prefabs: { hero: { components: { hero: {} }, color: "#fff", collider: { w: 10, h: 10 } }, spark: { color: "#ff0", collider: { w: 4, h: 4 }, z: 5 } },
    initial: [{ prefab: "hero", pos: { x: 50, y: 40 } }, { prefab: "spark", pos: { x: 20, y: 20 } }],
    hud: [],
    tilemap: {
      tileSize: 10,
      legend: { "#": { color: "#111" }, b: { color: "#222" }, f: { color: "#333" } },
      rows: [..."......."].map(() => "..........").concat(["##########"]),
      layers: [
        { rows: ["..f"], z: 1 },
        { rows: [".b"], z: -1, parallax: 0.5 },
      ],
    },
  });
  const s = createState(d, 1);
  s.camera = { x: 20, y: 0, zoom: 1 };
  const f = buildFrame(d, s);
  const order = f.cmds.map((c) => ("color" in c ? c.color : c.k));
  assert.deepEqual(order, ["#123", "#222", ...Array(8).fill("#111"), "#fff", "#333", "#ff0"], "바탕 → 뒤 층 → 본 층 → 엔티티(z 0) → 앞 층(z 1) → 엔티티(z 5)");
  // 뒤 층(parallax 0.5): 카메라 20 의 절반 10 만큼만 → 칸 (1, 0) 은 화면 x 0
  assert.deepEqual(f.cmds[1], { k: "rect", x: 0, y: 0, w: 10, h: 10, color: "#222" });
  assert.deepEqual(f.cmds.find((c) => "color" in c && c.color === "#333"), { k: "rect", x: 0, y: 0, w: 10, h: 10, color: "#333" }, "parallax 1 은 월드와 같이 (칸 2 가 카메라 x 20 자리)");
  // 줌 2: 본 층은 2배, parallax 0.5 층은 backdrop 층처럼 1 + (2 − 1) × 0.5 = 1.5 배
  s.camera = { x: 0, y: 0, zoom: 2 };
  const z = buildFrame(d, s).cmds.filter((c) => c.k === "rect" && (c.color === "#222" || c.color === "#111"));
  assert.ok(z.some((c) => c.k === "rect" && c.color === "#222" && c.w === 15), "먼 층은 1.5 배");
  assert.ok(z.every((c) => c.k === "rect" && (c.color === "#222" || c.w === 20)), "본 층은 2 배");
});

test("애니메이션 타일: legend·autotile 그림에 애니메이션 이름을 쓰면 그 씬의 시계로 프레임이 돈다", () => {
  const d = def({
    initial: [],
    hud: [],
    sprites: { a: px("a"), b: px("b") },
    animations: { wave: { frames: ["a", "b"], frameMs: 100 } }, // tickRate 10: 한 틱에 한 프레임
    tilemap: { tileSize: 10, legend: { w: { sprite: "wave" } }, rows: ["w.........", ...Array(7).fill("..........")] },
  });
  const s = createState(d, 1);
  const tile = () => {
    const c = buildFrame(d, s).cmds.find((x) => x.k === "sprite");
    return c && c.k === "sprite" ? c.sprite : undefined;
  };
  assert.equal(tile(), d.sprites?.a);
  s.sceneTick = 1;
  assert.equal(tile(), d.sprites?.b);
  s.sceneTick = 2;
  assert.equal(tile(), d.sprites?.a);
});

test("검증: 타일 층에는 그림만 (solid·prefab 등은 본 층에), autotile 패턴·join·그림 이름, 타일 그림은 프레임 애니메이션도 된다", () => {
  const errs = (tilemap: NonNullable<GameDef["tilemap"]>, more: Partial<GameDef> = {}) => validateDef(def({ tilemap, initial: [], ...more }), builtinSystems).join("\n");
  const base = { tileSize: 10, rows: Array(8).fill("##########") };
  assert.equal(errs({ ...base, legend: { "#": { sprite: "wave", autotile: { join: "f", rules: [{ if: "0***", sprite: "b" }, { if: "1*1*1*1*", sprite: "a" }] } }, f: { sprite: "a" } }, layers: [{ rows: ["ff"], z: 2, parallax: 0.5 }] }, { animations: { wave: { frames: ["a", "b"], frameMs: 100 } } }), "");
  assert.match(errs({ ...base, legend: { "#": { solid: true } }, layers: [{ rows: ["#"], z: 1 }] }), /layers\[0\]\.rows: "#" 는 solid/);
  assert.match(errs({ ...base, legend: { "#": {} }, layers: [{ rows: ["x"], z: 1 }] }), /layers\[0\]\.rows: legend 에 없는 문자 "x"/);
  assert.match(errs({ ...base, legend: { "#": {} }, layers: [{ rows: ["#"], z: 1, parallax: -1 }] }), /parallax: 0 이상/);
  assert.match(errs({ ...base, legend: { "#": { autotile: { rules: [{ if: "01", sprite: "a" }] } } } }), /autotile\.rules\[0\]\.if/);
  assert.match(errs({ ...base, legend: { "#": { autotile: { rules: [{ if: "0000", sprite: "nope" }] } } } }), /autotile\.rules\[0\]\.sprite: 없는 스프라이트 "nope"/);
  assert.match(errs({ ...base, legend: { "#": { autotile: { join: "#q", rules: [] } } } }), /join: .*"#"[\s\S]*join: .*"q"/);
});

test("tileSprite: autotile 은 이웃 4칸·8칸 패턴의 처음 맞는 규칙, 맵 밖·join 문자는 같은 무리, 맞는 규칙이 없으면 sprite", () => {
  const tm = {
    tileSize: 10,
    legend: {
      "#": {
        solid: true,
        sprite: "mid",
        autotile: {
          join: "/",
          rules: [
            { if: "0*0*", sprite: "lone" }, // 위·아래가 비었다
            { if: "00**", sprite: "top_right" },
            { if: "0**0", sprite: "top_left" },
            { if: "0***", sprite: "top" },
            { if: "11111011", sprite: "inner" }, // 8칸 (위부터 시계 방향): 왼아래만 빈 칸
          ],
        },
      },
      "/": { slope: "up", sprite: "up" },
      w: { sprite: "water" },
    },
    rows: ["..../", "#####", "#####", "#####"],
  } as unknown as NonNullable<GameDef["tilemap"]>;
  const at = (x: number, y: number, rows = tm.rows) => tileSprite(tm, rows, x, y);
  assert.equal(at(0, 1), "top", "왼쪽 맵 밖은 같은 무리라 왼쪽 위 모서리가 아니다");
  assert.equal(at(1, 1, ["....", ".##.", ".##."]), "top_left");
  assert.equal(at(2, 1, ["....", ".##.", ".##."]), "top_right");
  assert.equal(at(2, 1), "top");
  assert.equal(at(4, 1), "mid", "위가 join 문자(경사)면 윗면이 아니다");
  assert.equal(at(2, 3), "mid", "맵 아래 끝은 같은 무리 (바닥 모서리가 생기지 않는다)");
  assert.equal(at(1, 0), undefined, "빈 칸");
  assert.equal(at(4, 0), "up", "autotile 이 없으면 sprite 그대로");
  assert.equal(at(1, 1, ["#.#", "###", "#.#"]), "lone", "위·아래가 비었으면 처음 규칙");
  assert.equal(at(1, 1, ["...", ".#.", "..."]), "lone");
  assert.equal(at(1, 1, ["###", "###", ".##"]), "inner", "8칸 패턴: 왼아래만 비었다");
});

test("2D 어둠(dark): 월드 층 뒤·HUD 앞에 shade 하나, glow 엔티티가 화면 좌표의 빛이 된다 (화면에 닿지 않는 빛은 뺀다)", () => {
  const d = def({
    dark: "#202030",
    view: { width: 50, height: 40 },
    prefabs: { lamp: { components: { glow: { r: 20, color: "#ffaa66" } }, collider: { w: 0, h: 0 } }, dot: { components: { glow: {} }, collider: { shape: "circle", w: 6, h: 6 }, color: "#0f0" } },
    initial: [{ prefab: "lamp", pos: { x: 30, y: 20 } }, { prefab: "dot", pos: { x: 60, y: 30 } }, { prefab: "lamp", pos: { x: 95, y: 75 } }],
  });
  assert.deepEqual(validateDef(d, builtinSystems), []);
  const s = createState(d, 1);
  s.camera.x = 10;
  const f = buildFrame(d, s, { measure: (t) => t.length * 5 });
  assert.deepEqual(f.cmds.map((c) => c.k), ["rect", "rect", "circle", "shade", "text"]);
  assert.deepEqual(f.cmds[3], { k: "shade", x: 0, y: 0, w: 50, h: 40, color: "#202030", lights: [{ x: 20, y: 20, r: 20, color: "#ffaa66" }, { x: 50, y: 30, r: 96, color: "#ffffff" }] });
  // 배율: 빛의 자리와 반지름도 함께 커진다
  s.camera.zoom = 2;
  const z = buildFrame(d, s).cmds.find((c) => c.k === "shade");
  assert.deepEqual(z?.k === "shade" && z.lights[0], { x: 40, y: 40, r: 40, color: "#ffaa66" });
  // dark 가 없으면 shade 도 없다 (glow 는 아무 일도 하지 않는다)
  const plain = { ...d, dark: undefined };
  assert.ok(!buildFrame(plain, createState(plain, 1)).cmds.some((c) => c.k === "shade"));
  // #fff 는 어둠 없음: 곱해도 그대로라 shade 를 내지 않는다
  for (const white of ["#fff", "#FFFFFF"]) assert.ok(!buildFrame({ ...d, dark: white }, createState(d, 1)).cmds.some((c) => c.k === "shade"));
  // 흔들림: 빛도 월드 층과 같이 움직인다 (배율 1 이면 카메라를 정수로 맞춘 뒤)
  s.camera.zoom = 1;
  const shaken = buildFrame(d, s, { shake: { x: 3.4, y: -2 } }).cmds.find((c) => c.k === "shade");
  assert.deepEqual(shaken?.k === "shade" && shaken.lights[0], { x: 17, y: 22, r: 20, color: "#ffaa66" });
  // look.alpha 만큼 약한 빛, 0 이면 없다
  const faint = structuredClone(d);
  faint.prefabs.lamp.components!.look = { alpha: 0.5 };
  const fl = buildFrame(faint, createState(faint, 1)).cmds.find((c) => c.k === "shade");
  assert.deepEqual(fl?.k === "shade" && fl.lights[0], { x: 30, y: 20, r: 20, color: "#ffaa66", alpha: 0.5 });
  faint.prefabs.lamp.components!.look = { alpha: 0 };
  const off = buildFrame(faint, createState(faint, 1)).cmds.find((c) => c.k === "shade");
  assert.deepEqual(off?.k === "shade" && off.lights.length, 1);
  // unlit 엔티티는 어둠 위에 (월드 엔티티보다 z 가 낮아도), 디버그 overlay 는 그 위에. unlit 이 없는 글자 엔티티는 월드처럼 어두워진다
  const ui = structuredClone(d);
  ui.prefabs.tag = { components: { label: { text: "hi" }, unlit: {} }, collider: { w: 8, h: 4 }, color: "#abc", z: -5 };
  ui.prefabs.sign = { components: { label: { text: "inn" } }, collider: { w: 8, h: 4 }, color: "#def" };
  ui.initial.push({ prefab: "tag", pos: { x: 20, y: 20 } }, { prefab: "sign", pos: { x: 30, y: 30 } });
  assert.deepEqual(validateDef(ui, builtinSystems), []);
  const shown = buildFrame(ui, createState(ui, 1), { overlay: [{ k: "rect", x: 2, y: 2, w: 1, h: 1, color: "#222" }] }).cmds.map((c) => (c.k === "rect" ? c.color : c.k === "text" ? c.text : c.k));
  assert.deepEqual(shown.slice(shown.indexOf("#def")), ["#def", "inn", "shade", "#abc", "hi", "#222", "SCORE 7"]);
  // 키트 프리팹(패널·버튼)은 unlit 이라 어두운 씬에서도 메뉴가 통째로 밝다
  const menu = def({ dark: "#202030", widgets: [{ panel: { w: 40, h: 30, color: "#345" }, x: 50, y: 40 }], initial: [], hud: [] });
  assert.deepEqual(buildFrame(menu, createState(menu, 1)).cmds.map((c) => (c.k === "rect" ? c.color : c.k)), ["#123", "shade", "#345"]);
  // 월드 명령(파티클)은 어둠 아래, overlay(디버그 히트박스)는 어둠 위·HUD 아래
  const o = buildFrame(d, createState(d, 1), { world: [{ k: "rect", x: 1, y: 1, w: 1, h: 1, color: "#111" }], overlay: [{ k: "rect", x: 2, y: 2, w: 1, h: 1, color: "#222" }] });
  assert.deepEqual(o.cmds.slice(-4).map((c) => (c.k === "rect" ? c.color : c.k)), ["#111", "shade", "#222", "text"]);

  const bad = (edit: (e: GameDef) => void) => {
    const e = structuredClone(d);
    edit(e);
    return validateDef(e, builtinSystems).join("\n");
  };
  assert.match(bad((e) => (e.dark = "navy")), /dark: #rgb·#rrggbb 색 필요 \("navy"\)/);
  assert.match(bad((e) => (e.dark = "#20203080")), /dark: #rgb·#rrggbb 색 필요/);
  assert.match(bad((e) => ((e.startScene = "a"), (e.scenes = { a: { dark: "dim" } }))), /scenes\.a: dark: #rgb·#rrggbb 색 필요 \("dim"\)/);
  assert.match(bad((e) => (e.prefabs.lamp.components!.glow.r = 0)), /prefabs\.lamp\.components\.glow\.r: 양수 필요 \(0\)/);
  assert.match(bad((e) => (e.prefabs.lamp.components!.glow.color = "red")), /prefabs\.lamp\.components\.glow\.color: #rgb·#rrggbb 색 필요/);
});

test("2D 어둠(dark): 씬이 게임의 어둠을 덮어쓰고, 올린 씬은 자기가 적은 어둠만 곱한다", () => {
  const d = def({
    dark: "#202030",
    startScene: "cave",
    scenes: { cave: {}, day: { dark: "#fff" }, dusk: { dark: "#806060" }, pause: { initial: [], hud: [] } },
  });
  assert.deepEqual(validateDef(d, builtinSystems), []);
  const shades = (s: State) => buildFrame(d, s).cmds.filter((c) => c.k === "shade").map((c) => c.k === "shade" && c.color);
  const s = createState(d, 1);
  assert.deepEqual(shades(s), ["#202030"]);
  assert.deepEqual(shades({ ...s, scene: "day" }), [], "#fff 는 어둠 없음");
  assert.deepEqual(shades({ ...s, scene: "dusk" }), ["#806060"]);
  // 어두운 씬 위에 올린 씬: 아래 씬의 어둠 한 번뿐 (올린 씬은 게임의 dark 를 물려받아 또 곱하지 않는다)
  const { below: _b, ...under } = s;
  assert.deepEqual(shades({ ...s, scene: "pause", below: [under] }), ["#202030"]);
  // 올린 씬이 자기 어둠을 적으면 한 번 더 곱한다 (자기 엔티티의 빛으로)
  const e = structuredClone(d);
  e.prefabs.lamp = { components: { glow: { r: 9 } }, collider: { w: 0, h: 0 } };
  e.scenes!.pause = { dark: "#101010", initial: [{ prefab: "lamp", pos: { x: 5, y: 5 } }], hud: [] };
  assert.deepEqual(validateDef(e, builtinSystems), []);
  const top = createState(e, 1), paused = { ...createState({ ...e, startScene: "pause" }, 1), below: [(({ below: _x, ...u }) => u)(top)] };
  const both = buildFrame(e, paused).cmds.filter((c) => c.k === "shade");
  assert.deepEqual(both.map((c) => c.k === "shade" && [c.color, c.lights.map((l) => l.r)]), [["#202030", []], ["#101010", [9]]]);
});

test("색 바꾸기: look.tint·mix 와 flash 가 그림·도형 명령에 tint·mix 를 싣는다 (없으면 싣지 않는다)", () => {
  const d = def({
    prefabs: {
      hero: { components: { hero: {}, look: { tint: "#40ff60", mix: 0.4 } }, sprite: "a", collider: { w: 10, h: 10 } },
      dot: { components: { flash: { ticks: 3, color: "#ffeeee" }, look: { tint: "#000", mix: 0.2 } }, collider: { shape: "circle", w: 6, h: 6 }, color: "#0f0" },
      box: { collider: { w: 4, h: 4 }, color: "#00f" },
    },
    initial: [{ prefab: "hero", pos: { x: 50, y: 40 } }, { prefab: "dot", pos: { x: 10, y: 10 } }, { prefab: "box", pos: { x: 20, y: 20 } }],
    hud: [],
  });
  assert.deepEqual(validateDef(d, builtinSystems), []);
  const s = createState(d, 1);
  const tints = (st: State) => buildFrame(d, st).cmds.slice(1).map((c) => ("tint" in c ? [c.k, c.tint, c.mix] : [c.k]));
  assert.deepEqual(tints(s), [["sprite", "#40ff60", 0.4], ["circle", "#ffeeee", 1], ["rect"]], "번쩍이는 동안은 flash.color 한 색 (look.tint 보다 먼저)");
  const bad = (edit: (e: GameDef) => void) => {
    const e = structuredClone(d);
    edit(e);
    return validateDef(e, builtinSystems).join("\n");
  };
  assert.match(bad((e) => (e.prefabs.hero.components!.look.tint = "green")), /prefabs\.hero\.components\.look\.tint: #rgb·#rrggbb 색 필요/);
  assert.match(bad((e) => (e.prefabs.hero.components!.look.mix = 2)), /prefabs\.hero\.components\.look\.mix: 0~1 \(2\)/);
  assert.match(bad((e) => (e.prefabs.dot.components!.flash.color = "#ffffff80")), /prefabs\.dot\.components\.flash\.color: #rgb·#rrggbb 색 필요/);
  // 번쩍임이 끝나면 look 의 색으로 돌아간다. mix 는 0~1 로 자른다
  const t = s.ecs.tables.find((x) => numCol(x, "flash.ticks"))!;
  numCol(t, "flash.ticks")![0] = 0;
  numCol(t, "look.mix")![0] = 7;
  assert.deepEqual(tints(s)[1], ["circle", "#000", 1]);
  numCol(t, "look.mix")![0] = 0;
  assert.deepEqual(tints(s)[1], ["circle"]);
});

test("그리기 목록: 맨 위 씬부터 post 를 적은 첫 씬의 것을 맨 끝 post 명령으로 (이벤트용 ripple·flash 는 빼고), 씬의 post 가 게임 것을 바꾼다", () => {
  const d = def({ post: { vignette: 0.4, ripple: { hit: 4 }, flash: { hit: {} } }, startScene: "a", scenes: { a: {}, b: { post: { grade: { saturation: 0 } } }, c: { post: {} } } });
  const last = (scene: string) => buildFrame(d, { ...createState(d, 1), scene }).cmds.at(-1);
  assert.deepEqual(last("a"), { k: "post", vignette: 0.4 });
  assert.deepEqual(last("b"), { k: "post", grade: { saturation: 0 } });
  assert.deepEqual(last("c"), { k: "post" });
  const over = (scene: string, under: string) => buildFrame(d, { ...createState(d, 1), scene, below: [{ ...createState(d, 1), scene: under }] }).cmds.at(-1);
  assert.deepEqual(over("a", "b"), { k: "post", grade: { saturation: 0 } }, "올린 씬에 post 가 없으면 아래 씬의 것");
  assert.deepEqual(over("c", "b"), { k: "post" }, "올린 씬의 post 가 이긴다");
  assert.notEqual(buildFrame(def(), createState(def(), 1)).cmds.at(-1)?.k, "post", "post 가 없으면 명령도 없다");
});

test("height.z: 2D 그림은 z 만큼 위에 그리고, 그리는 순서는 바닥 자리 그대로", () => {
  const base = def();
  const d = def({ drawOrder: "y", prefabs: { ...base.prefabs, hero: { ...base.prefabs.hero, components: { hero: {}, height: { z: 30 } } } }, initial: [{ prefab: "hero", pos: { x: 50, y: 40 } }, { prefab: "dot", pos: { x: 10, y: 30 } }] });
  const cmds = buildFrame(d, createState(d, 1), { measure: (t) => t.length * 5 }).cmds.filter((c) => c.k === "sprite" || c.k === "circle");
  // hero 그림 20x20 은 collider 아래(발 y 45)에 맞춰 왼쪽 위 y 25 → 30 위로 -5. 발 y 45 가 dot(발 33) 보다 아래라 뒤에 그린다
  assert.deepEqual(cmds.map((c) => c.k), ["circle", "sprite"]);
  const hero = cmds[1];
  assert.equal(hero.k === "sprite" ? hero.y : undefined, -5);
});

test("label: wrap 이면 collider 폭에 맞춰 띄어쓰기에서(없으면 글자에서) 줄을 바꿔 위에서부터 쓰고, \\n 은 줄을 나눈다", () => {
  const d: GameDef = {
    id: "t",
    title: "t",
    description: "t",
    tickRate: 10,
    world: { width: 400, height: 300, background: "#000" },
    actions: {},
    vars: {},
    prefabs: { box: { collider: { w: 72, h: 100 }, color: "#111", components: { label: { text: "aaaa bbbb cccc\ndddddddddddd", align: "left", wrap: true, size: 10 } } } }, // 안쪽 폭 72 - 2×6 = 60 = 글자 10개 (글자 하나 6px)
    initial: [{ prefab: "box", pos: { x: 100, y: 100 } }],
    systems: [],
  };
  const measure = (t: string, size: number) => t.length * size * 0.6;
  const cmds = buildFrame(d, createState(d, 1), { measure }).cmds.flatMap((c) => (c.k === "text" ? [c] : []));
  assert.deepEqual(cmds.map((c) => c.text), ["aaaa bbbb", "cccc", "dddddddddd", "dd"]);
  d.prefabs.box.components = { label: { text: "aaaaaaaaaa ", align: "left", wrap: true, size: 10 } };
  assert.deepEqual(buildFrame(d, createState(d, 1), { measure }).cmds.flatMap((c) => (c.k === "text" ? [c.text] : [])), ["aaaaaaaaaa"], "넘친 끝의 띄어쓰기는 빈 줄을 만들지 않는다");
  assert.ok(cmds.every((c) => c.x === 100 - 36 + 6 && c.align === "left"));
  assert.deepEqual(cmds.map((c) => Math.round(c.y - cmds[0].y)), [0, 14, 28, 42]);
  assert.ok(cmds[0].y > 50 && cmds[0].y < 70, "상자 위쪽에서 시작");
  d.prefabs.box.components = { label: { text: "a\nb", size: 10 } };
  const two = buildFrame(d, createState(d, 1)).cmds.flatMap((c) => (c.k === "text" ? [c.y] : []));
  assert.equal((two[0] + two[1]) / 2, 100 + 3.5, "wrap 이 아니면 줄 묶음을 가운데에");
  d.vars = { coins: 3 };
  d.prefabs.box.components = { label: { text: "one {coins}", size: 10 } };
  assert.deepEqual(buildFrame(d, createState(d, 1)).cmds.flatMap((c) => (c.k === "text" ? [c.text] : [])), ["one 3"], "글 속의 변수를 채운다");
});

test("screen 엔티티는 카메라·배율과 상관없이 view 좌표 그대로, HUD 위에 그린다", () => {
  const d = def({ prefabs: { pin: { components: { screen: {} }, collider: { w: 10, h: 6 }, color: "#0f0" }, dot: { collider: { w: 10, h: 6 }, color: "#00f" } }, initial: [{ prefab: "pin", pos: { x: 20, y: 10 } }, { prefab: "dot", pos: { x: 20, y: 10 } }] });
  const s = createState(d, 1);
  s.camera = { x: 30, y: 20, zoom: 2 };
  const cmds = buildFrame(d, s).cmds;
  const rect = (color: string) => cmds.find((c) => c.k === "rect" && c.color === color) as { x: number; y: number; w: number } | undefined;
  assert.deepEqual([rect("#0f0")!.x, rect("#0f0")!.y, rect("#0f0")!.w], [15, 7, 10], "화면 엔티티: pos 가 화면 자리, 배율 1");
  assert.equal(rect("#00f"), undefined, "월드 엔티티는 카메라를 따른다 (여기서는 화면 밖)");
  assert.ok(cmds.indexOf(cmds.find((c) => c.k === "rect" && c.color === "#0f0")!) > cmds.findIndex((c) => c.k === "text"), "HUD 위");
});

test("낮밤(light.cycle): 3D 씬의 하늘은 시계 변수로 섞은 색이고, 정의 검증이 열쇠를 본다", () => {
  const keys = [{ at: 0, sky: ["#000000", "#000000"], color: "#000000" }, { at: 0.5, sky: ["#ffffff", "#ffffff"] }];
  const d = def({ vars: { score: 7, clock: 0.25 }, camera: { follow: "hero", orbit: { distance: 100 } }, backdrop: { sky: ["#ffffff", "#ffffff"] }, light: { cycle: { clock: "clock", keys } } });
  assert.deepEqual(validateDef(d, builtinSystems), []);
  const s = createState(d, 1);
  const sky = buildFrame(d, s).cmds[0];
  assert.ok(sky.k === "vgradient");
  assert.deepEqual(sky.colors, ["#808080", "#808080"]);
  const bad = validateDef({ ...d, light: { color: "red", cycle: { clock: "nope", keys: [{ at: 0.5 }, { at: 0.2, sky: ["#fff"], color: "blue" }] } } }, builtinSystems).join("\n");
  for (const want of [/light\.color/, /light\.cycle\.clock/, /keys\[1\]\.at/, /keys\[1\]\.color/, /sky 의 색 수/]) assert.match(bad, want);
});

test("낮밤 검증: 꼴이 틀린 cycle 은 예외 없이 오류로, 섞다가 튀거나 사라지는 열쇠도 막는다", () => {
  const base = { vars: { score: 7, clock: 0 }, camera: { follow: "hero", orbit: { distance: 100 } } };
  const errs = (light: unknown, more: Partial<GameDef> = {}) => validateDef(def({ ...base, ...more, light: light as GameDef["light"] }), builtinSystems).join("\n");
  assert.match(errs({ cycle: { clock: "clock" } }), /keys: 열쇠 둘 이상/);
  assert.match(errs({ cycle: { clock: "clock", keys: {} } }), /keys: 열쇠 둘 이상/);
  assert.match(errs({ cycle: { clock: "clock", keys: [{ at: 0, from: ["a", "b", "c"], ambient: "0.5" }, { at: "0.5" }] } }), /keys\[0\]\.from[\s\S]*keys\[0\]\.ambient[\s\S]*keys\[1\]\.at/);
  assert.match(errs({ cycle: { clock: "clock", keys: [{ at: 0, fog: { color: "#fff", start: 100, end: 100 } }, { at: 0.5, fog: { color: "#fff", start: 0, end: 10 } }] } }), /keys\[0\]\.fog/);
  assert.match(errs({ cycle: { clock: "clock", keys: [{ at: 0, from: [1, 0, 0] }, { at: 0.5, from: [-1, 0, 0] }] } }), /정반대/);
  assert.match(errs({ cycle: { clock: "clock", keys: [{ at: 0, fog: { color: "#fff", start: 0, end: 10 } }, { at: 0.5 }] } }), /fog 를 적으려면/);
  assert.match(errs({ cycle: { clock: "clock", keys: [{ at: 0, sky: ["#fff"] }, { at: 0.5 }] } }), /sky 를 적으려면/);
  assert.equal(errs({ fog: { color: "#000", start: 0, end: 9 }, cycle: { clock: "clock", keys: [{ at: 0, sky: ["#fff"], fog: { color: "#fff", start: 0, end: 10 } }, { at: 0.5, from: [1, 0, 1] }] } }, { backdrop: { sky: ["#000"] } }), "");
});

test("재질 검증: 입체 조각과 모델 그림의 rough·metal 은 0~1", () => {
  const errs = (sprites: GameDef["sprites"]) => validateDef(def({ sprites: { ...def().sprites, ...sprites } }), builtinSystems).join("\n");
  assert.match(errs({ s: { solids: [{ shape: "box", size: [1, 1, 1], color: "#fff", rough: 2 }] } }), /solids\[0\]\.rough: 0~1/);
  assert.match(errs({ s: { solids: [{ shape: "box", size: [1, 1, 1], color: "#fff", metal: -1 }] } }), /solids\[0\]\.metal: 0~1/);
  assert.doesNotMatch(errs({ s: { solids: [{ shape: "box", size: [1, 1, 1], color: "#fff", rough: 0.3, metal: 1 }] } }), /rough|metal/);
  assert.match(errs({ m: { model: "car", rough: 2, metal: -0.1 } }), /sprites\.m\.rough: 0~1[\s\S]*sprites\.m\.metal: 0~1/);
});
