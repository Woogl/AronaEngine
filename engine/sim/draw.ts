// 그리기 목록: State 를 읽어 "무엇을 어디에 그릴지"만 정한다 (백엔드 무관). WebGPU 렌더러가 그린다 (3D 는 mesh 명령).
// DOM 을 모른다 (시뮬레이션과 같은 sim 층).
import { cursorSprite } from "./cursor.ts";
import { listHidden } from "./list.ts";
import { MAX_POINT_LIGHTS, orbitView, projectPoint, screenFrame, screenToWorld, seenBy, viewSize, type PointLight, type View3d } from "./camera.ts";
import { clamp, cosSin, isoProject } from "./math.ts";
import { is3d } from "./solid.ts";
import { core, fieldCol, numCol, type Table } from "./ecs.ts";
import { renderText, shownVar } from "./locale.ts";
import { pictureCmds, spriteSize, type Look } from "./picture.ts";
import { resolvePrefab } from "./prefabs.ts";
import { rigCmds, rigPose, type Pose } from "./rig.ts";
import { layerMix, sceneDef, scenePost, streamFar } from "./world.ts";
import { terrainHeight } from "./terrain.ts";
import type { FrameAnimDef, BackdropDef, Blend, GameDef, InputDevice, PostDef, TransitionDef, HudItem, ImageSpriteDef, IsoDef, ModelSpriteDef, PixelSpriteDef, SolidSpriteDef, SpriteDef, State, TerrainDef, TilemapDef, Vec } from "./types.ts";

/** 섞는 방식 이름들 (Blend, 검증기·렌더러가 쓴다) */
export const BLEND_MODES: readonly Blend[] = ["normal", "add", "multiply", "screen"];

/** 화면 전환 종류 이름들 (TransitionDef, 검증기·스키마가 쓴다) */
export const TRANSITION_KINDS: readonly TransitionDef["kind"][] = ["fade", "wipe", "iris", "pixelate", "dissolve"];

/** 그리기 명령. 좌표는 화면 px (world 층은 카메라가 이미 빠진 값). alpha: 투명도 0..1 (없으면 1), angle: 상자 가운데를 기준으로 돌리는 각도 (도, 시계 방향, 없으면 0), blend: 섞는 방식 (없으면 normal) */
/** tint·mix (rect·circle·line·tri·sprite): mix(0~1) 만큼 색을 tint 로 바꿔 그린다 (모양·투명도는 그대로) */
export type DrawCmd =
  | { k: "rect"; x: number; y: number; w: number; h: number; color: string; alpha?: number; angle?: number; blend?: Blend; tint?: string; mix?: number }
  | { k: "circle"; x: number; y: number; r: number; color: string; ring?: number; alpha?: number; blend?: Blend; tint?: string; mix?: number } // ring: 고리 굵기 (없으면 채움)
  | { k: "line"; x: number; y: number; x2: number; y2: number; width: number; color: string; alpha?: number; blend?: Blend; tint?: string; mix?: number }
  /** 채운 삼각형 (다각형 조각). color2 가 있으면 꼭짓점마다 color→color2 사이 t(0..1) 의 색. edges: 다각형의 바깥 변인 변 (비트 1 = 첫→둘째, 2 = 둘째→셋째, 4 = 셋째→첫), 바깥 변만 가장자리를 부드럽게 (안쪽 변은 이웃 조각과 틈·겹침 없이) */
  | { k: "tri"; x: number; y: number; x2: number; y2: number; x3: number; y3: number; color: string; color2?: string; t?: [number, number, number]; edges: number; alpha?: number; blend?: Blend; tint?: string; mix?: number }
  /** part: 그림의 일부만 [x, y, w, h] (그림 안 px, 9분할 조각). 없으면 그림 전체 */
  | { k: "sprite"; sprite: PixelSpriteDef | ImageSpriteDef; x: number; y: number; w: number; h: number; part?: number[]; flip?: boolean; alpha?: number; angle?: number; blend?: Blend; tint?: string; mix?: number }
  /** 후처리 파문 (그리지 않고 post 가 화면을 일그러뜨린다). r: 지금 반지름 px, strength: 세기 px */
  | { k: "ripple"; x: number; y: number; r: number; strength: number }
  /** 후처리 값 (그리지 않는다). 렌더러는 프레임의 post 명령을 적힌 순서대로 합친다 (뒤 명령의 값이 이기고, pixelate 는 큰 쪽) */
  | ({ k: "post" } & PostLook)
  /** 3D 그림 묶음: 같은 입체·지형·모델(mesh)을 at 에 담긴 자리마다 놓아 view 의 눈으로 본다. at 은 하나에 MESH_STRIDE 칸씩:
   *  발 자리 x·y·z (월드 좌표), scale 배, alpha 투명도, 발 자리 둘레로 돌리는 쿼터니언 x·y·z·w (tilt, 없으면 look.angle 을 z 축 둘레 돌리기로 바꾼 값). color 는 곱하는 색 (#fff = 그대로), pose 는 모델의 자세 (클립과 시간), tint·mix 는 곱한 색을 mix(0~1) 만큼 tint 로 바꾸기 (look.tint·mix·flash, 빛은 그 뒤에 받는다).
   *  입체 수만 개가 명령 몇 개에 담긴다 (객체를 하나씩 만들지 않고, 버퍼째 다른 스레드로 넘길 수 있다).
   *  입체끼리는 깊이로 가리고, 2D 명령과는 적힌 순서대로 겹친다 (앞에 적힌 2D 명령 위, 뒤에 적힌 2D 명령 아래). unlit 이면 빛을 받지 않고 제 색 그대로 (네온·불빛, 안개는 받는다) */
  | { k: "mesh"; mesh: SolidSpriteDef | TerrainDef | ModelSpriteDef; view: View3d; color: string; at: Float32Array; pose?: ModelPose; unlit?: true; tint?: string; mix?: number }
  /** 2D 어둠: 여기까지 그린 화면 전체에 빛 지도를 곱한다. 빛 지도는 color(어둠 색)에서 시작해 빛마다 (x, y) 에서 반지름 r 까지 흐려지는 color 를 더한 것 (1 을 넘지 않는다) */
  | { k: "shade"; x: number; y: number; w: number; h: number; color: string; lights: Light[] }
  | { k: "vgradient"; x: number; y: number; w: number; h: number; colors: string[] }
  | { k: "text"; text: string; x: number; y: number; size: number; color: string; align: "left" | "center"; shadow: boolean; alpha?: number };

/** 한 프레임의 후처리: 씬의 post 값 + 지금 번쩍임(flash: color 로 덮는 정도 amount, 색 빼기 desaturate) + 화면 전환의 흩어짐(dissolve: 덮인 칸 비율 amount) */
export interface PostLook extends Omit<PostDef, "ripple" | "flash"> {
  flash?: { color: string; amount: number; desaturate: number };
  dissolve?: { color: string; amount: number };
}

/** 빛 하나 (shade 명령): 화면 좌표 (x, y) 에서 가장 밝고 반지름 r 에서 0. alpha: 세기 (없으면 1) */
export interface Light {
  x: number;
  y: number;
  r: number;
  color: string;
  alpha?: number;
}

/** mesh 명령의 at 에서 입체 하나가 차지하는 칸 수: x, y, z, scale, alpha, 쿼터니언 x, y, z, w */
export const MESH_STRIDE = 9;

/** 게임이 그리는 것 (games/<분류>/<id>/view.ts): back 은 엔티티 밑(타일 위)·front 는 엔티티 위(어둠·HUD 밑)의 월드 좌표, screen 은 HUD 위의 view 좌표 */
export interface ViewCmds {
  back?: DrawCmd[];
  front?: DrawCmd[];
  screen?: DrawCmd[];
}
/** 게임 그리기 (브라우저 전용, 시뮬레이션·해시와 무관): 씬 층마다 그 층의 State 를 읽기만 하고 그리기 명령을 돌려준다 (올린 씬 밑의 층은 그 씬의 scene·ecs·camera).
 *  seconds: 페이지를 연 뒤 흐른 실제 시간 (틱 사이에도 흐른다, 멈춰도 흐른다). 엔진 기능으로 그리기 어려운 것만 여기서 그린다.
 *  State 는 시뮬레이션의 것 그대로라 고치면 안 된다 (고치면 브라우저 리플레이 해시가 Node 와 갈린다). 3D·아이소 씬의 월드 명령은 파티클처럼 기준점(x, y)만 바닥에 투영한다 */
