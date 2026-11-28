// Breakout 전용 시스템: 공 벽 반사와 게임 규칙(패들·벽돌 반사, 점수, 목숨, 서브, 승패). 수치는 game.json 의 with 파라미터.
import { core } from "../../engine/sim/ecs.ts";
import { fieldOf } from "../../engine/sim/components.ts";
import { num, ref, system } from "../../engine/sim/params.ts";
import { builtinSystems } from "../../engine/sim/systems.ts";
import * as controlVelocity from "../../modules/control-velocity/index.ts";
import type { Ctx, SystemRegistry } from "../../engine/sim/types.ts";
import { C, F, V } from "./components.gen.ts";

/** 공 속도를 쓴다 (살아 있을 때) */
function setVel(ctx: Ctx, id: number, vx: number, vy: number) {
  const at = ctx.locate(id);
  if (!at) return;
  const c = core(at.t);
  c.vx[at.row] = vx;
  c.vy[at.row] = vy;
}

const wallBounce = system(
  { tag: ref("component") },
  "tag 엔티티가 왼쪽·오른쪽·위쪽 벽에 닿으면 안쪽으로 튕김 ('wall' 이벤트). 아래쪽은 열려 있음",
  (ctx, p) => {
    const w = ctx.def.world.width;
    for (const t of ctx.tables(p.tag)) {
      const c = core(t);
      for (let r = 0; r < t.ids.length; r++) {
        const half = c.w[r] / 2; // 가로 반폭 (세로는 c.h)
        let hit = false;
        if (c.x[r] - half < 0) [c.x[r], c.vx[r], hit] = [half, Math.abs(c.vx[r]), true];
        else if (c.x[r] + half > w) [c.x[r], c.vx[r], hit] = [w - half, -Math.abs(c.vx[r]), true];
        if (c.y[r] - c.h[r] / 2 < 0) [c.y[r], c.vy[r], hit] = [c.h[r] / 2, Math.abs(c.vy[r]), true];
        if (hit) ctx.emit("wall", t.ids[r]);
      }
    }
  },
);

/** 규칙: collide 가 낸 paddle·brick 이벤트(a=공, b=패들/벽돌)와 despawnOutside 의 miss 이벤트(a=공) */
const rules = system(
  { ballSpeed: num(), maxAngle: num(), serveAngle: num(), serveTicks: num(), serveOffsetY: num() },
  "paddle: 맞은 위치에 따라 비스듬히 위로(가장자리에서 가로 비율 maxAngle) / brick: 벽돌 삭제·score+brick.points·겹친 쪽으로 반사(한 틱 한 번) / miss: lives-1·serveTicks 뒤 패들 위 serveOffsetY 에서 가로 비율 serveAngle 로 다시 서브 (첫 서브도 serveTicks 뒤). 벽돌이 없으면 승리, 목숨이 없으면 패배",
  (ctx, p) => {
    const v = ctx.state.vars;
    const reflected = new Set<number>(); // 이번 틱에 벽돌에 반사된 공 (두 벽돌에 동시에 닿아도 한 번만)
    for (const ev of ctx.state.events) {
      if (ev.type === "paddle" && ev.a !== undefined && ev.b !== undefined) {
        const ball = ctx.get(ev.a), pad = ctx.get(ev.b);
        if (!ball || !pad || ball.vel.y < 0) continue; // 이미 올라가는 공은 무시
        const off = Math.max(-1, Math.min(1, (ball.pos.x - pad.pos.x) / (pad.size.x / 2)));
        const vx = off * p.maxAngle * p.ballSpeed;
        setVel(ctx, ev.a, vx, -Math.sqrt(p.ballSpeed * p.ballSpeed - vx * vx));
      } else if (ev.type === "brick" && ev.a !== undefined && ev.b !== undefined) {
        const ball = ctx.get(ev.a), brick = ctx.get(ev.b);
        if (!ball || !brick) continue;
        ctx.destroy(ev.b);
        v[V.score] += Number(fieldOf(brick.components, F.brick.points));
        if (reflected.has(ev.a)) continue;
        reflected.add(ev.a);
        const dx = (ball.pos.x - brick.pos.x) / (brick.size.x / 2 + ball.size.x / 2);
        const dy = (ball.pos.y - brick.pos.y) / (brick.size.y / 2 + ball.size.x / 2);
        if (Math.abs(dx) > Math.abs(dy)) setVel(ctx, ev.a, Math.sign(dx) * Math.abs(ball.vel.x), ball.vel.y);
        else setVel(ctx, ev.a, ball.vel.x, (dy < 0 ? -1 : 1) * Math.abs(ball.vel.y));
      } else if (ev.type === "miss") {
        v[V.lives] -= 1;
        v[V.serveIn] = 0;
      }
    }
    v[V.best] = Math.max(v[V.best], v[V.score]);
    if (v[V.lives] <= 0) return void (ctx.state.status = "lost");
    if (ctx.rows(C.brick).every(({ t, row }) => !ctx.alive(t.ids[row]))) return void (ctx.state.status = "won");
    if (ctx.rows(C.ball).length > 0) return;
    if (v[V.serveIn] < p.serveTicks) return void (v[V.serveIn] += 1);
    const pad = ctx.rows(C.player)[0];
    if (!pad) return;
    const c = core(pad.t);
    const vx = p.ballSpeed * p.serveAngle * (ctx.rng.next() < 0.5 ? -1 : 1);
    ctx.spawn("ball", { pos: { x: c.x[pad.row], y: c.y[pad.row] - p.serveOffsetY }, vel: { x: vx, y: -Math.sqrt(p.ballSpeed * p.ballSpeed - vx * vx) } });
  },
);

export const systems: SystemRegistry = { ...builtinSystems, ...controlVelocity.systems, wallBounce, rules };
