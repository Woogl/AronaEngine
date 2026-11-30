// 파티클·파문 연출. 시뮬레이션 이벤트(위치 포함)를 보고 브라우저에서만 그린다. State 에 들어가지 않으므로 결정론·해시와 무관.
// 그래도 스크린샷이 매번 같도록 자체 시드 난수를 쓴다.
import { moveDebris, pieceTurn, type Blocks, type Piece } from "./debris.ts";
import { MAX_RIPPLES } from "./render-post.ts";
import type { DrawCmd, Frame } from "../sim/draw.ts";
import { viewSize, visibleSize, type View3d } from "../sim/camera.ts";
import { sceneDef, scenePost } from "../sim/world.ts";
import { tileAt } from "../sim/tilemap.ts";
import { floorHeight } from "../sim/terrain.ts";
import { core, fieldCol, numCol } from "../sim/ecs.ts";
import type { GameDef, GameEvent, ParticleDef, PostDef, SolidSpriteDef, State, TransitionDef, Vec } from "../sim/types.ts";
import { clamp } from "../sim/math.ts";

/** 파티클 하나. z 가 있으면 3D 씬의 것 (z 는 높이, 중력은 아래(−z)로, 그림은 빛을 받지 않는 작은 상자 입체). piece: solid 파티클의 부딪히는 몸 (자리·속도는 거기에) */
interface P {
  x: number; y: number; vx: number; vy: number; z?: number; vz: number;
  age: number; lifespan: number; size: number; color: string; g: number; blend?: ParticleDef["blend"]; stretch: number;
  piece?: Piece;
}

/** solid 파티클이 사라지기 전 흐려지는 몫 (수명의 끝 이만큼만: 떨어진 조각이 바닥에 한동안 그대로 남는다) */
const SOLID_FADE = 0.25;
/** 투명도: 보통 파티클은 수명 내내 흐려지고, solid 파티클은 끝 SOLID_FADE 동안만 */
const fadeOf = (p: P) => Math.max(0, Math.min(1, p.piece ? (1 - p.age / p.lifespan) / SOLID_FADE : 1 - p.age / p.lifespan));
/** solid 파티클의 기본 탄성 */
const SOLID_BOUNCE = 0.35;
/** solid 파티클이 처음 도는 빠르기의 끝 (도/초) */
const SOLID_SPIN = 720;
/** 지금 씬에서 solid 파티클을 막는 것: solid 타일, 강체(rigid·rigid3d 모듈의 몸) 상자, 3D 는 바닥·지형 */
function blocksOf(def: GameDef, at: Pick<State, "scene" | "ecs">): Blocks {
  const d = sceneDef(def, at.scene), ts = d.tilemap?.tileSize ?? 1;
  const boxes: number[] = []; // 상자마다 x0, y0, x1, y1, z0, z1 (2D 는 z 가 ±무한)
  for (const t of at.ecs.tables) {
    const flat = t.components.includes("body_state"), deep = t.components.includes("body3d_state");
    if (!flat && !deep) continue;
    const c = core(t), hz = numCol(t, "height.z"), tall = numCol(t, "height.tall"), solid = fieldCol(t, "body.solid");
    const turn = numCol(t, "body.angle"), look = numCol(t, "look.angle"), tw = numCol(t, "tilt.w"), tx = numCol(t, "tilt.x"), ty = numCol(t, "tilt.y"), tz = numCol(t, "tilt.z");
    for (let r = 0; r < t.ids.length; r++) {
      if (solid?.[r] === false) continue; // 아무것과도 부딪히지 않는 몸 (핀으로만 이어진 줄 고리)
      // 돌아간 몸은 돌아간 상자를 감싸는 상자로. 2D 는 body.angle, 3D 는 rigid-3d 처럼 tilt 의 z 축 둘레 돌림(없으면 look.angle). 3D 의 앞뒤·옆 기울기는 보지 않는다
      let a = ((deep ? (look?.[r] ?? 0) : (turn?.[r] ?? 0)) * Math.PI) / 180;
      if (deep && tw) {
        const qx = tx?.[r] ?? 0, qy = ty?.[r] ?? 0, qz = tz?.[r] ?? 0, qw = tw[r];
        a = Math.atan2(2 * (qw * qz + qx * qy), 1 - 2 * (qy * qy + qz * qz));
      }
      const cs = Math.abs(Math.cos(a)), sn = Math.abs(Math.sin(a));
      const hw = (c.w[r] / 2) * cs + (c.h[r] / 2) * sn, hh = (c.w[r] / 2) * sn + (c.h[r] / 2) * cs;
      const z0 = deep ? (hz?.[r] ?? 0) : -Infinity, z1 = deep ? z0 + (tall?.[r] ?? 0) : Infinity;
      boxes.push(c.x[r] - hw, c.y[r] - hh, c.x[r] + hw, c.y[r] + hh, z0, z1);
    }
  }
  return {
    hits(x0, y0, x1, y1, z0 = 0, z1 = 0) {
      for (let i = 0; i < boxes.length; i += 6) if (x0 < boxes[i + 2] && x1 > boxes[i] && y0 < boxes[i + 3] && y1 > boxes[i + 1] && z0 < boxes[i + 5] && z1 > boxes[i + 4]) return true;
      if (!d.tilemap || z1 !== 0) return false; // 3D 씬은 타일로 막지 않는다
      for (let ty = Math.floor(y0 / ts); ty <= Math.floor((y1 - 0.001) / ts); ty++)
        for (let tx = Math.floor(x0 / ts); tx <= Math.floor((x1 - 0.001) / ts); tx++) if (tileAt(d, tx, ty).solid) return true;
      return false;
    },
    floor: (x, y) => floorHeight(d, x, y) ?? 0,
  };
}

