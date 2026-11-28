// Dodge 전용 시스템: 게임 규칙(피격·점수·목숨)과 보석 자석. 수치는 game.json 의 with 파라미터.
import { core, numCol } from "../../engine/sim/ecs.ts";
import { num, ref, system } from "../../engine/sim/params.ts";
import { builtinSystems } from "../../engine/sim/systems.ts";
import * as spawner from "../../modules/spawner/index.ts";
import * as inputMove from "../../modules/input-move/index.ts";
import * as followPointer from "../../modules/follow-pointer/index.ts";
import * as hurt from "../../modules/hurt/index.ts";
import type { SystemRegistry } from "../../engine/sim/types.ts";
import { C, E, F, V, vars } from "./components.gen.ts";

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

/** 규칙: 운석에 맞으면(hurt 모듈이 낸 hurt, 무적은 모듈) 운석이 깨지고 목숨이 준다, 보석은 점수, 하트는 목숨 (a=플레이어 b=부딪힌 것) */
const rules = system(
  { hitLives: num(), gemScore: num(), heartLives: num(), gemPop: ref("prefab") },
  "hurt: 운석 삭제·lives-hitLives / pickup: 보석 삭제·score+gemScore, 그 자리에 gemPop / heal: 하트 삭제·lives+heartLives",
  (ctx, p) => {
    const v = vars(ctx.game);
    for (const ev of ctx.events(E.hurt, E.pickup, E.heal)) {
      if (ev.b === undefined) continue;
      if (ev.type === E.hurt) {
        ctx.destroy(ev.b);
        v[V.lives] -= p.hitLives;
      } else if (ev.type === E.pickup) {
        ctx.spawn(p.gemPop, { at: ev.b });
        ctx.destroy(ev.b);
        v[V.score] += p.gemScore;
      } else if (ev.type === E.heal) {
        ctx.destroy(ev.b);
        v[V.lives] += p.heartLives;
      }
    }
  },
);

/** 운석이 구른다: spin.speed 도/초로 그림을 돌린다 (충돌 원은 그대로) */
const spin = system({}, "spin 엔티티의 look.angle 을 spin.speed 도/초로 돌린다", (ctx) => {
  for (const t of ctx.tables(C.spin, C.look)) {
    const angle = numCol(t, F.look.angle), speed = numCol(t, F.spin.speed);
    if (!angle || !speed) continue;
    for (let r = 0; r < t.ids.length; r++) angle[r] = (angle[r] + speed[r] * ctx.dt) % 360;
  }
});

/** 먹은 보석의 잔상: 커지면서 사라진다 (지우기는 lifespan) */
const pop = system({}, "pop 엔티티가 pop.grow 배/초로 커지며 lifespan.ticks / pop.ticks 만큼 비친다", (ctx) => {
  for (const t of ctx.tables(C.pop, C.look, C.lifespan)) {
    const scale = numCol(t, F.look.scale), alpha = numCol(t, F.look.alpha), grow = numCol(t, F.pop.grow), ticks = numCol(t, F.pop.ticks), left = numCol(t, F.lifespan.ticks);
    if (!scale || !alpha || !grow || !ticks || !left) continue;
    for (let r = 0; r < t.ids.length; r++) {
      scale[r] += grow[r] * ctx.dt;
      alpha[r] = left[r] / ticks[r];
    }
  }
});

/** 버틴 시간 점수·최고 기록·승패 */
const survival = system(
  { everyTicks: num(), points: num(), winScore: num() },
  "everyTicks 틱마다 score+points, best 는 score 의 최댓값. 목숨이 없으면 패배, score 가 winScore 이상이면 승리",
  (ctx, p) => {
    const v = vars(ctx.game);
    if (ctx.game.sceneTick % p.everyTicks === p.everyTicks - 1) v[V.score] += p.points;
    v[V.best] = Math.max(v[V.best], v[V.score]);
    if (v[V.lives] <= 0) return void (ctx.game.status = "lost"); // 판이 끝나면 승리 판정은 하지 않는다
    if (v[V.score] >= p.winScore) ctx.game.status = "won";
  },
);

export const systems: SystemRegistry = { ...builtinSystems, ...spawner.systems, ...inputMove.systems, ...followPointer.systems, ...hurt.systems, magnet, rules, survival, spin, pop };