export type GameView = (s: State, t: { seconds: number }) => ViewCmds;

/** 한 프레임. 명령은 순서대로 그린다 (뒤가 위) */
export interface Frame {
  width: number;
  height: number;
  /** view 가 화면 안에 놓인 자리 (view.expand 로 넓힌 화면, 아니면 없다). view 좌표 + (ox, oy) = 화면 좌표 */
  ox?: number;
  oy?: number;
  cmds: DrawCmd[];
}

/** 엔티티(코어 열 sprite·animStart)가 지금 그려야 할 스프라이트. sprite 가 애니메이션 이름이면 tick(그 씬의 sceneTick)으로 프레임을 고른다 (State 만 읽음) */
export function currentSprite(def: GameDef, sprite: string | null, animStart: number | null, tick: number): SpriteDef | undefined {
  if (!sprite) return undefined;
  const an = def.animations?.[sprite];
  if (!an) return def.sprites?.[sprite];
  if ("rig" in an) return def.sprites?.[an.rig]; // 뼈대 애니메이션: 그림은 뼈대, 자세는 currentPose
  if ("clip" in an) return def.sprites?.[an.model]; // 모델 애니메이션: 그림은 모델, 자세는 currentClip
  return def.sprites?.[an.frames[animFrame(an, ((tick - (animStart ?? 0)) * 1000) / def.tickRate)]];
}

/** sprite 가 뼈대 애니메이션이면 지금 자세 (아니면 undefined: 뼈대 그림은 쉬는 자세) */
export function currentPose(def: GameDef, sprite: string | null, animStart: number | null, tick: number): Pose | undefined {
  const an = sprite ? def.animations?.[sprite] : undefined;
  return an && "rig" in an ? rigPose(an, (tick - (animStart ?? 0)) / def.tickRate) : undefined;
}

/** 모델의 자세: 클립 이름과 그 안의 시간(초). 렌더러가 이 시간의 뼈·모프 자세를 계산한다 */
export interface ModelPose {
  clip: string;
  seconds: number;
  loop: boolean;
  /** 넘어가는 중이면 앞 클립의 자세와 이 클립의 비중 (0 = 앞 클립 그대로, 1 = 이 클립만). 빌트인 crossfade 가 정한다 */
  from?: { clip: string; seconds: number; loop: boolean; mix: number };
  /** 겹친 클립 (빌트인 layer): 뼈 bone 과 그 아래만 이 클립으로 mix 만큼 덮는다 */
  layer?: { clip: string; seconds: number; loop: boolean; bone: string; mix: number };
  /** 땅 비탈 (모델 그림에 feet 가 있고 지형 위에 섰을 때): 모델의 앞(+x)·옆(+y)으로 한 단위 갈 때 땅이 오르는 높이. 렌더러가 발을 맞춘다 */
  ground?: { forward: number; side: number };
}

/** sprite 가 모델 애니메이션이면 지금 틀 클립과 시간 (아니면 undefined: 모델은 쉬는 자세) */
export function currentClip(def: GameDef, sprite: string | null, animStart: number | null, tick: number, fade?: { seconds: number; from: string; fromStart: number }): ModelPose | undefined {
  const an = sprite ? def.animations?.[sprite] : undefined;
  if (!an || !("clip" in an)) return undefined;
  const since = (tick - (animStart ?? 0)) / def.tickRate;
  const pose: ModelPose = { clip: an.clip, seconds: since * (an.speed ?? 1), loop: an.loop !== false };
  // crossfade: 바꾼 뒤 fade.seconds 동안 앞 클립(fade.from)에서 이 클립으로 비중을 옮긴다 (같은 모델의 클립끼리만)
  const prev = fade && fade.from && fade.seconds > 0 && since < fade.seconds && Object.hasOwn(def.animations ?? {}, fade.from) ? def.animations?.[fade.from] : undefined;
  if (prev && "clip" in prev && prev.model === an.model) {
    const k = Math.max(0, since) / fade!.seconds, mix = k * k * (3 - 2 * k);
    pose.from = { clip: prev.clip, seconds: ((tick - fade!.fromStart) / def.tickRate) * (prev.speed ?? 1), loop: prev.loop !== false, mix };
  }
  return pose;
}

/** 빌트인 layer: 보이는 겹친 애니메이션 shown 을 같은 모델(glb)이면 pose.layer 로 (비중은 layerMix) */
function layerPose(def: GameDef, pose: ModelPose, sp: ModelSpriteDef, shown: string, bone: string, fade: number, start: number, stop: number, startMix: number, tick: number) {
  const an = Object.hasOwn(def.animations ?? {}, shown) ? def.animations?.[shown] : undefined;
  const of = an && "clip" in an && Object.hasOwn(def.sprites ?? {}, an.model) ? def.sprites?.[an.model] : undefined;
  if (!an || !("clip" in an) || !bone || !of || !("model" in of) || of.model !== sp.model) return;
  const mix = layerMix(fade, start, stop, startMix, tick, def.tickRate);
  if (mix > 0) pose.layer = { clip: an.clip, seconds: ((tick - start) / def.tickRate) * (an.speed ?? 1), loop: an.loop !== false, bone, mix };
}

/** 발 맞추기에 쓰는 비탈을 재는 거리 (월드 px, 앞뒤·양옆으로 이만큼) */
const FEET_SPAN = 16;
/** 발 맞추기가 따르는 가장 가파른 비탈 (이보다 가파르면 이 비탈로 본다) */
const FEET_SLOPE = 0.6;

/** 지형 위에 선 (발 높이가 지형 높이와 같은) 모델의 비탈: 모델의 앞·옆 방향으로 FEET_SPAN 만큼 앞뒤 높이 차이를 재서 pose.ground 로 (평평하면 두지 않는다) */
function groundPose(t: TerrainDef, pose: ModelPose, x: number, y: number, z: number, angle: number) {
  const here = terrainHeight(t, x, y);
  if (here === undefined || Math.abs(z - here) > 1) return;
  const [cos, sin] = cosSin(angle);
  const at = (dx: number, dy: number) => terrainHeight(t, x + dx * FEET_SPAN, y + dy * FEET_SPAN) ?? here;
  // 비탈은 ±FEET_SLOPE 로 묶고 (절벽 가장자리에서 발이 땅에 박히지 않게) 1/64 단위로 맞춘다 (같은 비탈의 같은 자세를 렌더러가 한 번만 계산하게)
  const step = (v: number) => Math.round(clamp(v, -FEET_SLOPE, FEET_SLOPE) * 64) / 64;
  const forward = step((at(cos, sin) - at(-cos, -sin)) / (2 * FEET_SPAN)), side = step((at(-sin, cos) - at(sin, -cos)) / (2 * FEET_SPAN));
  if (forward || side) pose.ground = { forward, side };
}

/** 애니메이션을 시작한 지 ms 가 지났을 때의 프레임 번호. loop 가 false 면 마지막 프레임에서 멈춘다 */
export function animFrame(an: FrameAnimDef, ms: number): number {
  const n = an.frames.length, d = an.frameMs;
  if (typeof d === "number") {
    const f = Math.floor(ms / d);
    return an.loop === false ? clamp(f, 0, n - 1) : ((f % n) + n) % n;
  }
  let total = 0;
  for (let i = 0; i < n; i++) total += d[i];
  if (an.loop === false && ms >= total) return n - 1;
  let t = an.loop === false ? Math.max(0, ms) : ((ms % total) + total) % total;
  for (let i = 0; i < n - 1; i++) {
    if (t < d[i]) return i;
    t -= d[i];
  }
  return n - 1;
}

