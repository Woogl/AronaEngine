// Dusk Dash 전용 시스템: 저절로 달리기와 카메라 줌(dash), 불씨·죽음·도착 규칙(rules). 이동·충돌·점프 같은 장치는 빌트인과 모듈. 수치는 game.json 의 with.
import { core } from "../../engine/sim/ecs.ts";
import { num, ref, system } from "../../engine/sim/params.ts";
import { builtinSystems } from "../../engine/sim/systems.ts";
import * as jump from "../../modules/jump/index.ts";
import * as motionState from "../../modules/motion-state/index.ts";
import type { SystemRegistry } from "../../engine/sim/types.ts";
import { E, V } from "./components.gen.ts";

/** 저절로 달리기: 버튼은 점프 하나뿐이다. 달린 거리(칸)를 dist 에 적고, 땅에서는 가까이 공중에서는 넓게 보이도록 camZoom 을 정한다 */
const dash = system(
  { tag: ref("component"), speed: num(), groundZoom: num(), airZoom: num() },
  "tag 엔티티의 가로 속도를 speed 로 두고, dist = 지나온 타일 칸 수, camZoom = 땅에 있으면 groundZoom·공중이면 airZoom (카메라가 부드럽게 따라간다). jump·gravity 앞에 둔다",
  (ctx, p) => {
    const ts = ctx.def.tilemap?.tileSize ?? 1;
    for (const t of ctx.tables(p.tag)) {
      const c = core(t);
      for (let r = 0; r < t.ids.length; r++) {
        c.vx[r] = p.speed;
        ctx.game.vars[V.dist] = Math.floor(c.x[r] / ts);
        ctx.game.vars[V.camZoom] = c.onGround[r] ? p.groundZoom : p.airZoom;
      }
    }
  },
);

/** 불씨·죽음·도착 (overlap·touchHazard·outside 가 낸 이벤트) */
const rules = system(
  { tag: ref("component") },
  "pickup: 불씨 삭제·embers+1 / spiked·fell: tag 엔티티 삭제·패배 / goal: best=max(best,embers)·승리. overlap 뒤에 둔다",
  (ctx, p) => {
    const v = ctx.game.vars;
    for (const { b } of ctx.events(E.pickup)) {
      if (b === undefined || !ctx.alive(b)) continue;
      ctx.destroy(b);
      v[V.embers] += 1;
    }
    if (ctx.events(E.spiked).length + ctx.events(E.fell).length > 0) {
      for (const t of ctx.tables(p.tag)) for (const id of t.ids) ctx.destroy(id);
      return void (ctx.game.status = "lost");
    }
    if (ctx.events(E.goal).length > 0) {
      v[V.best] = Math.max(v[V.best], v[V.embers]);
      ctx.game.status = "won";
    }
  },
);

export const systems: SystemRegistry = { ...builtinSystems, ...jump.systems, ...motionState.systems, dash, rules };
