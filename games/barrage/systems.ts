// Barrage 전용 시스템: 탄막 패턴·자동 사격·보스 좌우 흔들기·게임 규칙(보스 피해·피격). 수치는 전부 game.json 파라미터.
import { core } from "../../engine/sim/ecs.ts";
import { num, opt, pair, ref, system } from "../../engine/sim/params.ts";
import { builtinSystems } from "../../engine/sim/systems.ts";
import type { Ctx, SystemRegistry } from "../../engine/sim/types.ts";
import { C, E, F, V } from "./components.gen.ts";

const DEG = Math.PI / 180;

/**
 * 결정론 cos·sin (도 단위). Math.sin·cos·atan2 는 JS 엔진(브라우저·Node 버전)마다 마지막 자리가 달라 리플레이 해시가 갈린다.
 * 사칙연산·floor·round 는 IEEE 754 로 어디서나 같으므로, 90° 단위로 접은 뒤 테일러 다항식(오차 약 5e-13)으로 계산한다.
 * 다른 게임이 쓰게 되면 엔진 결정론 수학(ROADMAP M2)으로 올린다.
 */
function cosSin(deg: number): [number, number] {
  const q = Math.round(deg / 90);
  const x = (deg - q * 90) * DEG; // |x| <= π/4
  const x2 = x * x;
  const s = x * (1 - (x2 / 6) * (1 - (x2 / 20) * (1 - (x2 / 42) * (1 - (x2 / 72) * (1 - (x2 / 110) * (1 - x2 / 156))))));
  const c = 1 - (x2 / 2) * (1 - (x2 / 12) * (1 - (x2 / 30) * (1 - (x2 / 56) * (1 - (x2 / 90) * (1 - x2 / 132)))));
  const k = ((q % 4) + 4) % 4;
  return k === 0 ? [c, s] : k === 1 ? [-s, c] : k === 2 ? [-c, -s] : [s, -c];
}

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
 * 한 번 쏠 때마다 turn 도씩 돈다 (나선). whenVar 값이 range [이상, 미만] 안일 때만 쏜다 (보스 단계).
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
    whenVar: ref("var"),
    range: pair(num()),
  },
  "emitter 에서 bullet 을 count 발씩 every 틱마다 (spread 도 부채꼴·360 이면 고리, turn 도씩 회전, ±jitter 도 흔들림, aimAt 쪽 조준). vars[whenVar] 가 range 안일 때만",
  (ctx, p) => {
    const v = ctx.state.vars[p.whenVar] ?? 0;
    if (v < p.range[0] || v >= p.range[1] || ctx.state.tick % p.every !== 0) return;
    const volley = Math.floor(ctx.state.tick / p.every);
    const target = p.aimAt ? firstPos(ctx, p.aimAt) : undefined;
    const ring = p.spread >= 360;
    const step = ring ? 360 / p.count : p.count > 1 ? p.spread / (p.count - 1) : 0;
    for (const { t, row } of ctx.rows(p.emitter)) {
      const c = core(t);
      const x = c.x[row], y = c.y[row];
      // 기준 방향 (ux, uy): 조준이면 대상 쪽 단위 벡터 (sqrt 는 IEEE 로 어디서나 같다), 아니면 아래 (90°)
      const dx = target ? target.x - x : 0, dy = target ? target.y - y : 1;
      const len = Math.sqrt(dx * dx + dy * dy) || 1;
      const ux = dx / len, uy = dy / len;
      const offset = volley * p.turn + (p.jitter ? ctx.rng.range(-p.jitter, p.jitter) : 0) + (ring ? 0 : -p.spread / 2);
      for (let i = 0; i < p.count; i++) {
        const [cs, sn] = cosSin(offset + i * step); // 기준 방향을 이만큼 돌린다
        ctx.spawn(p.bullet, { pos: { x, y }, vel: { x: (ux * cs - uy * sn) * p.speed, y: (ux * sn + uy * cs) * p.speed } });
      }
    }
  },
);

/** 플레이어 자동 사격: every 틱마다 tag 엔티티 위치에서 위로 */
const autoFire = system(
  { tag: ref("component"), shot: ref("prefab"), every: num(), speed: num(), gap: opt(num(), 0) },
  "tag 엔티티가 every 틱마다 shot 을 위로 speed 로 발사 (gap 이 있으면 좌우 두 발, 간격 gap)",
  (ctx, p) => {
    if (ctx.state.tick % p.every !== 0) return;
    for (const { t, row } of ctx.rows(p.tag)) {
      const c = core(t);
      const xs = p.gap ? [c.x[row] - p.gap / 2, c.x[row] + p.gap / 2] : [c.x[row]];
      for (const x of xs) ctx.spawn(p.shot, { pos: { x, y: c.y[row] - c.h[row] }, vel: { x: 0, y: -p.speed } });
    }
  },
);

/** 보스 좌우 흔들기: x = 월드 가운데 + amplitude·sin(2π·tick/period) */
const sway = system({ tag: ref("component"), amplitude: num(), period: num() }, "tag 엔티티를 월드 가운데 기준 좌우로 amplitude 만큼 period 틱 주기로 흔든다", (ctx, p) => {
  const cx = ctx.def.world.width / 2 + p.amplitude * cosSin((360 * (ctx.state.tick % p.period)) / p.period)[1];
  for (const t of ctx.tables(p.tag)) {
    const c = core(t);
    for (let r = 0; r < t.ids.length; r++) c.x[r] = cx;
  }
});

/**
 * 규칙: 플레이어 탄이 보스에 맞으면(strike, a=탄) 탄 삭제·damage·score 증가.
 * 플레이어가 탄에 맞으면(hit, a=플레이어) 목숨이 줄고 잠깐 무적, 화면의 적 탄을 모두 지워 숨 돌릴 틈을 준다. best 는 score 의 최댓값. 목숨이 없으면 패배, 보스 피해가 winDamage 에 닿으면 승리.
 */
const rules = system(
  { strikeDamage: num(), strikeScore: num(), hitLives: num(), blinkTicks: num(), winDamage: num() },
  "strike: 탄 삭제·damage+strikeDamage·score+strikeScore / hit: lives-hitLives·blink.ticks=blinkTicks·적 탄 전부 삭제 / 목숨이 없으면 패배, damage 가 winDamage 이상이면 승리",
  (ctx, p) => {
    const v = ctx.state.vars;
    let hit = false;
    for (const ev of ctx.state.events) {
      if (ev.type === E.strike && ev.a !== undefined && ctx.alive(ev.a) && v[V.damage] < p.winDamage) {
        ctx.destroy(ev.a);
        v[V.damage] += p.strikeDamage;
        v[V.score] += p.strikeScore;
      } else if (ev.type === E.hit && ev.a !== undefined && !hit) {
        hit = true; // 한 틱에 여러 발이 겹쳐도 한 번
        v[V.lives] -= p.hitLives;
        ctx.setField(ev.a, F.blink.ticks, p.blinkTicks);
      }
    }
    if (hit) for (const t of ctx.tables(C.bullet)) for (const id of t.ids) ctx.destroy(id);
    v[V.best] = Math.max(v[V.best], v[V.score]);
    if (v[V.lives] <= 0) ctx.state.status = "lost";
    else if (v[V.damage] >= p.winDamage) ctx.state.status = "won";
  },
);

export const systems: SystemRegistry = { ...builtinSystems, bulletPattern, autoFire, sway, rules };
