// 기능 모듈 bulletPattern: 발사체 엔티티가 탄을 고리·부채꼴·나선 패턴으로 주기적으로 쏜다.
import { core } from "../../engine/sim/ecs.ts";
import { cosSin } from "../../engine/sim/math.ts";
import { num, opt, pair, ref, system } from "../../engine/sim/params.ts";
import type { Ctx, SystemRegistry } from "../../engine/sim/types.ts";

/** 컴포넌트를 가진 첫 엔티티(번호 순)의 위치 */
function firstPos(ctx: Ctx, component: string): { x: number; y: number } | undefined {
  const first = ctx.rows(component)[0];
  if (!first) return undefined;
  const c = core(first.t);
  return { x: c.x[first.row], y: c.y[first.row] };
}

/**
 * 탄막 한 패턴. emitter 엔티티마다 every 틱에 한 번 count 발을 쏜다.
 * spread 가 360 이면 원형(고리), 작으면 부채꼴. 기준 각도는 aimAt 이 있으면 그 엔티티 쪽, 없으면 아래(90°)에서
 * 한 번 쏠 때마다 turn 도씩 돈다 (나선). whenVar 가 있으면 그 값이 range [이상, 미만] 안일 때만 쏜다 (보스 단계).
 * reach 가 있으면 aimAt 대상이 그 거리 안에 있는 emitter 만 쏜다 (화면 밖 적이 쏘지 않게).
 */
const bulletPattern = system(
  {
    emitter: ref("component"),
    bullet: ref("prefab"),
    count: num(),
    every: num(),
    speed: num(),
    spread: opt(num(), 360),
    turn: opt(num(), 0),
    jitter: opt(num(), 0),
    aimAt: opt(ref("component")),
    reach: opt(num()),
    whenVar: opt(ref("var")),
    range: opt(pair(num())),
  },
  "emitter 에서 bullet 을 count 발씩 every 틱마다 (spread 도 부채꼴·360 이면 고리, turn 도씩 회전, ±jitter 도 흔들림, aimAt 쪽 조준, reach 면 aimAt 이 그 거리 안인 emitter 만). whenVar·range 를 함께 주면 vars[whenVar] 가 range 안일 때만",
  (ctx, p) => {
    if (p.whenVar !== undefined && p.range) {
      const v = ctx.state.vars[p.whenVar] ?? 0;
      if (v < p.range[0] || v >= p.range[1]) return;
    }
    if (ctx.state.tick % p.every !== 0) return;
    const volley = Math.floor(ctx.state.tick / p.every);
    const target = p.aimAt ? firstPos(ctx, p.aimAt) : undefined;
    if (p.aimAt && p.reach !== undefined && !target) return;
    const ring = p.spread >= 360;
    const step = ring ? 360 / p.count : p.count > 1 ? p.spread / (p.count - 1) : 0;
    for (const { t, row } of ctx.rows(p.emitter)) {
      const c = core(t);
      const x = c.x[row], y = c.y[row];
      // 기준 방향 (ux, uy): 조준이면 대상 쪽 단위 벡터 (sqrt 는 IEEE 로 어디서나 같다), 아니면 아래 (90°)
      const dx = target ? target.x - x : 0, dy = target ? target.y - y : 1;
      const len = Math.sqrt(dx * dx + dy * dy) || 1;
      if (target && p.reach !== undefined && len > p.reach) continue;
      const ux = dx / len, uy = dy / len;
      const offset = volley * p.turn + (p.jitter ? ctx.rng.range(-p.jitter, p.jitter) : 0) + (ring ? 0 : -p.spread / 2);
      for (let i = 0; i < p.count; i++) {
        const [cs, sn] = cosSin(offset + i * step); // 기준 방향을 이만큼 돌린다
        ctx.spawn(p.bullet, { pos: { x, y }, vel: { x: (ux * cs - uy * sn) * p.speed, y: (ux * sn + uy * cs) * p.speed } });
      }
    }
  },
);

export const systems: SystemRegistry = { bulletPattern };