/** 0..1 결정론적 해시 (별 위치 등) */
const hash01 = (n: number) => {
  let h = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

/** 그리는 화면: 크기 width×height 안에서 view 가 (ox, oy) 에 놓인다 (view.expand 가 아니면 view 와 같고 0, 0) */
type Screen = { width: number; height: number; ox: number; oy: number; view: { width: number; height: number } };

/** cam: 배율 1 이었다면의 view 카메라 좌상단 (같은 곳을 가운데에 둔). 레이어는 view 가운데를 기준으로 1 + (zoom − 1) × parallax 배 (먼 레이어일수록 덜 커진다). 넓힌 화면이면 view 자리(ox, oy)만큼 옮겨 화면 끝까지 잇는다 */
function backdrop(out: DrawCmd[], def: GameDef, bd: BackdropDef, cam: Vec, zoom: number, t: number, sc: Screen) {
  const { width: w, height: h, ox, oy } = sc, hw = sc.view.width / 2, hh = sc.view.height / 2;
  const sky = bd.sky ?? [def.world.background];
  out.push(sky.length > 1 ? { k: "vgradient", x: 0, y: 0, w, h, colors: sky } : { k: "rect", x: 0, y: 0, w, h, color: sky[0] });
  if (bd.stars) {
    const { count, colors, speed = 0, size = 2 } = bd.stars;
    for (let i = 0; i < count; i++) {
      const depth = 0.3 + hash01(i * 3 + 2) * 0.7; // 가까운 별일수록 빠르고 크게
      const x = hash01(i * 3) * w;
      const y = (((hash01(i * 3 + 1) * h + t * speed * depth) % h) + h) % h;
      const s = Math.max(1, Math.round(size * depth));
      out.push({ k: "rect", x: Math.round(x), y: Math.round(y), w: s, h: s, color: colors[i % colors.length] });
    }
  }
  for (const l of bd.layers ?? []) {
    const sp = def.sprites?.[l.sprite];
    if (!sp) continue;
    const par = l.parallax ?? 0.5, ze = Math.max(0.1, 1 + (zoom - 1) * par); // 하한: parallax 가 1 보다 큰 앞 레이어도 줌 아웃에서 크기가 0·음수가 되지 않게
    const scale = (l.scale ?? 1) * ze;
    const sz = spriteSize(sp);
    const sw = sz.x * scale, sh = sz.y * scale;
    const period = sw + (l.gap ?? 0) * ze;
    const off = (cam.x * par - t * (l.drift ?? 0) - (l.x ?? 0) + hw) * ze - hw - ox;
    const start = -(((off % period) + period) % period);
    const y = Math.round((l.y - cam.y * par - hh) * ze + hh + oy);
    // 양 끝을 따로 반올림한다: 줌으로 크기가 소수가 되어도 이어 붙인 그림 사이·그림과 아래 채움 사이에 틈(뒤 레이어가 비치는 줄)이 없다
    const bottom = Math.round(y + sh);
    for (let x = start; x < w; x += period) pictureCmds(out, sp, Math.round(x), y, Math.round(x + sw) - Math.round(x), bottom - y);
    if (l.fillBelow) out.push({ k: "rect", x: 0, y: bottom, w, h: h - bottom, color: l.fillBelow });
  }
}

/** HUD 글자 너비 측정기 (브라우저가 준다. 없으면 대략값) */
export type MeasureText = (text: string, size: number) => number;
const roughMeasure: MeasureText = (text, size) => text.length * size * 0.6;

function hud(out: DrawCmd[], def: GameDef, s: State, h: HudItem, measure: MeasureText, device: InputDevice) {
  const num = (name: string) => Number(shownVar(s, name) ?? 0); // 검증기가 숫자 변수만 받는다
  const size = h.size ?? 16;
  const icon = h.icon && def.sprites?.[h.icon];
  const iconW = icon ? size * 1.25 : 0;
  if (h.repeat && icon) {
    const n = Math.max(0, Math.floor(num(h.repeat)));
    const total = n * (iconW + 2);
    let x = h.align === "right" ? h.x - total : h.align === "center" ? h.x - total / 2 : h.x;
    for (let i = 0; i < n; i++, x += iconW + 2) pictureCmds(out, icon, Math.round(x), Math.round(h.y - size), iconW, iconW);
    return;
  }
  if (h.bar) {
    const b = h.bar, max = num(b.max);
    if (!(max > 0)) return; // max 가 0 이하면 막대 전체를 숨긴다 (보스가 없을 때)
    const f = clamp(num(b.value) / max, 0, 1);
    if (b.back) out.push({ k: "rect", x: h.x, y: h.y, w: b.w, h: b.h, color: b.back });
    if (f > 0) out.push({ k: "rect", x: h.x, y: h.y, w: b.w * f, h: b.h, color: h.color ?? "#fff" });
    return;
  }
  const text = renderText(def, s, h.text ?? "", device);
  const tw = measure(text, size) + (icon ? iconW + 4 : 0);
  let x = h.align === "right" ? h.x - tw : h.align === "center" ? h.x - tw / 2 : h.x;
  if (icon) {
    pictureCmds(out, icon, Math.round(x), Math.round(h.y - size), iconW, iconW);
    x += iconW + 4;
  }
  out.push({ k: "text", text, x, y: h.y, size, color: h.color ?? "#fff", align: "left", shadow: h.shadow !== false });
}

/**
 * 마우스 커서 그림 명령: 브라우저가 준 화면 자리 pt (view 좌표)에 맨 위 씬의 cursor 그림 (포인터 아래 엔티티에 따라 over 그림). 그림의 anchor 가 포인터 끝.
 * buildFrame 과 따로 둔다: 화면 전환(덮개·멈춘 옛 화면) 위에도 커서는 지금 자리에 그린다. cursor 가 없는 씬이면 빈 목록
 */
export function cursorCmds(baseDef: GameDef, s: State, pt: Vec, aspect?: number): DrawCmd[] {
  const d = sceneDef(baseDef, s.scene), sp = d.cursor && d.sprites?.[cursorSprite(d.cursor, s, screenToWorld(d, s.camera, pt))];
  if (!sp) return [];
  const { ox, oy } = screenFrame(baseDef, aspect), { x: w, y: h } = spriteSize(sp), [hx, hy] = ("anchor" in sp && sp.anchor) || [0, 0];
  const out: DrawCmd[] = [];
  pictureCmds(out, sp, Math.round(pt.x + ox - hx), Math.round(pt.y + oy - hy), w, h);
  return out;
}

/**
 * 상태 → 그리기 목록 (읽기 전용). 카메라는 s.camera, opts.aspect: 창 비율 (가로/세로, view.expand 면 view 둘레를 더 그린다), opts.shake: 화면 흔들림 오프셋, opts.world: 현재 씬의 월드 좌표로 추가할 명령 (파티클), opts.overlay: 어둠(dark) 위에 그릴 월드 좌표 명령 (디버그 히트박스), opts.measure: 글자 너비, opts.device: 사람이 마지막으로 쓴 입력 장치 (조작 안내 글을 고른다, 기본 keys), opts.player: 보는 플레이어 (기본 1, seenBy).
 * 아래에 깔린 씬(s.below)부터 차례로 그리고 현재 씬을 맨 위에 덧그린다. 씬마다 자기 카메라와 자기 시계(sceneTick)를 쓰므로 멈춘 씬의 애니메이션은 멈춘 프레임에 서 있다
 */
export function buildFrame(baseDef: GameDef, state: State, opts: { aspect?: number; shake?: Vec; world?: DrawCmd[]; overlay?: DrawCmd[]; view?: (s: State) => ViewCmds; measure?: MeasureText; device?: InputDevice; player?: number } = {}): Frame {
  const s = seenBy(state, opts.player ?? 1); // 보는 플레이어(온라인이면 이 기기의 플레이어)의 카메라·값으로 그린다
  const v = viewSize(baseDef), { width, height, ox, oy } = screenFrame(baseDef, opts.aspect);
  // HUD 를 화면 가장자리에 붙인다 (view 의 1/3 마다 왼쪽·가운데·오른쪽, 위·가운데·아래). 넓히지 않았으면 0
  const edge = (p: number, size: number, o: number) => (p < size / 3 ? 0 : p > (size * 2) / 3 ? 2 * o : o);
  const out: DrawCmd[] = [];
  const measure = opts.measure ?? roughMeasure, device = opts.device ?? "keys";
  const layers = [...s.below, s];
  layers.forEach((l, i) => {
    const top = i === layers.length - 1;
    // 맨 아래 씬은 씬이 적용된 정의대로 전부, 올린 씬은 바탕을 칠하지 않고 backdrop·tilemap·hud 를 이 씬에 직접 적은 것만 (게임에서 물려받은 것으로 아래 씬을 덮지 않게)
    const def = sceneDef(baseDef, l.scene), own = i === 0 ? def : (baseDef.scenes?.[l.scene] ?? {});
    // 3D 씬(camera.orbit): 입체는 view 의 눈으로 그리고, 화면 층(그림 없는 엔티티·UI·HUD)은 카메라 없이 화면 좌표 그대로 그린다
    const view = orbitView(def, l.camera, s.vars), iso: IsoDef | undefined = def.camera?.iso;
    if (view && opts.shake) view.shift = { x: -opts.shake.x, y: -opts.shake.y };
    const ecs = streamFar(def, { ecs: l.ecs, stream: l.stream, vars: s.vars, camera: l.camera }); // 스트리밍 씬이면 올리지 않은 먼 칸의 처음 배치도 그린다
    if (view) {
      const points = glowPoints(ecs, view);
      if (points.length) view.light.points = points;
    }
    const cam = l.camera, zoom = cam.zoom; // 3D 씬에서는 x·y 0, zoom 1 이다 (바라보는 점은 camera.look)
    // 화면 px = (월드 − 카메라) × zoom. 흔들림은 화면 px 이다. 배율 1 이면 카메라를 정수로 맞춰 픽셀아트가 번지지 않는다
    const sx = view ? 0 : (opts.shake?.x ?? 0), sy = view ? 0 : (opts.shake?.y ?? 0);
    // view.expand 로 넓힌 화면이면 view 가 (ox, oy) 에 오도록 카메라를 그만큼 왼쪽 위로 (보이기만)
    const vx = zoom === 1 ? Math.round(cam.x + sx) : cam.x + sx / zoom, vy = zoom === 1 ? Math.round(cam.y + sy) : cam.y + sy / zoom; // view 의 왼쪽 위
    const cx = vx - ox / zoom, cy = vy - oy / zoom;
    // 배경은 판 전체 시계(s.tick)로 흐른다: 씬을 다시 시작해도 구름·별이 튀지 않고, 멈춘 씬 뒤에서도 흐른다. 엔티티 애니메이션은 씬의 시계
    // 낮밤(light.cycle)이 하늘을 정하면 backdrop.sky 대신 그 색으로 칠한다 (제 backdrop 을 적은 올린 3D 씬도 같다)
    const sky = view?.light.sky, bd = sky && (own.backdrop || i === 0) ? { ...own.backdrop, sky } : own.backdrop;
    if (bd) backdrop(out, def, bd, { x: vx + (v.width / zoom - v.width) / 2, y: vy + (v.height / zoom - v.height) / 2 }, zoom, s.tick / def.tickRate, { width, height, ox, oy, view: v });
    else if (i === 0) out.push({ k: "rect", x: 0, y: 0, w: width, h: height, color: def.world.background });

    // 월드 층: 화면 좌표로 바로 넣는다 (명령을 다시 복사하지 않는다). 타일 층은 z<0 층 → 본 층 → (엔티티와 z 로 섞이는) z≥0 층
    const tm = own.tilemap, fronts: Front[] = [];
    if (tm && !view) {
      const layers = (tm.layers ?? []).map((t, n) => ({ t, n })).sort((a, b) => a.t.z - b.t.z || a.n - b.n);
      const drawLayer = (rows: string[], parallax: number) => tileCmds(out, def, tm, rows, vx, vy, zoom, { width, height, ox, oy, view: v }, parallax, l.sceneTick);
      for (const { t } of layers) if (t.z < 0) drawLayer(t.rows, t.parallax ?? 1);
      drawLayer(tm.rows, 1);
      for (const { t } of layers) if (t.z >= 0) fronts.push({ z: t.z, draw: () => drawLayer(t.rows, t.parallax ?? 1) });
    }
    // 3D 지형: 월드 원점에 놓인 mesh 하나 (입체들과 깊이로 가린다)
    if (view && own.terrain) out.push({ k: "mesh", mesh: own.terrain, view, color: "#fff", at: Float32Array.of(0, 0, 0, 1, 1, 0, 0, 0, 1) });
    // 어둠: 여기까지(아래 씬 포함) 그린 화면에 곱한다. unlit 엔티티(bright)와 HUD 는 그 위에 밝게
    const dark = i === 0 ? def.dark : own.dark;
    const bright: DrawCmd[] | undefined = dark && !view && !WHITE.test(dark) ? [] : undefined;
    const screen: DrawCmd[] = []; // screen 엔티티: 카메라와 상관없이 화면 층 (HUD 위)
    // 월드 좌표 명령: 3D 씬에서는 바닥(z 0)에 놓인 것으로 보고 그 자리가 보이는 화면 자리에 그 깊이의 배율로 그린다. mesh 명령(3D 파티클)은 이 씬의 눈(흔들림 포함)으로 그대로
    const world = (cmds: DrawCmd[] = []) => {
      for (const c of cmds) {
        if (c.k === "post") out.push(c);
        else if (iso && c.k !== "mesh") {
          const at = isoProject(iso, c.x, c.y); // 아이소: 명령의 기준점을 바닥에서 투영한 자리로 옮긴다 (모양은 화면 그대로)
          out.push(toScreen(c, cx + c.x - at.x, cy + c.y - at.y, zoom));
        } else if (!view) out.push(toScreen(c, cx, cy, zoom)); // 펼치기(...)는 수만 개에서 스택 한계를 넘는다
        else if (c.k === "mesh") out.push({ ...c, view });
        else {
          const at = projectPoint(view, { width, height }, c.x, c.y, 0);
          if (at) out.push(toScreen(c, c.x - at.x / at.k, c.y - at.y / at.k, at.k));
        }
      }
    };
    const game = opts.view?.(top ? s : { ...s, ...l, below: s.below.slice(0, i) });
    world(game?.back);
    entityCmds(out, def, ecs, l.sceneTick, s, device, measure, cx, cy, zoom, width, height, view, fronts, bright, { out: screen, x: -ox, y: -oy });
    world(game?.front);
    if (top) world(opts.world);

    if (dark && bright) {
      out.push({ k: "shade", x: 0, y: 0, w: width, h: height, color: dark, lights: lights(ecs, cx, cy, zoom, width, height) });
      for (const c of bright) out.push(c);
    }
    if (top) world(opts.overlay);

    // 화면 층: HUD (값은 지금의 vars)
    for (const h of own.hud ?? []) hud(out, def, s, ox || oy ? { ...h, x: h.x + edge(h.x, v.width, ox), y: h.y + edge(h.y, v.height, oy) } : h, measure, device);
    for (const c of screen) out.push(c);
    for (const c of game?.screen ?? []) out.push(ox || oy ? toScreen(c, -ox, -oy, 1) : c);
  });
  // 결과 문구
  if (s.status !== "playing") {
    out.push({ k: "rect", x: 0, y: 0, w: width, h: height, color: "#000", alpha: 0.6 });
    out.push({ k: "text", text: s.status === "won" ? "YOU WIN" : "GAME OVER", x: width / 2, y: height / 2, size: 32, color: "#fff", align: "center", shadow: true });
    out.push({ k: "text", text: RESTART[device], x: width / 2, y: height / 2 + 32, size: 16, color: "#fff", align: "center", shadow: true });
  }
  // 후처리: 맨 위 씬부터 post 를 적은 첫 씬의 것 (없으면 게임의 post). 이벤트로 켜는 ripple·flash 는 브라우저 연출(fx)이 따로 낸다
  const post = scenePost(baseDef, s);
  if (post) {
    const { ripple: _r, flash: _f, ...look } = post;
    out.push({ k: "post", ...look });
  }
  return { width, height, ...(ox || oy ? { ox, oy } : {}), cmds: out };
}

/** 씬 없는 게임이 끝났을 때 엔진이 그리는 다시 하기 안내 (입력 장치마다) */
const RESTART: Record<InputDevice, string> = { keys: "R 키 또는 클릭하여 재시작", touch: "탭하여 재시작", pad: "아무 버튼이나 눌러 재시작" };

/** 어둠 없음 (곱해도 그대로라 shade 를 내지 않는다) */
export const WHITE = /^#(fff|ffffff)$/i;

/** glow 를 가진 엔티티 → 빛 (화면 좌표). 엔티티 자리(pos)가 가운데, look.alpha 만큼 약하다. 화면에 닿지 않는 빛은 뺀다 (더하는 빛이라 순서는 화면에 영향이 없다) */
function lights(ecs: State["ecs"], cx: number, cy: number, zoom: number, width: number, height: number) {
  const out: Light[] = [];
  for (const t of ecs.tables) {
    const rs = numCol(t, "glow.r"), colors = fieldCol(t, "glow.color"), alphas = numCol(t, "look.alpha");
    if (!rs) continue;
    const c = core(t);
    for (let i = 0; i < t.ids.length; i++) {
      const x = (c.x[i] - cx) * zoom, y = (c.y[i] - cy) * zoom, r = rs[i] * zoom, alpha = Math.min(1, alphas?.[i] ?? 1);
      if (r > 0 && alpha > 0 && x + r > 0 && x - r < width && y + r > 0 && y - r < height) out.push({ x, y, r, color: String(colors?.[i]), ...(alpha !== 1 ? { alpha } : {}) });
    }
  }
  return out;
}

/** 오토타일 이웃: 위부터 시계 방향 8칸 (4칸 패턴은 짝수 번째만 본다) */
const AROUND = [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]] as const;

