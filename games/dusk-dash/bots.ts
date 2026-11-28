// Dusk Dash 봇 (하한 → 상한 순). 타이틀·결과 화면(플레이어가 없는 씬)에서는 jump 로 넘어간다.
import type { Policy } from "../../engine/sim/headless.ts";
import { has } from "../../engine/sim/components.ts";
import { entities } from "../../engine/sim/ecs.ts";
import { hazardAt, solidAt } from "../../engine/sim/tilemap.ts";
import { C } from "./components.gen.ts";

/** 시작만 누르고 뛰지 않는다: 첫 구덩이에 빠져야 한다 */
export const idle: Policy = (s) => (s.scene === "run" ? [] : ["jump"]);

/** 앞을 보고 뛴다: 발 앞이 구덩이·가시이거나 벽이면 점프, 올라가는 동안은 버튼을 유지해 끝까지 뛴다 */
export const hopper: Policy = (s, scene) => {
  if (s.scene !== "run") return ["jump"];
  const p = entities(s).find((e) => has(e, C.player));
  if (!p) return [];
  if (!p.onGround) return p.vel.y < 0 ? ["jump"] : [];
  const ts = scene.tilemap?.tileSize ?? 32;
  const front = p.pos.x + p.collider.w / 2, feet = p.pos.y + p.collider.h / 2;
  const groundAt = (x: number) => {
    for (let y = feet + 4; y < scene.world.height; y += ts / 2) if (solidAt(scene, x, y)) return true;
    return false;
  };
  const pit = !groundAt(front + ts * 0.5);
  const thorn = hazardAt(scene, front + ts * 0.7, feet - 4);
  const wall = solidAt(scene, front + ts * 0.9, feet - 4);
  return pit || thorn || wall ? ["jump"] : [];
};

export const bots = { idle, hopper };
