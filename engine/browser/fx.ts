// 파티클·파문 연출. 시뮬레이션 이벤트(위치 포함)를 보고 브라우저에서만 그린다. State 에 들어가지 않으므로 결정론·해시와 무관.
// 그래도 스크린샷이 매번 같도록 자체 시드 난수를 쓴다.
import { MAX_RIPPLES } from "./render-post.ts";
import { achievementToastCmds, TOAST_SECONDS } from "../sim/achievements.ts";
import type { DrawCmd, Frame } from "../sim/draw.ts";
import { sceneDef, scenePost } from "../sim/world.ts";
import { core, fieldCol, numCol } from "../sim/ecs.ts";
import type { GameDef, GameEvent, ParticleDef, PostDef, State, TransitionDef, Vec } from "../sim/types.ts";

interface P {
  x: number; y: number; vx: number; vy: number;
  age: number; lifespan: number; size: number; color: string; g: number; blend?: ParticleDef["blend"];
}

const RIPPLE_LIFE = 0.7; // 파문이 퍼지는 시간 (초)
const RIPPLE_SPEED = 420; // 파문 반지름이 커지는 속도 (px/s)
const TRANSITION_SECONDS = 0.5; // 화면 전환 기본 길이
const FLASH_SECONDS = 0.25; // 화면 번쩍임 기본 길이
const FLASH_STRENGTH = 0.5; // 화면 번쩍임이 color 로 덮는 기본 정도
const MAX_PARTICLES = 4000; // 한 번에 떠 있는 파티클 수의 상한: 넘으면 오래된 것부터 지운다 (느린 기기에서 화면이 멈추지 않게)

/** 화면 전환의 덮개 명령 (화면 좌표). cover: 0 = 안 덮음 … 1 = 다 덮음. closing: 덮는 중(앞 절반)인지 여는 중(뒤 절반)인지.
 *  at: iris 가 닫히는 화면 자리 (없으면 가운데, 여는 중에는 늘 가운데). pixelate·dissolve 는 후처리(post 명령)로 그린다 */
export function transitionCmds(t: TransitionDef, cover: number, closing: boolean, width: number, height: number, at?: Vec): DrawCmd[] {
  const color = t.color ?? "#000";
  if (cover <= 0) return [];
  const k = Math.min(1, cover);
  if (t.kind === "fade") return [{ k: "rect", x: 0, y: 0, w: width, h: height, color, alpha: k }];
  if (t.kind === "wipe") {
    // 막이 왼쪽에서 들어와 덮고, 오른쪽으로 빠져나가며 연다
    const w = width * k;
    return [{ k: "rect", x: closing ? 0 : width - w, y: 0, w, h: height, color }];
  }
  if (t.kind === "pixelate") {
    // 픽셀이 점점 굵어지다 뒤 절반에 color 로 덮인다
    const block = 1 + k * (Math.min(width, height) / 10 - 1);
    const out: DrawCmd[] = [{ k: "post", pixelate: block }];
    if (k > 0.5) out.push({ k: "rect", x: 0, y: 0, w: width, h: height, color, alpha: (k - 0.5) * 2 });
    return out;
  }
  if (t.kind === "dissolve") return [{ k: "post", dissolve: { color, amount: k } }];
  // iris: 구멍(반지름 hole)만 남기고 덮는 큰 고리. 구멍 가운데에서 가장 먼 모서리까지 덮는다
  const c = closing && at ? { x: Math.min(width, Math.max(0, at.x)), y: Math.min(height, Math.max(0, at.y)) } : { x: width / 2, y: height / 2 }; // 화면 밖 자리는 가장자리로
  const reach = Math.max(Math.hypot(c.x, c.y), Math.hypot(width - c.x, c.y), Math.hypot(c.x, height - c.y), Math.hypot(width - c.x, height - c.y));
  const hole = reach * (1 - k);
  return [{ k: "circle", x: c.x, y: c.y, r: reach * 2, color, ring: reach * 2 - hole }];
}

/** 효과 난수의 처음 값 (판을 다시 시작하면 여기서 다시 뽑는다) */
const FX_SEED = 0x9e3779b9;

