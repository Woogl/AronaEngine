// Breakout 전용 시스템: 게임 규칙(패들·벽돌 반사, 점수, 목숨, 서브, 승패). 수치는 game.json 의 with 파라미터.
import { core } from "../../engine/sim/ecs.ts";
import { fieldOf } from "../../engine/sim/components.ts";
import { num, ref, system } from "../../engine/sim/params.ts";
import { builtinSystems } from "../../engine/sim/systems.ts";
import * as inputMove from "../../modules/input-move/index.ts";
import type { SystemRegistry } from "../../engine/sim/types.ts";
import { C, E, F, V } from "./components.gen.ts";

/** 규칙: overlap 가 낸 paddle·brick 이벤트(a=공, b=패들/벽돌)와 despawnOutside 의 miss 이벤트(a=공) */
const rules = system(
  { ball: ref("prefab"), ballSpeed: num(), maxSideRatio: num(), serveSideRatio: num(), serveTicks: num(), serveOffsetY: num() },
  "paddle: 맞은 위치에 따라 비스듬히 위로(가장자리에서 가로 비율 maxSideRatio) / brick: 벽돌 삭제·score+brick.points·겹친 쪽으로 반사(한 틱 한 번) / miss: lives-1·serveTicks 뒤 패들 위에 ball 을 serveOffsetY 에서 가로 비율 serveSideRatio 로 다시 서브 (첫 서브도 serveTicks 뒤). 벽돌이 없으면 승리, 목숨이 없으면 패배",
  (ctx, p) => {
    const v = ctx.game.vars;
    const reflected = new Set<number>(); // 이번 틱에 벽돌에 반사된 공 (두 벽돌에 동시에 닿아도 한 번만)
    for (const ev of ctx.events(E.paddle, E.brick, E.miss)) {
      if (ev.type === E.paddle && ev.a !== undefined && ev.b !== undefined) {
        const ball = ctx.get(ev.a), pad = ctx.get(ev.b);
        if (!ball || !pad || ball.vel.y < 0) continue; // 이미 올라가는 공은 무시
        const off = Math.max(-1, Math.min(1, (ball.pos.x - pad.pos.x) / (pad.collider.w / 2)));
        const vx = off * p.maxSideRatio * p.ballSpeed;
        const l = ctx.locate(ev.a);
        if (l) [core(l.t).vx[l.row], core(l.t).vy[l.row]] = [vx, -Math.sqrt(p.ballSpeed * p.ballSpeed - vx * vx)];
      } else if (ev.type === E.brick && ev.a !== undefined && ev.b !== undefined) {
        const ball = ctx.get(ev.a), brick = ctx.get(ev.b);
        if (!ball || !brick) continue;
        ctx.destroy(ev.b);
        v[V.score] += Number(fieldOf(brick.components, F.brick.points));
        if (reflected.has(ev.a)) continue;
        reflected.add(ev.a);
        const dx = (ball.pos.x - brick.pos.x) / (brick.collider.w / 2 + ball.collider.w / 2);
        const dy = (ball.pos.y - brick.pos.y) / (brick.collider.h / 2 + ball.collider.w / 2);
        const l = ctx.locate(ev.a);
        if (!l) continue;
        // 겹친 쪽 축의 속도만 바깥으로 뒤집는다
        if (Math.abs(dx) > Math.abs(dy)) core(l.t).vx[l.row] = Math.sign(dx) * Math.abs(ball.vel.x);
        else core(l.t).vy[l.row] = (dy < 0 ? -1 : 1) * Math.abs(ball.vel.y);
      } else if (ev.type === E.miss) {
        v[V.lives] -= 1;
        v[V.serveIn] = 0;
      }
    }
    v[V.best] = Math.max(v[V.best], v[V.score]);
    if (v[V.lives] <= 0) return void (ctx.game.status = "lost");
    if (ctx.rows(C.brick).every(({ t, row }) => !ctx.alive(t.ids[row]))) return void (ctx.game.status = "won");
    if (ctx.rows(C.ball).length > 0) return;
    if (v[V.serveIn] < p.serveTicks) return void (v[V.serveIn] += 1);
    const pad = ctx.rows(C.player)[0];
    if (!pad) return;
    const c = core(pad.t);
    const vx = p.ballSpeed * p.serveSideRatio * (ctx.rng.next() < 0.5 ? -1 : 1);
    ctx.spawn(p.ball, { pos: { x: c.x[pad.row], y: c.y[pad.row] - p.serveOffsetY }, vel: { x: vx, y: -Math.sqrt(p.ballSpeed * p.ballSpeed - vx * vx) } });
  },
);

export const systems: SystemRegistry = { ...builtinSystems, ...inputMove.systems, rules };