/** 층 rows 의 칸 (tx, ty) 에 그릴 그림 이름 (그림이나 애니메이션). autotile 이면 이웃 모양으로 고른 규칙의 그림, 맞는 규칙이 없거나 아니면 sprite */
export function tileSprite(tm: TilemapDef, rows: string[], tx: number, ty: number): string | undefined {
  const ch = rows[ty]?.[tx] ?? " ";
  const t = tm.legend[ch];
  if (!t?.autotile) return t?.sprite;
  const join = t.autotile.join ?? "";
  // 같은 무리인 이웃: 비트 i = AROUND[i] (맵 밖은 같은 무리: 맵 끝의 땅이 모서리로 그려지지 않게)
  let bits = 0;
  AROUND.forEach(([dx, dy], i) => {
    const row = rows[ty + dy], x = tx + dx;
    const c = row === undefined || x < 0 || x >= row.length ? ch : row[x];
    if (c === ch || (c !== " " && c !== "." && join.includes(c))) bits |= 1 << i;
  });
  for (const r of t.autotile.rules) {
    const step = r.if.length === 4 ? 2 : 1;
    let ok = true;
    for (let i = 0; i < r.if.length && ok; i++) {
      const want = r.if[i];
      if (want !== "*") ok = ((bits >> (i * step)) & 1) === (want === "1" ? 1 : 0);
    }
    if (ok) return r.sprite;
  }
  return t.sprite;
}

