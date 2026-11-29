// 파티클·파문 연출. 시뮬레이션 이벤트(위치 포함)를 보고 브라우저에서만 그린다. State 에 들어가지 않으므로 결정론·해시와 무관.
// 그래도 스크린샷이 매번 같도록 자체 시드 난수를 쓴다.
import { MAX_RIPPLES } from "./render-post.ts";
import type { DrawCmd, Frame } from "../sim/draw.ts";
import { sceneDef } from "../sim/world.ts";
import { core, fieldCol, numCol } from "../sim/ecs.ts";
import type { GameDef, GameEvent, ParticleDef, State, TransitionDef } from "../sim/types.ts";

interface P {
  x: number; y: number; vx: number; vy: number;
  age: number; lifespan: number; size: number; color: string; g: number; blend?: ParticleDef["blend"];
}

const RIPPLE_LIFE = 0.7; // 파문이 퍼지는 시간 (초)
const RIPPLE_SPEED = 420; // 파문 반지름이 커지는 속도 (px/s)
const TRANSITION_SECONDS = 0.5; // 화면 전환 기본 길이
const MAX_PARTICLES = 4000; // 한 번에 떠 있는 파티클 수의 상한: 넘으면 오래된 것부터 지운다 (느린 기기에서 화면이 멈추지 않게)

/** 화면 전환의 덮개 명령 (화면 좌표). cover: 0 = 안 덮음 … 1 = 다 덮음. closing: 덮는 중(앞 절반)인지 여는 중(뒤 절반)인지 */
export function transitionCmds(t: TransitionDef, cover: number, closing: boolean, width: number, height: number): DrawCmd[] {
  const color = t.color ?? "#000";
  if (cover <= 0) return [];
  if (t.kind === "fade") return [{ k: "rect", x: 0, y: 0, w: width, h: height, color, alpha: Math.min(1, cover) }];
  if (t.kind === "wipe") {
    // 막이 왼쪽에서 들어와 덮고, 오른쪽으로 빠져나가며 연다
    const w = width * Math.min(1, cover);
    return [{ k: "rect", x: closing ? 0 : width - w, y: 0, w, h: height, color }];
  }
  // iris: 화면 가운데에 뚫린 구멍(반지름 hole)만 남기고 덮는 큰 고리
  const reach = Math.sqrt(width * width + height * height) / 2; // 가운데에서 모서리까지
  const hole = reach * (1 - Math.min(1, cover));
  return [{ k: "circle", x: width / 2, y: height / 2, r: reach * 2, color, ring: reach * 2 - hole }];
}

/** 효과 난수의 처음 값 (판을 다시 시작하면 여기서 다시 뽑는다) */
const FX_SEED = 0x9e3779b9;

