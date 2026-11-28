// 그리기 목록(draw.ts)과 WebGPU 색 해석: 백엔드와 무관하게 같은 화면이 나오도록 목록 자체를 검사한다.
import assert from "node:assert/strict";
import { test } from "node:test";
import { buildFrame } from "./draw.ts";
import { parseColor } from "../browser/render-webgpu.ts";
import { createState } from "./world.ts";
import type { GameDef } from "./types.ts";

const px = (c: string) => ({ pixels: [c + c, c + c], palette: { a: "#f00", b: "#0f0" } });
const def = (patch: Partial<GameDef> = {}): GameDef => ({
  id: "t",
  title: "t",
  description: "t",
  thumbnail: {},
  tickRate: 10,
  world: { width: 100, height: 80, background: "#123" },
  actions: {},
  vars: { score: 7 },
  components: { hero: {} },
  sprites: { a: px("a"), b: px("b") },
  prefabs: { hero: { components: { hero: {} }, sprite: "a", size: { x: 10, y: 10 }, drawSize: { x: 20, y: 20 }, facing: -1 }, dot: { shape: "circle", size: { x: 6, y: 6 }, color: "#0f0" } },
  initial: [{ prefab: "hero", pos: { x: 50, y: 40 } }, { prefab: "dot", pos: { x: 10, y: 10 } }],
  systems: [],
  hud: [{ text: "SCORE {score}", x: 90, y: 12, align: "right", size: 10 }],
  ...patch,
});

test("그리기 목록: 배경 → 월드(스프라이트·원) → HUD 순서, 좌우 반전 스프라이트는 같은 칸에", () => {
  const f = buildFrame(def(), createState(def(), 1), { measure: (t) => t.length * 5 });
  assert.deepEqual(f.cmds.map((c) => c.k), ["rect", "sprite", "circle", "text"]);
  assert.deepEqual(f.cmds[0], { k: "rect", x: 0, y: 0, w: 100, h: 80, color: "#123" });
  const sp = f.cmds[1];
  assert.ok(sp.k === "sprite" && sp.flip === true && sp.x === 40 && sp.y === 25 && sp.w === 20);
  const tx = f.cmds[3];
  assert.ok(tx.k === "text" && tx.text === "SCORE 7" && tx.x === 90 - 35, "오른쪽 정렬은 측정한 너비만큼 왼쪽에서 시작");
});

test("그리기 목록: 카메라는 월드 층만 옮기고, 끝난 판은 덮개 위에 문구", () => {
  const d = def({ view: { width: 50, height: 40 } });
  const s = createState(d, 1);
  s.status = "lost";
  const f = buildFrame(d, s, { cam: { x: 20, y: 10 } });
  const circle = f.cmds.find((c) => c.k === "circle");
  assert.ok(circle && circle.x === 10 - 20 && circle.y === 10 - 10);
  assert.deepEqual(f.cmds.slice(-3).map((c) => c.k), ["rect", "text", "text"]);
});

test("WebGPU 색 해석: #rgb #rrggbb #rrggbbaa rgba()", () => {
  assert.deepEqual(parseColor("#fff"), [1, 1, 1, 1]);
  assert.deepEqual(parseColor("#ff000080").map((v) => Math.round(v * 255)), [255, 0, 0, 128]);
  assert.deepEqual(parseColor("rgba(0, 0, 0, 0.55)"), [0, 0, 0, 0.55]);
});