/** 엔티티와 z 로 섞어 그리는 앞 타일 층 (z 순): z 가 그 이하인 엔티티 위에 그린다 */
interface Front {
  z: number;
  draw: () => void;
}

/** 타일 층 하나를 보이는 칸만 그린다. parallax: 카메라를 그 배만큼만 따라간다 (1 = 월드와 같이). backdrop 층과 같은 기준: 배율 1 이었다면의 카메라 좌상단 × parallax,
 *  줌은 화면 가운데를 기준으로 1 + (zoom − 1) × parallax 배 (먼 층일수록 덜 커진다). tick: 애니메이션 타일 프레임을 고르는 그 씬의 시계 */
function tileCmds(out: DrawCmd[], def: GameDef, tm: TilemapDef, rows: string[], cx: number, cy: number, viewZoom: number, sc: Screen, parallax: number, tick: number) {
  const ts = tm.tileSize, zoom = parallax === 1 ? viewZoom : Math.max(0.1, 1 + (viewZoom - 1) * parallax);
  const { width, height } = sc, vw = sc.view.width, vh = sc.view.height;
  // 화면 x = (월드 x − lx) × zoom. cx·cy 는 view 카메라, 넓힌 화면이면 view 자리(ox, oy)만큼 옮긴다
  let lx = (cx + vw / viewZoom / 2 - vw / 2) * parallax + vw / 2 - vw / zoom / 2 - sc.ox / zoom;
  let ly = (cy + vh / viewZoom / 2 - vh / 2) * parallax + vh / 2 - vh / zoom / 2 - sc.oy / zoom;
  if (zoom === 1) (lx = Math.round(lx)), (ly = Math.round(ly));
  const x0 = Math.floor(lx / ts), x1 = Math.ceil((lx + width / zoom) / ts);
  const y0 = Math.floor(ly / ts), y1 = Math.ceil((ly + height / zoom) / ts);
  for (let ty = y0; ty < y1; ty++)
    for (let tx = x0; tx < x1; tx++) {
      const tile = tm.legend[rows[ty]?.[tx] ?? " "];
      if (!tile) continue; // 프리팹 마커 칸도 sprite·color 가 있으면 바닥으로 그린다
      const name = tileSprite(tm, rows, tx, ty), sp = name ? currentSprite(def, name, 0, tick) : undefined;
      // 칸의 두 끝을 따로 반올림한다: 배율이 정수가 아니어도 이웃 칸과 틈·겹침이 없다
      const x = Math.round((tx * ts - lx) * zoom), y = Math.round((ty * ts - ly) * zoom);
      const w = Math.round(((tx + 1) * ts - lx) * zoom) - x, h = Math.round(((ty + 1) * ts - ly) * zoom) - y;
      if (sp) pictureCmds(out, sp, x, y, w, h);
      else if (tile.color) out.push({ k: "rect", x, y, w, h, color: tile.color });
    }
}

/** 엔티티 → 그리기 명령 (화면 좌표). 열을 바로 읽고(엔티티 객체를 만들지 않는다), 프리팹 z 순(같으면 drawOrder "y" 일 때 발 자리 y 순, 그다음 번호 순)으로, 화면 밖은 건너뛴다. tick: 애니메이션·깜빡임 프레임을 고르는 그 씬의 sceneTick.
 *  fronts: 사이사이에 끼워 그릴 앞 타일 층 (z 순). bright: 주면 unlit 엔티티를 out 대신 여기에 (어둠 위에 그릴 것).
 *  screen: 2D 씬의 screen 엔티티를 카메라 없이(배율 1, view 왼쪽 위가 (x, y) 화면 자리) 그려 넣을 곳. 3D 씬은 그림 없는 엔티티가 이미 화면 층이라 그대로 */
