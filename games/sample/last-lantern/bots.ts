// 플레이테스트 봇 (약한 봇 → 숙련 봇 순). 메뉴 씬(타이틀·주인공 고르기·강화 카드)에서는 confirm 을 번갈아 눌러 첫 버튼을 고른다.
import { entitiesWith } from "../../../engine/sim/ecs.ts";
import type { Policy } from "../../../engine/sim/headless.ts";
import type { GameDef, State } from "../../../engine/sim/types.ts";
import { C } from "./components.gen.ts";
import { len } from "../../../engine/sim/math.ts";

/** 메뉴 씬이면 confirm 을 한 틱 걸러 누른다 (새로 누를 때만 고르므로). 주인공 고르기에서는 오른쪽으로 heroIndex 칸 옮긴 뒤 */
function menu(s: State, heroIndex: number): string[] | undefined {
  if (s.scene === "play") return undefined;
  if (s.scene === "title" && s.sceneTick < 26 + heroIndex * 4) return s.sceneTick >= 24 && s.sceneTick < 24 + heroIndex * 4 && s.sceneTick % 4 === 0 ? ["right"] : [];
  return s.tick % 2 ? ["confirm"] : [];
}

/** 시작만 누르고 서 있는다 (하한) */
export const idle: Policy = (s) => menu(s, 0) ?? [];

/** 무작위로 걷는다 */
export const wander: Policy = (s) => menu(s, 0) ?? [["left", "up"], ["right"], ["down"], ["left"], ["right", "down"], ["up"]][Math.floor(s.tick / 90) % 6];

/** 가까운 적에게서 멀어지고, 위험이 없으면 동전 쪽으로, 벽에서는 가운데로 걷는다 */
function kiter(heroIndex: number): Policy {
  return (s: State, def: GameDef) => {
    const m = menu(s, heroIndex);
    if (m) return m;
    const hero = entitiesWith(s, C.hero)[0];
    if (!hero) return [];
    let fx = 0, fy = 0;
    for (const f of entitiesWith(s, C.foe)) {
      const dx = hero.pos.x - f.pos.x, dy = hero.pos.y - f.pos.y, d2 = dx * dx + dy * dy;
      if (d2 > 110 * 110) continue;
      const w = 1 / Math.max(80, d2);
      fx += dx * w;
      fy += dy * w;
    }
    for (const b of entitiesWith(s, C.bolt)) {
      const dx = hero.pos.x - b.pos.x, dy = hero.pos.y - b.pos.y, d2 = dx * dx + dy * dy;
      if (d2 < 60 * 60) (fx += (dx * 2) / Math.max(40, d2)), (fy += (dy * 2) / Math.max(40, d2));
    }
    const danger = len(fx, fy);
    if (danger < 0.01) {
      // 안전하면 가까운 동전·상자·물약 쪽으로
      let best: { x: number; y: number } | undefined, bd = Infinity;
      for (const g of [...entitiesWith(s, C.gem), ...entitiesWith(s, C.chest)]) {
        const d = Math.abs(g.pos.x - hero.pos.x) + Math.abs(g.pos.y - hero.pos.y);
        if (d < bd) (bd = d), (best = g.pos);
      }
      if (best && bd < 300) (fx = best.x - hero.pos.x), (fy = best.y - hero.pos.y);
    }
    // 벽과 귀퉁이에 몰리지 않게 가운데로 당긴다
    const cx = def.world.width / 2, cy = def.world.height / 2;
    const ex = (hero.pos.x - cx) / (def.world.width / 2), ey = (hero.pos.y - cy) / (def.world.height / 2);
    const k = len(fx, fy) || 1;
    fx = fx / k - (Math.abs(ex) > 0.6 ? ex : 0) * 1.5;
    fy = fy / k - (Math.abs(ey) > 0.6 ? ey : 0) * 1.5;
    const out: string[] = [];
    if (fx > 0.35) out.push("right");
    if (fx < -0.35) out.push("left");
    if (fy > 0.35) out.push("down");
    if (fy < -0.35) out.push("up");
    if (danger > 0.05 && s.tick % 2 === 0) out.push("dash"); // 몰리면 굴러 빠져나간다
    return out;
  };
}

/** 기사(단검)로 버틴다 */
export const knight = kiter(0);
/** 엘프(화살) */
export const elf = kiter(1);
/** 드워프(도끼) */
export const dwarf = kiter(2);
/** 마법사(불꽃 병) */
export const wizard = kiter(3);
/** 도마뱀(등불 파동) */
export const lizard = kiter(4);

export const bots = { idle, wander, knight, elf, dwarf, wizard, lizard };
