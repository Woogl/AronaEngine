// 플레이테스트 봇 (약한 봇 → 숙련 봇 순). 타이틀에서는 start 로 시작한다.
import { entitiesWith } from "../../../engine/sim/ecs.ts";
import { fieldOf } from "../../../engine/sim/components.ts";
import type { Policy } from "../../../engine/sim/headless.ts";

/** 깃발은 부대 가운데보다 이만큼 위에 뜬다 (roster 의 flagUp 기본값): 깃발 아래 병사들을 겨눈다 */
const FLAG_UP = 34;

/** 시작만 누르고 아무것도 안 함: 병사들이 알아서 싸운다 */
export const idle: Policy = (s) => (s.scene === "title" || s.scene === "victory" || s.scene === "defeat" ? ["start"] : []);

/** 전군을 골라 가장 가까운 적 부대로 보내고, 맞붙으면 돌격과 화살비를 쓴다 */
export const commander: Policy = (s, def) => {
  if (s.scene === "title") return ["start"];
  if (s.scene === "victory" || s.scene === "defeat") return [];
  const squads = entitiesWith(s, "squad");
  const ours = squads.filter((e) => fieldOf(e.components, "squad.side") === 1), theirs = squads.filter((e) => fieldOf(e.components, "squad.side") === 2);
  if (!ours.length || !theirs.length) return [];
  const cx = ours.reduce((a, e) => a + e.pos.x, 0) / ours.length, cy = ours.reduce((a, e) => a + e.pos.y, 0) / ours.length;
  let to = theirs[0], best = Infinity;
  for (const e of theirs) {
    const dx = e.pos.x - cx, dy = e.pos.y - cy, d = dx * dx + dy * dy;
    if (d < best) [best, to] = [d, e];
  }
  // 화면 밖의 적은 화면 가장자리 쪽을 눌러 그쪽으로 간다 (포인터 토큰은 화면 좌표)
  const view = def.view ?? def.world;
  const px = Math.round(Math.min(view.width - 4, Math.max(4, to.pos.x - s.camera.x))), py = Math.round(Math.min(view.height - 4, Math.max(4, to.pos.y + FLAG_UP - s.camera.y)));
  const at = `@${px},${py}`, t = s.sceneTick % 45;
  if (t === 0) return ["all"];
  if (t === 2) return ["order", at];
  const close = best < 260 * 260;
  if (t === 10 && close && s.vars.chargeCd === 0) return ["charge"];
  if (t === 20 && close && s.vars.volleyCd === 0) return ["volley", at];
  // 화면이 군대를 따라가게
  const ex = s.camera.x + view.width / 2, ey = s.camera.y + view.height / 2;
  return [...(cx > ex + 80 ? ["right"] : cx < ex - 80 ? ["left"] : []), ...(cy > ey + 60 ? ["down"] : cy < ey - 60 ? ["up"] : [])];
};

export const bots = { idle, commander };
