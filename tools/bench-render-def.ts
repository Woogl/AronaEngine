// 브라우저 렌더 벤치(`npm run bench:render`)가 띄우는 게임 정의: 스프라이트 n 개가 화면 안에서 튕기며 움직인다 (실제 게임과 같은 길: step → buildFrame → WebGPU).
import type { GameDef, PixelSpriteDef } from "../engine/sim/types.ts";

const SIZE = 16;
const COLORS = [
  ["#7dd3fc", "#0ea5e9"],
  ["#fca5a5", "#ef4444"],
  ["#86efac", "#22c55e"],
  ["#fde68a", "#f59e0b"],
];

/** 외곽선 + 2단 명암의 16×16 공 (색만 다른 그림 여러 장: 아틀라스의 서로 다른 칸을 쓰게) */
function ball(light: string, dark: string): PixelSpriteDef {
  const c = (SIZE - 1) / 2;
  const pixels = Array.from({ length: SIZE }, (_, y) =>
    Array.from({ length: SIZE }, (_, x) => {
      const d2 = (x - c) * (x - c) + (y - c) * (y - c);
      if (d2 > 7.5 * 7.5) return ".";
      if (d2 > 6.2 * 6.2) return "o";
      return x + y < SIZE - 2 ? "l" : "d";
    }).join(""),
  );
  return { pixels, palette: { o: "#0f172a", l: light, d: dark } };
}

export function renderBenchDef(n: number): GameDef {
  const width = 960, height = 540;
  // 결정론적 배치 (난수 대신 비트를 섞는 해시: 화면 전체에 고르게 퍼진다)
  const h = (i: number, k: number) => {
    let v = Math.imul((i * 4 + k) ^ 0x9e3779b9, 0x85ebca6b);
    v = Math.imul(v ^ (v >>> 13), 0xc2b2ae35);
    return ((v ^ (v >>> 16)) >>> 0) / 4294967296;
  };
  const kinds = COLORS.length;
  const initial: GameDef["initial"] = [];
  for (let i = 0; i < n; i++)
    initial.push({
      prefab: `ball${i % kinds}`,
      pos: { x: 16 + h(i, 1) * (width - 32), y: 16 + h(i, 2) * (height - 32) },
      vel: { x: (h(i, 3) - 0.5) * 240, y: (h(i, 4) - 0.5) * 240 },
    });
  return {
    id: "bench-render",
    title: "렌더 벤치",
    description: `스프라이트 ${n}개`,
    tickRate: 60,
    world: { width, height, background: "#020617" },
    actions: {},
    vars: {},
    components: { ball: {} },
    sprites: Object.fromEntries(COLORS.map(([light, dark], i) => [`ball${i}`, ball(light, dark)])),
    prefabs: Object.fromEntries(COLORS.map((_, i) => [`ball${i}`, { components: { ball: {} }, collider: { shape: "circle" as const, w: SIZE, h: SIZE }, sprite: `ball${i}` }])),
    initial,
    systems: [{ use: "move" }, { use: "clampToWorld", with: { tag: "ball", bounce: true } }],
  };
}

/** 입체 하나가 차지하는 바닥 한 변 (자리는 흩어 놓아 겹치기도 한다: 밀도만 정한다) */
const SPACING = 44;

/** 3D 벤치 장면: 입체 n 개(상자·나무·공·기둥 4종)가 바닥 판 위에서 튕기며 움직이고 궤도 카메라가 전체를 내려다본다 (step → buildFrame 의 mesh 명령 → WebGPU 인스턴싱) */
export function renderBench3dDef(n: number): GameDef {
  const side = Math.max(1200, Math.ceil(Math.sqrt(n)) * SPACING);
  const h = (i: number, k: number) => {
    let v = Math.imul((i * 4 + k) ^ 0x9e3779b9, 0x85ebca6b);
    v = Math.imul(v ^ (v >>> 13), 0xc2b2ae35);
    return ((v ^ (v >>> 16)) >>> 0) / 4294967296;
  };
  const sprites: GameDef["sprites"] = {
    crate: { solids: [{ shape: "box", size: [26, 26, 22], at: [0, 0, 11], color: "#c58f4e" }, { shape: "box", size: [28, 28, 4], at: [0, 0, 22], color: "#a26f36" }] },
    tree: { solids: [{ shape: "cylinder", size: [6, 6, 16], at: [0, 0, 8], color: "#8a5a3c" }, { shape: "cone", size: [26, 26, 30], at: [0, 0, 30], color: "#2f9e58" }] },
    orb: { solids: [{ shape: "ball", size: [24, 24, 24], at: [0, 0, 12], color: "#7dd3fc" }] },
    post: { solids: [{ shape: "cylinder", size: [12, 12, 34], at: [0, 0, 17], color: "#fca5a5" }, { shape: "ball", size: [16, 16, 16], at: [0, 0, 38], color: "#fde68a" }] },
  };
  const kinds = Object.keys(sprites);
  // 바닥 판: 카메라가 따라갈 대상(월드 가운데)이자 입체가 놓인 땅
  const initial: GameDef["initial"] = [{ prefab: "floor", pos: { x: side / 2, y: side / 2 } }];
  for (let i = 0; i < n; i++)
    initial.push({
      prefab: kinds[i % kinds.length],
      pos: { x: 16 + h(i, 1) * (side - 32), y: 16 + h(i, 2) * (side - 32) },
      vel: { x: (h(i, 3) - 0.5) * 120, y: (h(i, 4) - 0.5) * 120 },
    });
  return {
    id: "bench-render-3d",
    title: "3D 렌더 벤치",
    description: `입체 ${n}개`,
    tickRate: 60,
    world: { width: side, height: side, background: "#0b1220" },
    view: { width: 960, height: 540 },
    actions: {},
    vars: {},
    camera: { follow: "floor", orbit: { distance: side * 1.15, pitch: 42, yaw: -90, fov: 40 } },
    light: { from: [-0.5, 0.6, 0.9], ambient: 0.45 },
    components: { ball: {}, floor: {} },
    sprites: { ...sprites, floor: { solids: [{ shape: "box", size: [side, side, 4], at: [0, 0, -2], color: "#1e293b" }] } },
    prefabs: {
      floor: { components: { floor: {}, height: {} }, collider: { w: side, h: side }, sprite: "floor" },
      ...Object.fromEntries(kinds.map((k) => [k, { components: { ball: {}, height: { tall: 30 } }, collider: { w: 26, h: 26 }, sprite: k }])),
    },
    initial,
    systems: [{ use: "move" }, { use: "clampToWorld", with: { tag: "ball", bounce: true } }],
  };
}
