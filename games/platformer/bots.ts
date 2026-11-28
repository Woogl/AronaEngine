// 플랫포머 봇. 타일맵과 적을 읽어 앞을 보고 점프 여부를 정한다.
// 메뉴 씬(플레이어가 없는 씬)에서는 jump 로 시작한다.
import type { Policy } from "../../engine/sim/headless.ts";
import { hazardAt, solidAt } from "../../engine/sim/tilemap.ts";
import { has } from "../../engine/sim/components.ts";
import { C } from "./components.gen.ts";
import { entities } from "../../engine/sim/ecs.ts";
import type { Entity, State } from "../../engine/sim/types.ts";

const player = (s: State) => entities(s).find((e) => has(e, C.player));
const onMenu = (s: State) => s.scene === "title";

/** 시작만 누르고 아무것도 안 함 — 시간 초과로 져야 한다 */
export const idle: Policy = (s) => (onMenu(s) ? ["jump"] : []);

/** 오른쪽으로만 달림 (점프 안 함) — 레벨에 장애물이 있다는 것을 검증 */
export const runner: Policy = (s) => (onMenu(s) ? ["jump"] : ["right"]);

/** 오른쪽으로 달리다가 벽·구덩이·가시·적이 앞에 있으면 점프. 올라가는 동안 버튼을 유지해 최대 높이로 */
export const jumper: Policy = (s, def) => {
  if (onMenu(s)) return ["jump"];
  const p = player(s);
  if (!p) return [];
  if (p.vel.y < 0 && !p.onGround) return ["right", "jump"]; // 가변 점프: 끝까지 누름
  const ts = def.tilemap!.tileSize;
  const front = p.pos.x + p.collider.w / 2;
  const feet = p.pos.y + p.collider.h / 2;
  const ahead = (dx: number) => front + dx;
  const wall = solidAt(def, ahead(ts * 0.5), feet - 4);
  // 구덩이 = 앞쪽 아래로 월드 끝까지 바닥이 없음 (플랫폼 끝은 그냥 걸어서 내려감)
  let gap = true;
  for (let y = feet + 4; y < def.world.height; y += ts / 2) if (solidAt(def, ahead(ts * 0.4), y)) gap = false;
  const spike = hazardAt(def, ahead(ts * 0.6), feet - 4) || hazardAt(def, ahead(ts * 1.1), feet - 4);
  const enemy = entities(s).some(
    (e: Entity) => has(e, C.enemy) && e.pos.x > p.pos.x && e.pos.x - p.pos.x < ts * 2.2 && Math.abs(e.pos.y - p.pos.y) < ts,
  );
  return p.onGround && (wall || gap || spike || enemy) ? ["right", "jump"] : ["right"];
};

export const bots = { idle, runner, jumper };