const RIPPLE_LIFE = 0.7; // 파문이 퍼지는 시간 (초)
const RIPPLE_SPEED = 420; // 파문 반지름이 커지는 속도 (px/s)
const TRANSITION_SECONDS = 0.5; // 화면 전환 기본 길이
const FLASH_SECONDS = 0.25; // 화면 번쩍임 기본 길이
const FLASH_STRENGTH = 0.5; // 화면 번쩍임이 color 로 덮는 기본 정도
/** 한 번에 떠 있는 파티클 수의 상한: 넘으면 오래된 것부터 지운다 (느린 기기에서 화면이 멈추지 않게). 처음 값이고, 기기에 맞춰 스스로 오르내린다 (budget) */
export const BASE_PARTICLES = 4000;
/** 상한이 오르내리는 범위 */
export const MIN_PARTICLES = 1000, MAX_PARTICLES = 16000;
/** 상한을 다시 정하는 간격 (ms) */
const BUDGET_MS = 1000;
/** 구간의 평균 GPU 시간이 이보다 길면 상한을 줄이고, 이보다 짧은데 상한에 걸렸으면 늘린다 (적응 해상도 adapt.ts 의 HIGH·LOW 와 같은 값: 60fps 한 프레임에 여유를 둔 것) */
const BUDGET_HIGH_MS = 14, BUDGET_LOW_MS = 9;
/** 화면 밖에서 난 이벤트의 파티클은 내지 않는다: 화면 가장자리에서 이만큼(view px)까지는 낸다 (날아 들어오는 것이 보이게) */
const OFFSCREEN_MARGIN = 160;