function entityCmds(out: DrawCmd[], def: GameDef, ecs: State["ecs"], tick: number, vars: Pick<State, "vars" | "players">, device: InputDevice, measure: MeasureText, cx: number, cy: number, zoom: number, width: number, height: number, view: View3d | undefined, fronts: Front[], bright?: DrawCmd[], screen?: { out: DrawCmd[]; x: number; y: number }) {
  const zBy = new Map<string, number>(); // 프리팹 → z (이 프레임 동안)
  let lastPrefab: string | undefined, lastZ = 0;
  const zOf = (prefab: string) => {
    if (prefab === lastPrefab) return lastZ; // 이웃한 행은 대개 같은 프리팹이다
    let z = zBy.get(prefab);
    if (z === undefined) zBy.set(prefab, (z = resolvePrefab(def, prefab)?.z ?? 0));
    lastPrefab = prefab;
    return (lastZ = z);
  };
  // 그리는 순서: z, 그다음 깊이, 그다음 번호. 깊이: drawOrder "y" 면 발 자리(pos.y + h/2)의 화면 y (같은 z 안에서 아래쪽이 앞, camera.iso 면 투영한 y), 아니면 0.
  // 테이블 순서 그대로가 이미 그 순서면(테이블 하나·z 하나인 흔한 경우) 그대로 돌고, 아니면 행마다 (테이블, 행, z, 깊이, 번호)를 나란한 배열에 모아 순서 색인만 정렬한다
  const byY = def.drawOrder === "y", iso = def.camera?.iso;
  const depth = (c: ReturnType<typeof core>, r: number) => (!byY ? 0 : iso ? isoProject(iso, c.x[r], c.y[r] + c.h[r] / 2).y : c.y[r] + c.h[r] / 2);
  let sorted = true;
  let pz = -Infinity, pd = -Infinity, pid = -Infinity;
  for (const t of ecs.tables) {
    const c = core(t);
    for (let r = 0; r < t.ids.length && sorted; r++) {
      const z = zOf(c.prefab[r]), d = depth(c, r), id = t.ids[r];
      if (pz > z || (pz === z && (pd > d || (pd === d && pid > id)))) sorted = false;
      (pz = z), (pd = d), (pid = id);
    }
  }
  const clipped = listHidden(ecs.tables); // 목록 상자 밖으로 넘어간 칸 (list.ts)
  const blinkOff = Math.floor(tick / 4) % 2 === 0; // blink 깜빡임 (보이기만, 피격 무적은 hurt 모듈)
  const ui = new Map<Table, boolean>(); // 테이블 → button·label 이 있는가 (엔티티마다 다시 찾지 않게)
  const hasUi = (t: Table) => {
    let v = ui.get(t);
    if (v === undefined) ui.set(t, (v = fieldCol(t, "button.focused") !== undefined || fieldCol(t, "label.text") !== undefined));
    return v;
  };
  // 테이블마다 그리기에 쓰는 열을 한 번만 찾는다 (엔티티마다 다시 찾으면 수만 개에서 그리기 목록 시간의 큰 몫이 된다)
  const colsBy = new Map<Table, ReturnType<typeof drawCols>>();
  let lastT: Table | undefined, dc = undefined as ReturnType<typeof drawCols> | undefined;
  // 3D 씬: 입체를 먼저 모두 내고(서로는 깊이로 가린다) 그 위에 화면 층(그림 없는 엔티티·UI)을 순서대로 그린다
  const flat: DrawCmd[] = view ? [] : out;
  const meshes = view ? meshBatcher() : undefined;
  let f = 0;
  const drawRow = (t: Table, r: number, z: number) => {
    while (f < fronts.length && fronts[f].z < z) fronts[f++].draw();
    if (t !== lastT || !dc) {
      lastT = t;
      dc = colsBy.get(t);
      if (!dc) colsBy.set(t, (dc = drawCols(t)));
    }
    const c = dc.c;
    if (blinkOff && (dc.blink?.[r] ?? 0) > 0) return;
    if (clipped.size && clipped.has(t.ids[r])) return;
    // look: 그리는 모습 (돌리기·배율·투명도). 중심은 그림 상자의 가운데 (그림이 없으면 pos, drawBody 가 정한다)
    const scale = dc.scale?.[r] ?? 1, alpha = Math.min(1, dc.alpha?.[r] ?? 1);
    if (alpha <= 0 || scale <= 0) return;
    const angle = dc.angle?.[r] ?? 0;
    const sp = currentSprite(def, c.sprite[r], c.animStart[r], tick);
    if (is3d(sp)) {
      // 3D 그림: 발 자리에 놓는다. 3D 씬이 아니면 그리지 않고 (처음 엔티티는 검증기가 막는다), 붙은 UI(label 등)도 그리지 않는다
      if (!meshes) return;
      const fs = dc.fadeSeconds?.[r];
      const pose = "model" in sp ? currentClip(def, c.sprite[r], c.animStart[r], tick, fs ? { seconds: fs, from: String(dc.fadeFrom?.[r] ?? ""), fromStart: dc.fadeStart?.[r] ?? 0 } : undefined) : undefined;
      const z = dc.z?.[r] ?? 0, tw = dc.tiltW?.[r];
      if (pose && "model" in sp) {
        const shown = String(dc.layerShown?.[r] ?? "");
        if (shown) layerPose(def, pose, sp, shown, String(dc.layerBone?.[r] ?? ""), dc.layerFade?.[r] ?? 0, dc.layerStart?.[r] ?? 0, dc.layerStop?.[r] ?? -1, dc.layerStartMix?.[r] ?? 0, tick);
        if (sp.feet?.length && def.terrain && tw === undefined) groundPose(def.terrain, pose, c.x[r], c.y[r], z, angle);
      }
      // 색 바꾸기는 2D 와 같다: 번쩍이는 동안은 flash.color 한 색, 아니면 look.tint 를 look.mix 만큼 (보는 물건 강조·맞은 몸 번쩍임)
      const lit = (dc.flash?.[r] ?? 0) > 0, mix = lit ? 1 : clamp(dc.mix?.[r] ?? 0, 0, 1);
      const paint = mix > 0 ? { tint: String((lit ? dc.flashColor : dc.tint)?.[r]), mix } : undefined;
      if (tw === undefined || !dc.tiltX || !dc.tiltY || !dc.tiltZ) {
        // tilt 가 없으면 look.angle 만큼 z 축 둘레로 (발 자리는 그대로)
        const [cos, sin] = angle === 0 ? [1, 0] : cosSin(angle / 2);
        meshes.add(sp, c.color[r], paint, pose, dc.unlit, c.x[r], c.y[r], z, scale, alpha, 0, 0, sin, cos);
      } else {
        // tilt: 몸 가운데(발에서 tall/2 위) 둘레로 돈다. 그림의 원점은 발이라, 돌아간 뒤의 발 자리를 구해 넘긴다
        const qx = dc.tiltX[r], qy = dc.tiltY[r], qz = dc.tiltZ[r], half = ((dc.tall?.[r] ?? 0) / 2) * scale;
        meshes.add(sp, c.color[r], paint, pose, dc.unlit, c.x[r] - 2 * (qx * qz + tw * qy) * half, c.y[r] - 2 * (qy * qz - tw * qx) * half, z + 2 * (qx * qx + qy * qy) * half, scale, alpha, qx, qy, qz, tw);
      }
      return;
    }
    const b = dc.blend?.[r], blend = b !== "normal" && BLEND_MODES.includes(b as Blend) ? (b as Blend) : undefined;
    // 색 바꾸기: 번쩍이는 동안(flash.ticks > 0)은 flash.color 한 색, 아니면 look.tint 를 look.mix 만큼
    const lit = (dc.flash?.[r] ?? 0) > 0;
    const mix = lit ? 1 : clamp(dc.mix?.[r] ?? 0, 0, 1);
    // at: 엔티티 자리 (아이소면 바닥 pos 를 투영한 평면 좌표, 아니면 pos) 를 height.z 만큼 위로 (2D 씬의 뜬 몸. 그리는 순서는 바닥 자리 그대로). 아래는 모두 이 점을 월드 좌표처럼 받는다
    // screen 엔티티(2D): 카메라 없이 view 좌표 그대로 (아이소 투영·높이도 없다)
    const fixed = !!screen && !view && dc.screen;
    const ex = fixed ? screen.x : cx, ey = fixed ? screen.y : cy, ez = fixed ? 1 : zoom;
    const ground = iso && !fixed ? isoProject(iso, c.x[r], c.y[r]) : { x: c.x[r], y: c.y[r] };
    const at = { x: ground.x, y: ground.y - (view || fixed ? 0 : (dc.z?.[r] ?? 0)) };
    const look: Look = { alpha, blend, angle, px: (at.x - ex) * ez, py: (at.y - ey) * ez, ...(mix > 0 ? { tint: String((lit ? dc.flashColor : dc.tint)?.[r]), mix } : {}) };
    // 어두운 씬: unlit 엔티티는 어둠 위에 그린다 (bright)
    const to = fixed ? screen.out : bright && dc.unlit ? bright : flat;
    const ux = look.px, uy = look.py;
    if (drawBody(to, def, sp, c, r, tick, at, !!iso && !fixed, ex, ey, ez, width, height, scale, look) && hasUi(t)) uiCmds(to, def, t, r, vars, device, measure, ux, uy, ez, scale, alpha);
  };
  if (sorted) {
    for (const t of ecs.tables) {
      const prefab = core(t).prefab;
      for (let r = 0; r < t.ids.length; r++) drawRow(t, r, zOf(prefab[r]));
    }
  } else {
    const tabs: Table[] = [], rows: number[] = [], zs: number[] = [], ds: number[] = [], ids: number[] = [];
    for (const t of ecs.tables) {
      const c = core(t);
      for (let r = 0; r < t.ids.length; r++) tabs.push(t), rows.push(r), zs.push(zOf(c.prefab[r])), ds.push(depth(c, r)), ids.push(t.ids[r]);
    }
    const order = ids.map((_, i) => i).sort((p, q) => zs[p] - zs[q] || ds[p] - ds[q] || ids[p] - ids[q]);
    for (const i of order) drawRow(tabs[i], rows[i], zs[i]);
  }
  while (f < fronts.length) fronts[f++].draw();
  if (view && meshes) meshes.flush(out, view);
  if (flat !== out) for (const c of flat) out.push(c);
}

