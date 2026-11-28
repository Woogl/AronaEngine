// Dodge 전용 시스템: 게임 규칙(피격·점수·목숨)과 보석 자석. 수치는 game.json 의 with 파라미터.
import { core } from "../../engine/sim/ecs.ts";
import { num, ref, system } from "../../engine/sim/params.ts";
import { builtinSystems } from "../../engine/sim/systems.ts";
import * as spawner from "../../modules/spawner/index.ts";
import * as controlVelocity from "../../modules/control-velocity/index.ts";
import * as followPointer from "../../modules/follow-pointer/index.ts";
import type { SystemRegistry } from "../../engine/sim/types.ts";
import { E, F, V } from "./components.gen.ts";

const magnet = system(
  { tag: ref("component"), target: ref("component"), radius: num(), strength: num() },
  "tag 엔티티가 radius 안의 target 쪽으로 x 방향만 끌려옴 (보석 자석)",
  (ctx, p) => {
    // target 컴포넌트를 가진 첫 엔티티 (생성 순서)
    const first = ctx.rows(p.target)[0];
    if (!first) return;
    const tx = core(first.t).x[first.row], ty = core(first.t).y[first.row];
    for (const t of ctx.tables(p.tag)) {
      const c = core(t);
      for (let r = 0; r < t.ids.length; r++) {
        const dx = tx - c.x[r];
        const dy = ty - c.y[r];
        const d = Math.sqrt(dx * dx + dy * dy);
        c.vx[r] = d < p.radius && d > 0 ? (dx / d) * p.strength : 0;
      }
    }
  },
);

/** 규칙: 운석에 맞으면 목숨이 줄고 잠깐 무적, 보석은 점수, 하트는 목숨 (collide 가 낸 hit·pickup·heal 이벤트, a=플레이어 b=부딪힌 것) */
const rules = system(
  { hitLives: num(), blinkTicks: num(), gemScore: num(), heartLives: num() },
  "hit: 운석 삭제·lives-hitLives·blink.ticks=blinkTicks / pickup: 보석 삭제·score+gemScore / heal: 하트 삭제·lives+heartLives",
  (ctx, p) => {
    const v = ctx.state.vars;
    for (const ev of ctx.state.events) {
      if (ev.b === undefined) continue;
      if (ev.type === E.hit) {
        ctx.destroy(ev.b);
        v[V.lives] -= p.hitLives;
        if (ev.a !== undefined) ctx.setField(ev.a, F.blink.ticks, p.blinkTicks);
      } else if (ev.type === E.pickup) {
        ctx.destroy(ev.b);
        v[V.score] += p.gemScore;
      } else if (ev.type === E.heal) {
        ctx.destroy(ev.b);
        v[V.lives] += p.heartLives;
      }
    }
  },
);

/** 버틴 시간 점수·최고 기록·승패 */
const survival = system(
  { every: num(), points: num(), winScore: num() },
  "every 틱마다 score+points, best 는 score 의 최댓값. 목숨이 없으면 패배, score 가 winScore 이상이면 승리",
  (ctx, p) => {
    const v = ctx.state.vars;
    if (ctx.state.tick % p.every === p.every - 1) v[V.score] += p.points;
    v[V.best] = Math.max(v[V.best], v[V.score]);
    if (v[V.lives] <= 0) return void (ctx.state.status = "lost"); // 판이 끝나면 승리 판정은 하지 않는다
    if (v[V.score] >= p.winScore) ctx.state.status = "won";
  },
);

export const systems: SystemRegistry = { ...builtinSystems, ...spawner.systems, ...controlVelocity.systems, ...followPointer.systems, magnet, rules, survival };