/** 다음 파티클 상한: 지난 구간의 평균 GPU 시간(ms, 모르면 0)과 그동안 상한에 걸렸는지로 정한다. 벅차면 3/4 로, 여유가 있는데 걸렸으면 1.5 배로, 아니면 그대로 */
export function nextParticleCap(cap: number, gpuMs: number, full: boolean): number {
  if (!(gpuMs > 0)) return cap;
  if (gpuMs > BUDGET_HIGH_MS) return Math.max(MIN_PARTICLES, Math.floor(cap * 0.75));
  if (gpuMs < BUDGET_LOW_MS && full) return Math.min(MAX_PARTICLES, Math.floor(cap * 1.5));
  return cap;
}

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
  const c = closing && at ? { x: clamp(at.x, 0, width), y: clamp(at.y, 0, height) } : { x: width / 2, y: height / 2 }; // 화면 밖 자리는 가장자리로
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
  let shake = 0; // 현재 흔들림 세기 px
  let offset = { x: 0, y: 0 }; // 지금 흔들림 오프셋 (update 마다 새로 뽑는다: 멈춘 화면은 다시 그려도 그대로)
  let seed = FX_SEED;
  const rnd = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  let cap = BASE_PARTICLES; // 지금 파티클 상한 (budget 이 기기에 맞춰 바꾼다)
  let full = false; // 이번 구간에 상한에 걸려 파티클을 버렸는가
  let budgetMs = 0, gpuSum = 0, gpuN = 0; // 이번 구간에 모은 시간, GPU 시간 합·수
  let owed: Record<number, number> = {}; // emitter 엔티티 id → 아직 못 낸 파티클 수 (1 이 차면 하나 낸다)
  let space = false; // 지금 씬이 3D(camera.orbit)인가: 새 파티클이 높이를 갖고 입체로 그려진다 (onEvents·emit 이 그 씬으로 정한다)
  /** 파티클 하나를 (x, y) 에서 쏜다. z 가 있으면 3D: 바닥 평면 방향은 2D 와 같은 angle 둘레, 위아래로도 같은 spread 만큼 (360 이면 모든 방향 고르게) */
  const one = (d: ParticleDef, x: number, y: number, z?: number) => {
    const spread = ((d.spread ?? 360) * Math.PI) / 180;
    const a = ((d.angle ?? -90) * Math.PI) / 180 + (rnd() - 0.5) * spread;
    const sp = d.speed[0] + rnd() * ((d.speed[1] ?? d.speed[0]) - d.speed[0]);
    const up = z === undefined ? 0 : spread >= 2 * Math.PI ? Math.asin(rnd() * 2 - 1) : (rnd() - 0.5) * Math.min(spread, Math.PI);
    const flat = Math.cos(up) * sp;
    const p: P = {
      x, y, vx: Math.cos(a) * flat, vy: Math.sin(a) * flat, ...(z === undefined ? {} : { z }), vz: Math.sin(up) * sp,
      age: 0, lifespan: d.lifespan * (0.6 + rnd() * 0.4), size: d.size ?? 4, stretch: d.stretch ?? 1,
      color: d.colors[Math.floor(rnd() * d.colors.length)], g: d.gravity ?? 0, blend: d.blend,
    };
    if (d.solid) {
      // 도는 축은 고르게 아무 쪽 (3D), 빠르기는 ±SOLID_SPIN 안
      const az = rnd() * 2 - 1, t = rnd() * 2 * Math.PI, ring = Math.sqrt(1 - az * az);
      p.piece = { x: p.x, y: p.y, ...(z === undefined ? {} : { z }), vx: p.vx, vy: p.vy, vz: p.vz, size: p.size, g: p.g, bounce: d.bounce ?? SOLID_BOUNCE, angle: rnd() * 360, spin: (rnd() * 2 - 1) * SOLID_SPIN, ax: ring * Math.cos(t), ay: ring * Math.sin(t), az, grounded: false };
    }
    ps.push(p);
  };
  const burst = (name: string, x: number, y: number, z?: number) => {
    const d = def.particles?.[name];
    if (!d) return;
    for (let i = 0; i < (d.count ?? 0); i++) one(d, x, y, z);
  };
  /** 3D 씬에서 엔티티 몸 가운데 높이 (height.z + tall/2, height 가 없으면 바닥 0). 이미 지운 엔티티(그 틱에 destroy 한 a)는 찾을 수 없어 바닥이다: 3D 게임은 남아 있는 엔티티(맞은 자리의 불꽃 등)로 이벤트를 낸다 */
  const middle = (ecs: State["ecs"], id: number) => {
    for (const t of ecs.tables) {
      const r = t.ids.indexOf(id);
      if (r >= 0) return (numCol(t, "height.z")?.[r] ?? 0) + (numCol(t, "height.tall")?.[r] ?? 0) / 2;
    }
    return 0;
  };
  const solids = new Map<string, SolidSpriteDef>(); // 3D 파티클 입체 (렌더러가 입체 정의마다 메시를 한 번 만든다)
  const solidOf = (p: P) => {
    const key = `${p.size}|${p.stretch}|${p.color}`;
    let d = solids.get(key);
    if (!d) solids.set(key, (d = { solids: [{ shape: "box", size: [p.size * p.stretch, p.size, p.size], color: "#fff" }] }));
    return d;
  };
  return {
    /** at: 이번 틱이 끝난 뒤의 씬·깔린 씬·카메라 (카메라는 이벤트 자리를 화면 자리로), shown: 지금 화면에 보이는 프레임 (씬이 바뀌었으면 지난 씬의 마지막 화면) */
    onEvents(events: GameEvent[], at: Pick<State, "scene" | "below" | "camera" | "ecs">, shown: Frame | undefined) {
      const sd = sceneDef(def, at.scene), post = scenePost(def, at), camera = at.camera;
      space = !!sd.camera?.orbit;
      // 2D 카메라 씬: 화면에서 멀리 벗어난 자리의 파티클은 내지 않는다 (큰 전장의 화면 밖 싸움이 상한을 채우지 않게). 3D·아이소는 월드 자리가 화면 자리와 달라 모두 낸다
      const flatView = !sd.camera?.orbit && !sd.camera?.iso;
      // 보이는 월드 크기에, view.expand 로 넓혀 그린 둘레(shown 이 view 보다 큰 만큼)와 여유를 더한다
      const vis = visibleSize(sd, camera.zoom), view = viewSize(sd);
      const mx = OFFSCREEN_MARGIN + Math.max(0, (shown?.width ?? view.width) - view.width) / 2 / camera.zoom, my = OFFSCREEN_MARGIN + Math.max(0, (shown?.height ?? view.height) - view.height) / 2 / camera.zoom;
      const onScreen = (x: number, y: number) => x >= camera.x - mx && x <= camera.x + vis.width + mx && y >= camera.y - my && y <= camera.y + vis.height + my;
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
        if (name && ev.x !== undefined && ev.y !== undefined && (!flatView || onScreen(ev.x, ev.y))) burst(name, ev.x, ev.y, space ? middle(at.ecs, ev.a) : undefined); // 3D 는 a 엔티티 몸 가운데 높이에서
        const rip = post?.ripple?.[ev.type];
        if (rip && ev.x !== undefined && ev.y !== undefined) ripples.push({ x: ev.x, y: ev.y, age: 0, strength: rip });
        const fl = post?.flash?.[ev.type];
        if (fl) flashes.push({ def: fl, age: 0 });
        shake = Math.max(shake, def.shake?.[ev.type] ?? 0);
      }
    },
    /** 월드 좌표에 떠 있는 것(파티클·파문)만 지운다 */
    clearWorld: () => void ((ps = []), (ripples = []), (owed = {})),
    /** 다 지우고 난수도 처음으로: 판을 다시 시작한 뒤의 효과가 그 전에 한 플레이와 상관없이 같게 (스크린샷 비교) */
    clear: () => void ((ps = []), (ripples = []), (flashes = []), (shake = 0), (offset = { x: 0, y: 0 }), (transition = undefined), (owed = {}), (seed = FX_SEED)),
    /** 화면 연출을 입힌 프레임: 화면 번쩍임(post 명령) + 화면 전환 (앞 절반은 지난 화면(이벤트로 틀면 지금 화면) + 덮개, 뒤 절반은 새 화면 + 덮개). 둘 다 없으면 frame 그대로 */
    withScreenFx(frame: Frame): Frame {
      if (!transition && !flashes.length) return frame;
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
      return { ...frame, cmds: base.cmds.concat(flash ? [{ k: "post", flash }] : [], cover) };
    },
    /** 지금 화면 흔들림 오프셋 */
    shakeOffset: () => offset,
    /** dt 초 흐르게 한다. at: 지금 씬 (solid 파티클이 그 씬의 타일·강체·바닥에 부딪힌다. 없으면 막는 것 없이) */
    update(dt: number, at?: Pick<State, "scene" | "ecs">) {
      if (transition && (transition.age += dt) >= (transition.def.seconds ?? TRANSITION_SECONDS)) transition = undefined;
      for (const f of flashes) f.age += dt;
      flashes = flashes.filter((f) => f.age < (f.def.seconds ?? FLASH_SECONDS));
      shake *= Math.exp(-dt * 12);
      offset = shake < 0.5 ? { x: 0, y: 0 } : { x: (rnd() * 2 - 1) * shake, y: (rnd() * 2 - 1) * shake };
      let blocks: Blocks | undefined;
      for (const p of ps) {
        p.age += dt;
        const pc = p.piece;
        if (pc) {
          moveDebris(pc, dt, (blocks ??= at ? blocksOf(def, at) : { hits: () => false }));
          (p.x = pc.x), (p.y = pc.y), (p.vx = pc.vx), (p.vy = pc.vy), (p.vz = pc.vz);
          if (pc.z !== undefined) p.z = pc.z;
          continue;
        }
        if (p.z === undefined) p.vy += p.g * dt;
        else p.vz -= p.g * dt; // 3D: 중력은 아래로
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        if (p.z !== undefined) p.z = Math.max(0, p.z + p.vz * dt);
      }
      ps = ps.filter((p) => p.age < p.lifespan);
      if (ps.length > cap) {
        ps = ps.slice(-cap);
        full = true;
      }
      for (const r of ripples) r.age += dt;
      ripples = ripples.filter((r) => r.age < RIPPLE_LIFE);
    },
    /** 파티클 상한을 기기에 맞춘다: 프레임마다 간격(ms)과 GPU 시간(ms, 모르면 0)을 넣으면 1초마다 nextParticleCap 으로 다시 정한다. 자동화 브라우저는 부르지 않아 늘 BASE_PARTICLES (스크린샷이 흔들리지 않게) */
    budget(ms: number, gpuMs: number) {
      budgetMs += ms;
      if (gpuMs > 0) (gpuSum += gpuMs), gpuN++;
      if (budgetMs < BUDGET_MS) return;
      cap = nextParticleCap(cap, gpuN ? gpuSum / gpuN : 0, full);
      [budgetMs, gpuSum, gpuN, full] = [0, 0, 0, false];
    },
    /** 지금 파티클 상한 */
    get cap() {
      return cap;
    },
    /** emitter 엔티티가 dt 초 동안 낼 파티클을 낸다: 엔티티 자리에서 (x, y) 만큼 옮긴 w×h 상자 안 아무 데서나, 1초에 rate 개 (3D 씬은 몸 가운데 높이에서) */
    emit(s: Pick<State, "ecs" | "scene">, dt: number) {
      const ecs = s.ecs;
      space = !!sceneDef(def, s.scene).camera?.orbit;
      const next: Record<number, number> = {};
      for (const t of ecs.tables) {
        const rates = numCol(t, "emitter.rate"), names = fieldCol(t, "emitter.particles");
        if (!rates || !names) continue;
        const c = core(t), xs = numCol(t, "emitter.x"), ys = numCol(t, "emitter.y"), ws = numCol(t, "emitter.w"), hs = numCol(t, "emitter.h");
        const hz = numCol(t, "height.z"), tall = numCol(t, "height.tall");
        for (let i = 0; i < t.ids.length; i++) {
          const d = def.particles?.[String(names[i])];
          if (!d || !(rates[i] > 0)) continue;
          let n = (owed[t.ids[i]] ?? 0) + rates[i] * dt;
          for (n = Math.min(n, cap); n >= 1; n--) {
            one(d, c.x[i] + (xs?.[i] ?? 0) + (rnd() - 0.5) * (ws?.[i] ?? 0), c.y[i] + (ys?.[i] ?? 0) + (rnd() - 0.5) * (hs?.[i] ?? 0), space ? (hz?.[i] ?? 0) + (tall?.[i] ?? 0) / 2 : undefined);
          }
          next[t.ids[i]] = n % 1;
        }
      }
      owed = next;
    },
    /** 월드 좌표 그리기 명령 (draw.ts 의 world 층에 넣는다). view: 3D 씬의 눈 (3D 파티클은 빛을 받지 않는 작은 상자 입체로, 크기·늘이기·색이 같은 것끼리 mesh 명령 하나에 담는다. 늘인 것은 날아가는 쪽으로 눕는다) */
    cmds(view?: View3d): DrawCmd[] {
      const out: DrawCmd[] = ripples
        .slice(-MAX_RIPPLES)
        .map((r) => ({ k: "ripple", x: r.x, y: r.y, r: r.age * RIPPLE_SPEED, strength: r.strength * (1 - r.age / RIPPLE_LIFE) }));
      const groups = new Map<SolidSpriteDef, { color: string; at: number[] }>();
      for (const p of ps) {
        if (p.z === undefined || !view) continue;
        const mesh = solidOf(p);
        let g = groups.get(mesh);
        if (!g) groups.set(mesh, (g = { color: p.color, at: [] }));
        if (p.piece) {
          // 부딪히는 조각: 상자 가운데(z) 둘레로 돈 자세. 그림의 원점은 바닥 가운데라 돌아간 뒤의 바닥 자리를 넘긴다
          const [qx, qy, qz, qw] = pieceTurn(p.piece), half = p.size / 2;
          g.at.push(p.x - 2 * (qx * qz + qw * qy) * half, p.y - 2 * (qy * qz - qw * qx) * half, p.z - half + 2 * (qx * qx + qy * qy) * half, 1, fadeOf(p), qx, qy, qz, qw);
          continue;
        }
        // 상자의 +x 를 날아가는 쪽으로 돌리는 쿼터니언 (거의 반대쪽이면 z 축 둘레 반 바퀴)
        const len = Math.hypot(p.vx, p.vy, p.vz), [dx, dy, dz] = len > 0 ? [p.vx / len, p.vy / len, p.vz / len] : [1, 0, 0];
        const [qy, qz, qw] = dx < -0.9999 ? [0, 1, 0] : [-dz, dy, 1 + dx], ql = Math.hypot(qy, qz, qw);
        g.at.push(p.x, p.y, p.z, 1, fadeOf(p), 0, qy / ql, qz / ql, qw / ql);
      }
      for (const [mesh, g] of groups) out.push({ k: "mesh", mesh, view: view!, color: g.color, at: Float32Array.from(g.at), unlit: true });
      return out.concat(ps.filter((p) => p.z === undefined).map((p) => ({
        k: "rect" as const,
        x: Math.round(p.x - p.size / 2),
        y: Math.round(p.y - p.size / 2),
        w: p.size,
        h: p.size,
        color: p.color,
        alpha: fadeOf(p),
        ...(p.blend && p.blend !== "normal" ? { blend: p.blend } : {}),
        ...(p.piece && p.piece.angle % 360 !== 0 ? { angle: p.piece.angle % 360 } : {}),
      })));
    },
    get count() {
      return ps.length;
    },
  };
}