/** 3D 씬의 점광원: glow 엔티티 (가운데 = 발 + tall/2) 중 바라보는 점에서 가까운 MAX_POINT_LIGHTS 개 (같은 거리면 번호 순) */
function glowPoints(ecs: State["ecs"], view: View3d): PointLight[] {
  const found: { p: PointLight; far: number; id: number }[] = [];
  for (const t of ecs.tables) {
    const r0 = numCol(t, "glow.r"), color = fieldCol(t, "glow.color");
    if (!r0 || !color) continue;
    const c = core(t), z = numCol(t, "height.z"), tall = numCol(t, "height.tall"), alpha = numCol(t, "look.alpha");
    for (let r = 0; r < t.ids.length; r++) {
      const strength = Math.min(1, alpha?.[r] ?? 1);
      if (r0[r] <= 0 || strength <= 0) continue;
      const p = { x: c.x[r], y: c.y[r], z: (z?.[r] ?? 0) + (tall?.[r] ?? 0) / 2, r: r0[r], color: String(color[r]), strength };
      const dx = p.x - view.target[0], dy = p.y - view.target[1], dz = p.z - view.target[2];
      found.push({ p, far: dx * dx + dy * dy + dz * dz, id: t.ids[r] });
    }
  }
  return found.sort((a, b) => a.far - b.far || a.id - b.id).slice(0, MAX_POINT_LIGHTS).map((f) => f.p);
}

/** 입체를 같은 그림·색·자세끼리 mesh 명령 하나로 모은다 (처음 나온 순서대로 낸다) */
function meshBatcher() {
  type Paint = { tint: string; mix: number };
  type Batch = { mesh: SolidSpriteDef | ModelSpriteDef; color: string; paint: Paint | undefined; pose: ModelPose | undefined; unlit: boolean; at: Float32Array; n: number };
  const byMesh = new Map<object, Map<string, Batch>>();
  const list: Batch[] = [];
  let last: Batch | undefined;
  return {
    add(mesh: SolidSpriteDef | ModelSpriteDef, color: string, paint: Paint | undefined, pose: ModelPose | undefined, unlit: boolean, x: number, y: number, z: number, scale: number, alpha: number, qx: number, qy: number, qz: number, qw: number) {
      let b = last;
      // 바로 앞 입체와 같은 묶음이면 찾지 않는다 (자세가 있는 모델은 시간까지 같아야 하므로 늘 찾는다)
      if (!b || b.mesh !== mesh || b.color !== color || b.unlit !== unlit || paint || b.paint || pose || b.pose) {
        const f = pose?.from, ly = pose?.layer, g = pose?.ground;
        const more = `${f ? `|${f.clip}|${f.loop}|${f.seconds}|${f.mix}` : ""}${ly ? `|${ly.clip}|${ly.loop}|${ly.seconds}|${ly.bone}|${ly.mix}` : ""}${g ? `|${g.forward}|${g.side}` : ""}`;
        const key = `${unlit ? "unlit|" : ""}${paint ? `${paint.tint}|${paint.mix}|` : ""}${pose ? `${color}|${pose.clip}|${pose.loop}|${pose.seconds}${more}` : color}`;
        let m = byMesh.get(mesh);
        if (!m) byMesh.set(mesh, (m = new Map()));
        b = m.get(key);
        if (!b) {
          b = { mesh, color, paint, pose, unlit, at: new Float32Array(MESH_STRIDE * 8), n: 0 };
          m.set(key, b);
          list.push(b);
        }
        last = b;
      }
      const o = b.n++ * MESH_STRIDE;
      if (o + MESH_STRIDE > b.at.length) {
        const bigger = new Float32Array(b.at.length * 2);
        bigger.set(b.at);
        b.at = bigger;
      }
      const a = b.at;
      a[o] = x, a[o + 1] = y, a[o + 2] = z, a[o + 3] = scale, a[o + 4] = alpha, a[o + 5] = qx, a[o + 6] = qy, a[o + 7] = qz, a[o + 8] = qw;
    },
    flush(out: DrawCmd[], view: View3d) {
      for (const b of list) out.push({ k: "mesh", mesh: b.mesh, view, color: b.color, at: b.at.subarray(0, b.n * MESH_STRIDE), ...(b.paint ? b.paint : {}), ...(b.pose ? { pose: b.pose } : {}), ...(b.unlit ? { unlit: true as const } : {}) });
    },
  };
}

/** 테이블에서 엔티티 그리기가 읽는 열들 (없는 컴포넌트의 열은 undefined) */
const drawCols = (t: Table) => ({
  c: core(t),
  blink: numCol(t, "blink.ticks"),
  scale: numCol(t, "look.scale"),
  alpha: numCol(t, "look.alpha"),
  angle: numCol(t, "look.angle"),
  blend: fieldCol(t, "look.blend"),
  tint: fieldCol(t, "look.tint"),
  mix: numCol(t, "look.mix"),
  flash: numCol(t, "flash.ticks"),
  flashColor: fieldCol(t, "flash.color"),
  z: numCol(t, "height.z"),
  tall: numCol(t, "height.tall"),
  tiltX: numCol(t, "tilt.x"),
  tiltY: numCol(t, "tilt.y"),
  tiltZ: numCol(t, "tilt.z"),
  tiltW: numCol(t, "tilt.w"),
  unlit: t.components.includes("unlit"),
  screen: t.components.includes("screen"),
  fadeSeconds: numCol(t, "crossfade.seconds"),
  fadeFrom: fieldCol(t, "crossfade.prev"),
  fadeStart: numCol(t, "crossfade.prevStart"),
  layerShown: fieldCol(t, "layer.shown"),
  layerBone: fieldCol(t, "layer.bone"),
  layerFade: numCol(t, "layer.fade"),
  layerStart: numCol(t, "layer.start"),
  layerStop: numCol(t, "layer.stop"),
  layerStartMix: numCol(t, "layer.startMix"),
});

/** 엔티티의 몸(그림, 없으면 collider 모양)을 그린다. scale·look 은 그림 상자의 가운데(그림이 없으면 pos)를 중심으로 키우고 돌린다. 화면 밖이라 건너뛰었으면 false */
function drawBody(out: DrawCmd[], def: GameDef, sp: SpriteDef | undefined, c: ReturnType<typeof core>, r: number, tick: number, at: Vec, anchored: boolean, cx: number, cy: number, zoom: number, width: number, height: number, scale: number, look: Look): boolean {
  if (sp) {
    // 그림은 원래 크기 (월드 px). 9분할(slice) 그림은 collider 상자를 채우고, 버튼 테두리·글자처럼 돌리지 않는다 (조각 사이가 벌어지지 않게)
    const sliced = "slice" in sp && sp.slice !== undefined;
    if (sliced && look.angle !== 0) look = { ...look, angle: 0 };
    const plain = look.alpha === 1 && look.angle === 0 && !look.blend && !look.mix;
    const { x: wd, y: hd } = sliced ? { x: c.w[r], y: c.h[r] } : spriteSize(sp);
    const dw = wd * zoom * scale, dh = hd * zoom * scale;
    // 그림 상자: 아이소(anchored)는 그림의 anchor 점(기본 아래 가운데)을 at 에, 아니면 collider 의 가로 가운데·발(아래)에 맞춘다
    const an = anchored ? ("anchor" in sp && sp.anchor ? sp.anchor : [wd / 2, hd]) : undefined;
    const mid = an ? at.y + (hd / 2 - an[1]) * scale : at.y + c.h[r] / 2 - hd / 2; // 그림 상자 가운데의 월드 y: 키워도 돌려도 이 점은 그대로
    const left = an ? at.x - an[0] * scale : at.x - (wd / 2) * scale;
    const x = (left - cx) * zoom, y = Math.round((!an && scale === 1 ? at.y + c.h[r] / 2 - hd - cy : mid - (hd / 2) * scale - cy) * zoom);
    const m = look.angle !== 0 ? (dw + dh) / 2 : "shapes" in sp || "bones" in sp ? Math.max(dw, dh) / 2 : 1; // 벡터 그림은 선 굵기만큼, 돌린 그림은 돌아간 만큼(대각선의 절반보다 넉넉히) 상자 밖으로 나간다
    if (x + dw < -m || x > width + m || y + dh < -m || y > height + m) return false;
    if (an) look.px = x + dw / 2;
    look.py = (mid - cy) * zoom;
    const facing = c.facing[r];
    const flip = facing !== null ? facing < 0 : c.vx[r] < 0;
    const bx = flip ? Math.round(x + dw) - dw : Math.round(x);
    if ("bones" in sp) rigCmds(out, def.sprites ?? {}, sp, currentPose(def, c.sprite[r], c.animStart[r], tick), bx, y, dw, dh, flip, look);
    else pictureCmds(out, sp, bx, y, dw, dh, flip, plain ? undefined : look, zoom * scale);
    return true;
  }
  return drawShape(out, c, r, zoom, width, height, scale, look);
}

