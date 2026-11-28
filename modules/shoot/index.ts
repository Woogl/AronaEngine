// 기능 모듈 shoot: 엔티티가 발사체를 버튼이나 일정 주기로 단일·부채꼴·고리·나선 모양으로 쏜다.
import { core, numCol } from "../../engine/sim/ecs.ts";
import { cosSin } from "../../engine/sim/math.ts";
import { emits, num, oneOf, opt, pair, ref, system } from "../../engine/sim/params.ts";
import type { ComponentDecl, Ctx, SystemRegistry } from "../../engine/sim/types.ts";

/** 이 모듈 전용 컴포넌트: 버튼 사격의 마지막 발사 틱 (조립이 이 시스템을 쓰는 게임에 넣는다) */
const SHOOTER: ComponentDecl = { fields: { last: -1000000 }, doc: "shoot 내부 상태: 버튼 사격으로 마지막에 쏜 틱 (자동으로 붙음)" };

/** 기본 방향 단위 벡터 */
const AIMS = { down: [0, 1], up: [0, -1], left: [-1, 0], right: [1, 0] } as const;

/** 컴포넌트를 가진 첫 엔티티(번호 순)의 위치 */
function firstPos(ctx: Ctx, component: string): { x: number; y: number } | undefined {
  const first = ctx.rows(component)[0];
  if (!first) return undefined;
  const c = core(first.t);
  return { x: c.x[first.row], y: c.y[first.row] };
}

const shoot = system(
  {
    tag: ref("component"),
    shot: ref("prefab"),
    speed: num(),
    every: num(),
    action: opt(ref("action")),
    aim: opt(oneOf(["down", "up", "left", "right", "facing"]), "down"),
    aimAt: opt(ref("component")),
    upAction: opt(ref("action")),
    count: opt(num(), 1),
    spread: opt(num(), 0),
    turn: opt(num(), 0),
    jitter: opt(num(), 0),
    gap: opt(num(), 0),
    muzzle: opt(num(), 0),
    reach: opt(num()),
    onlyIf: opt(ref("numberField")),
    skipIf: opt(ref("numberField")),
    whenVar: opt(ref("var")),
    range: opt(pair(num())),
    fireEvent: opt(emits()),
  },
  "tag 엔티티가 shot 을 speed 로 쏜다. 언제: action 이 있으면 누르는 동안 엔티티마다 every 틱 간격(shooter.last), 없으면 every 틱마다 자동. " +
    "방향: aimAt 엔티티 쪽, 아니면 aim(down·up·left·right·facing), upAction 을 누르면 위. 모양: count 발을 spread 도 부채꼴(360 이면 고리)로, turn 도씩 회전(나선, every 틱마다 한 단계), ±jitter 도 흔들림, gap 이면 나란히. " +
    "muzzle px 앞에서 나온다. 거르기: reach(aimAt 이 그 거리 안), onlyIf/skipIf(엔티티의 컴포넌트.필드 > 0 일 때만/아닐 때만), whenVar·range 를 함께 주면 vars[whenVar] 가 range 안일 때만. 쏘면 fireEvent",
  (ctx, p) => {
    if (p.whenVar !== undefined && p.range) {
      const v = ctx.state.vars[p.whenVar] ?? 0;
      if (v < p.range[0] || v >= p.range[1]) return;
    }
    const tick = ctx.state.tick;
    if (p.action ? !ctx.input.has(p.action) : tick % p.every !== 0) return;
    const volley = Math.floor(tick / p.every);
    const target = p.aimAt ? firstPos(ctx, p.aimAt) : undefined;
    if (p.aimAt && p.reach !== undefined && !target) return;
    const up = p.upAction !== undefined && ctx.input.has(p.upAction);
    const ring = p.spread >= 360;
    const step = ring ? 360 / p.count : p.count > 1 ? p.spread / (p.count - 1) : 0;
    for (const { t, row } of ctx.rows(p.tag)) {
      if (p.onlyIf !== undefined && !((numCol(t, p.onlyIf)?.[row] ?? 0) > 0)) continue;
      if (p.skipIf !== undefined && (numCol(t, p.skipIf)?.[row] ?? 0) > 0) continue;
      const last = numCol(t, "shooter.last");
      if (p.action && last && tick - last[row] < p.every) continue;
      const c = core(t);
      const x = c.x[row], y = c.y[row];
      // 기준 방향 (ux, uy): 조준이면 대상 쪽 단위 벡터 (sqrt 는 IEEE 로 어디서나 같다), 아니면 aim
      const dx = target ? target.x - x : 0, dy = target ? target.y - y : 0;
      const len = Math.sqrt(dx * dx + dy * dy) || 1;
      if (target && p.reach !== undefined && len > p.reach) continue;
      let ux: number, uy: number;
      if (up) [ux, uy] = AIMS.up;
      else if (target) {
        ux = dx / len;
        uy = dy / len;
      } else if (p.aim === "facing") [ux, uy] = [c.facing[row] || 1, 0];
      else [ux, uy] = AIMS[p.aim];
      const offset = volley * p.turn + (p.jitter ? ctx.rng.range(-p.jitter, p.jitter) : 0) + (ring ? 0 : -p.spread / 2);
      for (let i = 0; i < p.count; i++) {
        const [cs, sn] = cosSin(offset + i * step); // 기준 방향을 이만큼 돌린다
        const side = p.gap ? (i - (p.count - 1) / 2) * p.gap : 0; // 나란히: 기준 방향의 옆으로
        ctx.spawn(p.shot, {
          pos: { x: x + ux * p.muzzle - uy * side, y: y + uy * p.muzzle + ux * side },
          vel: { x: (ux * cs - uy * sn) * p.speed, y: (ux * sn + uy * cs) * p.speed },
        });
      }
      if (p.action) {
        if (last) last[row] = tick;
        else ctx.addComponent(t.ids[row], "shooter", { last: tick });
      }
      if (p.fireEvent) ctx.emit(p.fireEvent, t.ids[row]);
    }
  },
  { components: { shooter: SHOOTER } },
);

export const systems: SystemRegistry = { shoot };