export function createFx(def: GameDef) {
  let ps: P[] = [];
  // 화면 전환: 씬이 바뀌기 직전에 그린 화면(from)을 앞 절반 동안 덮고, 뒤 절반 동안 새 씬을 연다
  // 이벤트로 튼 전환은 from 없이 지금 화면을 덮고, iris 는 at(화면 자리)로 닫힌다
  let transition: { def: TransitionDef; age: number; from: Frame | undefined; live?: boolean; at?: Vec } | undefined;
  let flashes: { def: NonNullable<PostDef["flash"]>[string]; age: number }[] = []; // 화면 번쩍임
  let ripples: { x: number; y: number; age: number; strength: number }[] = [];
  // 업적 달성 알림: 하나씩 차례로 (맨 앞 것만 age 가 흐른다). s: 달성한 때의 vars (제목·설명의 {변수}·언어)
  let toasts: { index: number; age: number; s: Pick<State, "vars" | "players"> }[] = [];
  const toastLife = TOAST_SECONDS.in + TOAST_SECONDS.stay + TOAST_SECONDS.out;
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
    /** at: 이번 틱이 끝난 뒤의 씬·깔린 씬·카메라 (카메라는 이벤트 자리를 화면 자리로)·vars (업적 알림의 글), shown: 지금 화면에 보이는 프레임 (씬이 바뀌었으면 지난 씬의 마지막 화면) */
    onEvents(events: GameEvent[], at: Pick<State, "scene" | "below" | "camera"> & Partial<Pick<State, "vars" | "players">>, shown: Frame | undefined) {
      const sd = sceneDef(def, at.scene), post = scenePost(def, at), camera = at.camera;
      const sceneChanged = events.some((ev) => ev.type === "scene"); // 같은 틱에 씬이 바뀌면 씬 전환이 지난 화면을 덮는다 (이벤트 전환은 틀지 않는다)
      for (const ev of events) {
        if (ev.type === "scene") {
          const t = sd.transition;
          const half = (t?.seconds ?? TRANSITION_SECONDS) / 2;
          // 전환 중에 또 바뀌면 지금 덮인 만큼에서 이어 간다 (덮개가 튀지 않게): 덮는 중이었으면 덮인 채로 새 씬을 열고, 여는 중이었으면 지금 화면을 거기서부터 다시 덮는다
          const p = transition ? transition.age / (transition.def.seconds ?? TRANSITION_SECONDS) : 1;
          const closing = !!transition && p < 0.5;
          transition = t && { def: t, age: closing ? half : (1 - p) * 2 * half, from: closing ? undefined : shown };
        }
        const on = sd.transitionOn?.[ev.type];
        if (on && !transition && !sceneChanged) {
          // 2D 카메라만 월드 자리를 화면 자리로 옮길 수 있다 (3D·아이소 씬은 가운데로)
          const flat = !sd.camera?.orbit && !sd.camera?.iso && ev.x !== undefined && ev.y !== undefined;
          transition = { def: on, age: 0, from: undefined, live: true, ...(flat ? { at: { x: (ev.x! - camera.x) * camera.zoom, y: (ev.y! - camera.y) * camera.zoom } } : {}) };
        }
        const name = def.fx?.[ev.type];
        if (name && ev.x !== undefined && ev.y !== undefined) burst(name, ev.x, ev.y);
        const rip = post?.ripple?.[ev.type];
        if (rip && ev.x !== undefined && ev.y !== undefined) ripples.push({ x: ev.x, y: ev.y, age: 0, strength: rip });
        const fl = post?.flash?.[ev.type];
        if (fl) flashes.push({ def: fl, age: 0 });
        shake = Math.max(shake, def.shake?.[ev.type] ?? 0);
        if (ev.type === "achieved") toasts.push({ index: ev.a, age: 0, s: { vars: at.vars ?? {}, players: at.players ?? [] } });
      }
    },
    /** 월드 좌표에 떠 있는 것(파티클·파문)만 지운다 */
    clearWorld: () => void ((ps = []), (ripples = []), (owed = {})),
    /** 다 지우고 난수도 처음으로: 판을 다시 시작한 뒤의 효과가 그 전에 한 플레이와 상관없이 같게 (스크린샷 비교) */
    clear: () => void ((ps = []), (ripples = []), (flashes = []), (shake = 0), (offset = { x: 0, y: 0 }), (transition = undefined), (owed = {}), (toasts = []), (seed = FX_SEED)),
    /** 화면 연출을 입힌 프레임: 화면 번쩍임(post 명령) + 화면 전환 (앞 절반은 지난 화면(이벤트로 틀면 지금 화면) + 덮개, 뒤 절반은 새 화면 + 덮개) + 업적 달성 알림 (맨 위). 모두 없으면 frame 그대로 */
    withScreenFx(frame: Frame): Frame {
      if (!transition && !flashes.length && !toasts.length) return frame;
      let base = frame, cover: DrawCmd[] = [];
      if (transition) {
        const p = transition.age / (transition.def.seconds ?? TRANSITION_SECONDS); // 0..1
        const closing = p < 0.5 && (!!transition.from || !!transition.live); // 지난 화면이 없는 씬 전환(첫 화면)은 덮인 채 연다
        if (closing && transition.from) base = transition.from;
        const at = transition.at && { x: transition.at.x + (frame.ox ?? 0), y: transition.at.y + (frame.oy ?? 0) }; // view 자리 → 넓힌 화면 자리
        cover = transitionCmds(transition.def, closing ? p * 2 : (1 - p) * 2, closing, frame.width, frame.height, at);
      }
      // 번쩍임: 가장 센 것의 색, 색 빼기도 가장 센 만큼 (둘 다 seconds 동안 줄어든다)
      let flash: { color: string; amount: number; desaturate: number } | undefined;
      for (const f of flashes) {
        const left = 1 - f.age / (f.def.seconds ?? FLASH_SECONDS);
        const amount = (f.def.strength ?? FLASH_STRENGTH) * left, desaturate = (f.def.desaturate ?? 0) * left;
        if (!flash || amount > flash.amount) flash = { color: f.def.color ?? "#fff", amount, desaturate: Math.max(desaturate, flash?.desaturate ?? 0) };
        else flash.desaturate = Math.max(flash.desaturate, desaturate);
      }
      const toast = toasts[0] ? achievementToastCmds(def, toasts[0].s, toasts[0].index, toasts[0].age, frame.width) : [];
      return { ...frame, cmds: base.cmds.concat(flash ? [{ k: "post", flash }] : [], cover, toast) };
    },
    /** 지금 화면 흔들림 오프셋 */
    shakeOffset: () => offset,
    update(dt: number) {
      if (transition && (transition.age += dt) >= (transition.def.seconds ?? TRANSITION_SECONDS)) transition = undefined;
      for (const f of flashes) f.age += dt;
      flashes = flashes.filter((f) => f.age < (f.def.seconds ?? FLASH_SECONDS));
      if (toasts[0] && (toasts[0].age += dt) >= toastLife) toasts.shift();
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