/** 그림 없는 엔티티: (look.px, look.py) 를 가운데로 collider 모양을 그린다. 화면 밖이라 건너뛰었으면 false */
function drawShape(out: DrawCmd[], c: ReturnType<typeof core>, r: number, zoom: number, width: number, height: number, scale: number, look: Look): boolean {
  const circle = c.shape[r] === "circle";
  const hw = (c.w[r] / 2) * zoom * scale, hh = circle ? hw : (c.h[r] / 2) * zoom * scale, x = look.px, y = look.py; // 원은 반지름 w/2 로 그린다
  const m = look.angle !== 0 ? Math.max(hw, hh) : 0;
  if (x + hw < -m || x - hw > width + m || y + hh < -m || y - hh > height + m) return false;
  const fade = { ...(look.alpha !== 1 ? { alpha: look.alpha } : {}), ...(look.blend ? { blend: look.blend } : {}), ...(look.tint && look.mix ? { tint: look.tint, mix: look.mix } : {}) };
  if (circle) out.push({ k: "circle", x, y, r: hw, color: c.color[r], ...fade });
  else out.push({ k: "rect", x: x - hw, y: y - hh, w: hw * 2, h: hh * 2, color: c.color[r], ...fade, ...(look.angle !== 0 ? { angle: look.angle } : {}) });
  return true;
}

/** 포커스 테두리 굵기 (월드 px) */
const OUTLINE = 3;

/** UI 컴포넌트: 포커스된 버튼(button.focused)의 테두리와 글자(label). 몸 위에, 엔티티 자리의 화면 좌표 (x, y) 를 가운데로 그린다. look 의 배율(scale)·투명도(alpha)는 따르고, 돌리지는 않는다 */
function uiCmds(out: DrawCmd[], def: GameDef, t: Table, r: number, vars: Pick<State, "vars" | "players">, device: InputDevice, measure: MeasureText, x: number, y: number, zoom: number, scale: number, alpha: number) {
  const c = core(t), k = zoom * scale;
  const hw = (c.w[r] / 2) * k, hh = (c.h[r] / 2) * k;
  const fade = alpha !== 1 ? { alpha } : {};
  if (fieldCol(t, "button.focused")?.[r] === true) {
    const color = String(fieldCol(t, "button.outline")?.[r]), o = OUTLINE * k;
    out.push({ k: "rect", x: x - hw - o, y: y - hh - o, w: hw * 2 + o * 2, h: o, color, ...fade }, { k: "rect", x: x - hw - o, y: y + hh, w: hw * 2 + o * 2, h: o, color, ...fade });
    out.push({ k: "rect", x: x - hw - o, y: y - hh, w: o, h: hh * 2, color, ...fade }, { k: "rect", x: x + hw, y: y - hh, w: o, h: hh * 2, color, ...fade });
  }
  // 슬라이더: 값만큼 왼쪽부터 채운다 (몸 위, 글자 아래. 가장자리는 조금 남긴다)
  const sv = fieldCol(t, "slider.var")?.[r];
  if (typeof sv === "string") {
    const min = numCol(t, "slider.min")?.[r] ?? 0, max = numCol(t, "slider.max")?.[r] ?? 0;
    const f = max > min ? clamp((Number(shownVar(vars, sv) ?? min) - min) / (max - min), 0, 1) : 0;
    const pad = Math.min((numCol(t, "slider.pad")?.[r] ?? 0) * k, hh / 2);
    if (f > 0) out.push({ k: "rect", x: x - hw + pad, y: y - hh + pad, w: (hw * 2 - pad * 2) * f, h: hh * 2 - pad * 2, color: String(fieldCol(t, "slider.fill")?.[r]), ...fade });
  }
  const text = fieldCol(t, "label.text")?.[r];
  if (typeof text !== "string" || text === "") return;
  const shown = renderText(def, vars, text, device);
  const size = Number(fieldCol(t, "label.size")?.[r]) * k, align = fieldCol(t, "label.align")?.[r], wrap = fieldCol(t, "label.wrap")?.[r] === true;
  const pad = wrap ? size * LABEL_PAD : 0, gap = size * LINE_HEIGHT;
  const lines = shown.split("\n").flatMap((l) => (wrap ? wrapLine(l, size, hw * 2 - pad * 2, measure) : [l]));
  // 글자 y 는 기준선(아래쪽)이다. wrap 이면 상자 위에서부터, 아니면 줄 묶음을 상자 가운데에 (한 줄이면 대문자 높이의 절반쯤 내려 가운데)
  const top = wrap ? y - hh + pad + size * 0.85 : y + size * 0.35 - ((lines.length - 1) * gap) / 2;
  const color = String(fieldCol(t, "label.color")?.[r]);
  const shadow = fieldCol(t, "label.shadow")?.[r] !== false;
  for (const [i, l] of lines.entries()) {
    const tx = align === "left" ? x - hw + pad : align === "right" ? x + hw - pad - measure(l, size) : x;
    out.push({ k: "text", text: l, x: tx, y: top + i * gap, size, color, align: align === "left" || align === "right" ? "left" : "center", shadow, ...fade });
  }
}

/** label 의 줄 간격·wrap 안쪽 여백 (글자 크기의 배수) */
const LINE_HEIGHT = 1.4, LABEL_PAD = 0.6;

/** 한 줄을 폭 w 에 맞게 나눈다: 넘치면 마지막 띄어쓰기에서, 띄어쓰기가 없으면 글자에서 끊는다 */
function wrapLine(text: string, size: number, w: number, measure: MeasureText): string[] {
  const out: string[] = [];
  let line = "";
  for (const ch of text) {
    if (line !== "" && measure(line + ch, size) > w) {
      const sp = ch === " " ? line.length : line.lastIndexOf(" ");
      out.push(sp > 0 ? line.slice(0, sp) : line);
      line = sp > 0 ? line.slice(sp + 1) : "";
      if (ch === " ") continue;
    }
    line += ch;
  }
  if (line !== "" || !out.length) out.push(line); // 넘친 끝의 띄어쓰기는 빈 줄을 만들지 않는다
  return out;
}

/** 월드 좌표 명령(파티클·인스펙터)을 화면 좌표로: (월드 − 카메라) × zoom, 크기도 zoom 배 */
function toScreen(c: DrawCmd, cx: number, cy: number, zoom: number): DrawCmd {
  if (c.k === "mesh" || c.k === "post") return c; // 입체는 월드 좌표 그대로 view 의 눈으로 본다, 후처리 값은 자리가 없다
  const x = (c.x - cx) * zoom, y = (c.y - cy) * zoom;
  switch (c.k) {
    case "line":
      return { ...c, x, y, x2: (c.x2 - cx) * zoom, y2: (c.y2 - cy) * zoom, width: c.width * zoom };
    case "tri":
      return { ...c, x, y, x2: (c.x2 - cx) * zoom, y2: (c.y2 - cy) * zoom, x3: (c.x3 - cx) * zoom, y3: (c.y3 - cy) * zoom };
    case "circle":
      return { ...c, x, y, r: c.r * zoom, ...(c.ring ? { ring: c.ring * zoom } : {}) };
    case "ripple":
      return { ...c, x, y, r: c.r * zoom };
    case "shade":
      return c; // 화면 전체 (buildFrame 이 화면 좌표로 만든다)
    case "text":
      return { ...c, x, y, size: c.size * zoom };
    default:
      return { ...c, x, y, w: c.w * zoom, h: c.h * zoom };
  }
}
