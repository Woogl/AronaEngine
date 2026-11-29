// 성능 측정 (`npm run bench`): 엔티티 수별 헤드리스 한 틱 시간. 탄막처럼 총알 N 발이 움직이고, 적·플레이어와 충돌 검사한다.
//   npm run bench               기본 크기들 (500·2000·5000·10000)
//   npm run bench -- 10000      그 크기만
//   npm run bench -- --state    State 열 형식별 복사·해시·워커 전달 시간 (tools/bench-state.ts)
// 목표 (ROADMAP M1): 10,000 엔티티가 한 틱 16ms 안.
import { performance } from "node:perf_hooks";
import { system } from "../engine/sim/params.ts";
import { builtinSystems } from "../engine/sim/systems.ts";
import { numVar } from "../engine/sim/vars.ts";
import { createState, step } from "../engine/sim/world.ts";
import type { GameDef } from "../engine/sim/types.ts";

export function benchDef(n: number): GameDef {
  const width = 2000, height = 2000;
  const enemies = 50;
  const initial: GameDef["initial"] = [{ prefab: "player", pos: { x: width / 2, y: height - 40 } }];
  // 결정론적 배치 (난수 대신 간단한 해시)
  const h = (i: number, k: number) => (((i * 2654435761 + k * 40503) >>> 0) % 100000) / 100000;
  for (let i = 0; i < enemies; i++) initial.push({ prefab: "enemy", pos: { x: h(i, 1) * width, y: h(i, 2) * height * 0.3 } });
  for (let i = 0; i < n; i++) initial.push({ prefab: "bullet", pos: { x: h(i, 3) * width, y: h(i, 4) * height } });
  return {
    id: "bench",
    title: "bench",
    description: "bench",
    tickRate: 60,
    world: { width, height, background: "#000" },
    actions: {},
    vars: { hits: 0 },
    components: { player: {}, enemy: {}, bullet: {}, hp: { v: 1000000 } },
    prefabs: {
      player: { components: { player: {}, hp: {} }, collider: { w: 12, h: 12 } },
      enemy: { components: { enemy: {}, hp: {} }, collider: { w: 24, h: 24 } },
      bullet: { components: { bullet: {} }, collider: { shape: "circle", w: 6, h: 6 }, vel: { x: 30, y: 40 } },
    },
    initial,
    systems: [
      { use: "move" },
      { use: "overlap", with: { a: "player", b: "bullet", event: "hit" } },
      { use: "overlap", with: { a: "enemy", b: "bullet", event: "hit" } },
      { use: "countHits" },
    ],
  };
}

// 게임 규칙 몫의 부하: 이벤트마다 변수 하나 (게임 systems.ts 의 반응과 같은 꼴)
const systems = {
  ...builtinSystems,
  countHits: system({}, "bench: hit 이벤트마다 hits+1", (ctx) => {
    for (const ev of ctx.game.events) if (ev.type === "hit") ctx.game.vars.hits = numVar(ctx.game.vars, "hits") + 1;
  }),
};

export function benchTick(n: number, ticks = 60): { msPerTick: number; entities: number } {
  const def = benchDef(n);
  let s = createState(def, 1);
  for (let i = 0; i < 5; i++) s = step(def, systems, s, []); // 준비 운동
  const t0 = performance.now();
  for (let i = 0; i < ticks; i++) s = step(def, systems, s, []);
  return { msPerTick: (performance.now() - t0) / ticks, entities: n + 51 };
}

if (process.argv[1]?.endsWith("bench.ts") && process.argv.includes("--state")) await import("./bench-state.ts");
else if (process.argv[1]?.endsWith("bench.ts")) {
  const sizes = process.argv[2] ? [Number(process.argv[2])] : [500, 2000, 5000, 10000];
  for (const n of sizes) {
    const r = benchTick(n, n >= 5000 ? 20 : 60);
    console.log(`${String(r.entities).padStart(6)} 엔티티: ${r.msPerTick.toFixed(2)} ms/틱 ${r.msPerTick <= 16 ? "✓" : "✗ (16ms 초과)"}`);
  }
}
