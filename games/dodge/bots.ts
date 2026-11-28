// 플레이테스트 봇. 실제 플레이어 실력의 하한/상한을 흉내내 밸런스를 수치로 검증한다.
// 타이틀(플레이어가 없는 씬)에서는 start 로 시작한다.
import { has } from "../../engine/sim/components.ts";
import { C } from "./components.gen.ts";
import { entities } from "../../engine/sim/ecs.ts";
import type { Policy } from "../../engine/sim/headless.ts";

/** 시작만 누르고 아무것도 안 함 — "가만히 있으면 진다"를 검증 */
export const idle: Policy = (s) => (s.scene === "title" ? ["start"] : []);

/** 탐욕적 회피 봇: 좌/정지/우 후보 위치의 위험도를 계산해 가장 안전한 쪽으로 이동, 안전하면 보석 쪽으로 */
export const greedy: Policy = (s, def) => {
  if (s.scene === "title") return ["start"];
  const p = entities(s).find((e) => has(e, C.player));
  if (!p) return [];
  const rocks = entities(s).filter((e) => has(e, C.hazard));
  const gems = entities(s).filter((e) => has(e, C.gem) || has(e, C.heart));
  const width = def.world.width;
  const danger = (x: number) =>
    rocks.reduce((sum, r) => {
      const dy = p.pos.y - r.pos.y;
      if (dy < -30 || dy > 260) return sum;
      const rx = r.pos.x + (r.vel.x * dy) / Math.max(60, r.vel.y); // 도착 시점 x 예측
      const reach = r.collider.w / 2 + p.collider.w / 2 + 14;
      const dx = Math.abs(rx - x);
      return sum + (dx < reach ? (260 - dy) * (reach - dx) : 0);
    }, 0) + (x < 20 || x > width - 20 ? 1e6 : 0);
  const options: [string[], number][] = [
    [["left"], p.pos.x - 30],
    [[], p.pos.x],
    [["right"], p.pos.x + 30],
  ];
  const gem = gems.sort((a, b) => b.pos.y - a.pos.y)[0];
  const scored = options.map(([a, x]) => [a, danger(x) + (gem ? Math.abs(gem.pos.x - x) * 0.5 : 0)] as const);
  scored.sort((a, b) => a[1] - b[1]);
  return scored[0][0];
};

export const bots = { idle, greedy };