export function createFx(def: GameDef) {
  let ps: P[] = [];
  // 화면 전환: 씬이 바뀌기 직전에 그린 화면(from)을 앞 절반 동안 덮고, 뒤 절반 동안 새 씬을 연다
  let transition: { def: TransitionDef; age: number; from: Frame | undefined } | undefined;
  let ripples: { x: number; y: number; age: number; strength: number }[] = [];
  let shake = 0; // 현재 흔들림 세기 px
  let offset = { x: 0, y: 0 }; // 지금 흔들림 오프셋 (update 마다 새로 뽑는다: 멈춘 화면은 다시 그려도 그대로)
  let seed = FX_SEED;
  const rnd = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  let owed: Record<number, number> = {}; // emitter 엔티티 id → 아직 못 낸 파티클 수 (1 이 차면 하나 낸다)
  /** 파티클 하나를 (x, y) 에서 쏜다 */
  const one = (d: ParticleDef, x: number, y: number) => {
    const a = ((d.angle ?? -90) * Math.PI) / 180 + (rnd() - 0.5) * (((d.spread ?? 360) * Math.PI) / 180);
    const sp = d.speed[0] + rnd() * ((d.speed[1] ?? d.speed[0]) - d.speed[0]);
    ps.push({
      x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
      age: 0, lifespan: d.lifespan * (0.6 + rnd() * 0.4), size: d.size ?? 4,
      color: d.colors[Math.floor(rnd() * d.colors.length)], g: d.gravity ?? 0, blend: d.blend,
    });
  };
  const burst = (name: string, x: number, y: number) => {
    const d = def.particles?.[name];
    if (!d) return;
    for (let i = 0; i < (d.count ?? 0); i++) one(d, x, y);
  };
  return {
    /** scene: 이번 틱이 끝난 뒤의 씬, shown: 지금 화면에 보이는 프레임 (씬이 바뀌었으면 지난 씬의 마지막 화면) */
    onEvents(events: GameEvent[], scene: string, shown: Frame | undefined) {
      for (const ev of events) {
        if (ev.type === "scene") {
          const t = sceneDef(def, scene).transition;
          const half = (t?.seconds ?? TRANSITION_SECONDS) / 2;
          // 전환 중에 또 바뀌면 지금 덮인 만큼에서 이어 간다 (덮개가 튀지 않게): 덮는 중이었으면 덮인 채로 새 씬을 열고, 여는 중이었으면 지금 화면을 거기서부터 다시 덮는다
          const p = transition ? transition.age / (transition.def.seconds ?? TRANSITION_SECONDS) : 1;
          const closing = !!transition && p < 0.5;
          transition = t && { def: t, age: closing ? half : (1 - p) * 2 * half, from: closing ? undefined : shown };
        }
        const name = def.fx?.[ev.type];
        if (name && ev.x !== undefined && ev.y !== undefined) burst(name, ev.x, ev.y);
        const rip = def.post?.ripple?.[ev.type];
        if (rip && ev.x !== undefined && ev.y !== undefined) ripples.push({ x: ev.x, y: ev.y, age: 0, strength: rip });
        shake = Math.max(shake, def.shake?.[ev.type] ?? 0);
      }
    },
    /** 월드 좌표에 떠 있는 것(파티클·파문)만 지운다 */
    clearWorld: () => void ((ps = []), (ripples = []), (owed = {})),
    /** 다 지우고 난수도 처음으로: 판을 다시 시작한 뒤의 효과가 그 전에 한 플레이와 상관없이 같게 (스크린샷 비교) */
    clear: () => void ((ps = []), (ripples = []), (shake = 0), (offset = { x: 0, y: 0 }), (transition = undefined), (owed = {}), (seed = FX_SEED)),
    /** 화면 전환을 입힌 프레임: 앞 절반은 지난 화면 + 덮개, 뒤 절반은 새 화면 + 덮개. 전환 중이 아니면 frame 그대로 */
    withTransition(frame: Frame): Frame {
      if (!transition) return frame;
      const p = transition.age / (transition.def.seconds ?? TRANSITION_SECONDS); // 0..1
      const closing = p < 0.5 && !!transition.from;
      const base = closing ? transition.from! : frame;
      const cover = closing ? p * 2 : (1 - p) * 2;
      return { ...frame, cmds: base.cmds.concat(transitionCmds(transition.def, cover, closing, frame.width, frame.height)) };
    },
    /** 지금 화면 흔들림 오프셋 */
    shakeOffset: () => offset,
    update(dt: number) {
      if (transition && (transition.age += dt) >= (transition.def.seconds ?? TRANSITION_SECONDS)) transition = undefined;
      shake *= Math.exp(-dt * 12);
      offset = shake < 0.5 ? { x: 0, y: 0 } : { x: (rnd() * 2 - 1) * shake, y: (rnd() * 2 - 1) * shake };
      for (const p of ps) {
        p.age += dt;
        p.vy += p.g * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
      }
      ps = ps.filter((p) => p.age < p.lifespan).slice(-MAX_PARTICLES);
      for (const r of ripples) r.age += dt;
      ripples = ripples.filter((r) => r.age < RIPPLE_LIFE);
    },
    /** emitter 엔티티가 dt 초 동안 낼 파티클을 낸다: 엔티티 자리에서 (x, y) 만큼 옮긴 w×h 상자 안 아무 데서나, 1초에 rate 개 */
    emit(ecs: State["ecs"], dt: number) {
      const next: Record<number, number> = {};
      for (const t of ecs.tables) {
        const rates = numCol(t, "emitter.rate"), names = fieldCol(t, "emitter.particles");
        if (!rates || !names) continue;
        const c = core(t), xs = numCol(t, "emitter.x"), ys = numCol(t, "emitter.y"), ws = numCol(t, "emitter.w"), hs = numCol(t, "emitter.h");
        for (let i = 0; i < t.ids.length; i++) {
          const d = def.particles?.[String(names[i])];
          if (!d || !(rates[i] > 0)) continue;
          let n = (owed[t.ids[i]] ?? 0) + rates[i] * dt;
          for (n = Math.min(n, MAX_PARTICLES); n >= 1; n--) {
            one(d, c.x[i] + (xs?.[i] ?? 0) + (rnd() - 0.5) * (ws?.[i] ?? 0), c.y[i] + (ys?.[i] ?? 0) + (rnd() - 0.5) * (hs?.[i] ?? 0));
          }
          next[t.ids[i]] = n % 1;
        }
      }
      owed = next;
    },
    /** 월드 좌표 그리기 명령 (draw.ts 의 world 층에 넣는다) */
    cmds(): DrawCmd[] {
      const out: DrawCmd[] = ripples
        .slice(-MAX_RIPPLES)
        .map((r) => ({ k: "ripple", x: r.x, y: r.y, r: r.age * RIPPLE_SPEED, strength: r.strength * (1 - r.age / RIPPLE_LIFE) }));
      return out.concat(ps.map((p) => ({
        k: "rect" as const,
        x: Math.round(p.x - p.size / 2),
        y: Math.round(p.y - p.size / 2),
        w: p.size,
        h: p.size,
        color: p.color,
        alpha: Math.max(0, 1 - p.age / p.lifespan),
        ...(p.blend && p.blend !== "normal" ? { blend: p.blend } : {}),
      })));
    },
    get count() {
      return ps.length;
    },
  };
}
