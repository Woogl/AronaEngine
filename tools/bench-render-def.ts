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
