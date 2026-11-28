// 플랫포머 봇. 타일맵을 읽어 앞을 보고 점프 여부를 정한다.
// 타이틀 화면(플레이어가 없는 씬)에서는 jump 로 시작한다.
import type { Policy } from "../../src/engine/headless.ts";
import { hazardAt, solidAt } from "../../src/engine/tilemap.ts";

const onTitle = (s: Parameters<Policy>[0]) => s.scene === "title";

/** 시작만 누르고 아무것도 안 함 — 시간 초과로 져야 한다 */
export const idle: Policy = (s) => (onTitle(s) ? ["jump"] : []);

/** 오른쪽으로만 달림 (점프 안 함) — 레벨에 장애물이 있다는 것을 검증 */
export const runner: Policy = (s) => (onTitle(s) ? ["jump"] : ["right"]);

/** 오른쪽으로 달리다가 벽·구덩이·가시가 앞에 있으면 점프 */
export const jumper: Policy = (s, def) => {
  if (onTitle(s)) return ["jump"];
  const p = s.entities.find((e) => e.tags.includes("player"));
  if (!p) return [];
  const ts = def.tilemap!.tileSize;
  const front = p.pos.x + p.size.x / 2;
  const feet = p.pos.y + p.size.y / 2;
  const ahead = (dx: number) => front + dx;
  const wall = solidAt(def, ahead(ts * 0.5), feet - 4);
  // 구덩이 = 앞쪽 아래로 월드 끝까지 바닥이 없음 (플랫폼 끝은 그냥 걸어서 내려감)
  let gap = true;
  for (let y = feet + 4; y < def.world.height; y += ts / 2) if (solidAt(def, ahead(ts * 0.4), y)) gap = false;
  const spike = hazardAt(def, ahead(ts * 0.6), feet - 4) || hazardAt(def, ahead(ts * 1.1), feet - 4);
  return wall || gap || spike ? ["right", "jump"] : ["right"];
};

export const bots = { idle, runner, jumper };
