// 카메라: 화면 크기, 따라갈 목표 위치·배율, State 의 camera 를 매 틱 부드럽게 옮기기. sim 이 계산해 판정(화면 밖·포인터)과 화면이 같은 값을 쓴다.
import { core, numCol, type Table } from "./ecs.ts";
import { cosSin, isoProject } from "./math.ts";
import type { Camera, GameDef, IsoDef, State, Vars, Vec } from "./types.ts";
import { numVar } from "./vars.ts";

/** 목표로 다가가는 빠르기 (초당). 한 틱에 남은 거리의 rate*dt/(1+rate*dt) 만큼 간다 (지수 함수 없이 결정론) */
const FOLLOW_RATE = 10;
/** 배율 범위 (변수 값이 0 이하·NaN·무한대여도 화면이 뒤집히거나 카메라가 NaN 이 되지 않게) */
const MIN_ZOOM = 0.1, MAX_ZOOM = 10;
/** 배율이 목표에 이만큼 가까워지면 목표값으로 맞춘다 (끝없이 다가가기만 하지 않고 정확히 1 로 돌아오게) */
const ZOOM_SNAP = 0.001;

export function viewSize(def: GameDef) {
  return def.view ?? { width: def.world.width, height: def.world.height };
}

/** 지금 화면에 보이는 월드 크기 (view / zoom) */
export function visibleSize(def: GameDef, zoom: number) {
  const v = viewSize(def);
  return { width: v.width / zoom, height: v.height / zoom };
}

/** 아이소 평면 좌표 → 바닥 좌표 (isoProject 의 역) */
function isoUnproject(iso: IsoDef, p: Vec): Vec {
  const u = (p.x * 2 * iso.cell) / iso.tileW, v = (p.y * 2 * iso.cell) / iso.tileH; // u = x − y, v = x + y
  return { x: (u + v) / 2, y: (v - u) / 2 };
}

/** 화면 좌표(view px) → 월드 좌표 (camera.iso 면 바닥 좌표). def 는 씬이 적용된 정의 */
export function screenToWorld(def: GameDef, cam: Camera, p: Vec): Vec {
  const at = { x: cam.x + p.x / cam.zoom, y: cam.y + p.y / cam.zoom };
  return def.camera?.iso ? isoUnproject(def.camera.iso, at) : at;
}

/** 카메라가 움직일 수 있는 평면의 범위: 월드 사각형 (camera.iso 면 그 네 꼭짓점을 투영한 상자) */
function cameraBounds(def: GameDef): { x0: number; y0: number; x1: number; y1: number } {
  const { width: w, height: h } = def.world, iso = def.camera?.iso;
  if (!iso) return { x0: 0, y0: 0, x1: w, y1: h };
  const a = isoProject(iso, w, 0), b = isoProject(iso, 0, h), c = isoProject(iso, w, h);
  return { x0: b.x, y0: 0, x1: a.x, y1: c.y };
}

/** 카메라 좌상단 월드 좌표(목표값). target(follow 대상) 중심 + 바라보는 쪽 lookahead, 월드 경계로 클램프. 대상이 없으면 (0,0) */
function cameraAt(def: GameDef, target: { x: number; y: number; facing?: number } | undefined, zoom: number): Vec {
  if (!target || !def.camera) return { x: 0, y: 0 };
  const view = visibleSize(def, zoom), bd = cameraBounds(def);
  // 범위가 보이는 크기보다 작으면 범위의 시작에 붙인다 (아이소 평면은 왼쪽이 음수라 그 경우 가운데)
  const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));
  const look = (def.camera.lookahead ?? 0) * (target.facing ?? 0);
  const t = def.camera.iso ? isoProject(def.camera.iso, target.x, target.y) : target;
  const fit = (n: number, lo: number, hi: number, size: number) => (hi - lo < size && def.camera?.iso ? (lo + hi - size) / 2 : clamp(n, lo, Math.max(lo, hi - size)));
  return { x: fit(t.x + look - view.width / 2, bd.x0, bd.x1, view.width), y: fit(t.y - view.height / 2, bd.y0, bd.y1, view.height) };
}

/** camera.follow 컴포넌트를 가진 엔티티 중 번호가 가장 작은 것 */
function followed(def: GameDef, tables: readonly Table[]): { t: Table; row: number } | undefined {
  const follow = def.camera?.follow;
  let best: { t: Table; row: number } | undefined;
  if (follow)
    for (const t of tables) {
      if (!t.ids.length || !t.components.includes(follow)) continue;
      if (!best || t.ids[0] < best.t.ids[best.row]) best = { t, row: 0 }; // 테이블 안은 번호 순
    }
  return best;
}

/** 따라갈 목표 위치. def 는 씬이 적용된 정의 */
function cameraTarget(def: GameDef, tables: readonly Table[], zoom: number): Vec {
  const best = followed(def, tables);
  if (!best) return cameraAt(def, undefined, zoom);
  const c = core(best.t);
  return cameraAt(def, { x: c.x[best.row], y: c.y[best.row], facing: c.facing[best.row] ?? 0 }, zoom);
}

/** 한 틱 동안 state.camera 를 목표(위치·배율)로 부드럽게 옮긴다 (snap 이면 바로: 씬에 들어갈 때). 배율 목표는 camera.zoom 변수 값 */
export function followCamera(def: GameDef, state: Pick<State, "camera" | "ecs" | "vars">, snap = false) {
  const k = FOLLOW_RATE / def.tickRate / (1 + FOLLOW_RATE / def.tickRate);
  const cam = state.camera;
  if (def.camera?.orbit) {
    // 3D 카메라: 바라보는 점이 따라가는 엔티티의 가운데로 다가간다 (없으면 월드 가운데 바닥). 화면 층(UI·HUD)은 움직이지 않는다
    const best = followed(def, state.ecs.tables);
    let to = { x: def.world.width / 2, y: def.world.height / 2, z: 0 };
    if (best) {
      const c = core(best.t), r = best.row;
      to = { x: c.x[r], y: c.y[r], z: (numCol(best.t, "height.z")?.[r] ?? 0) + (numCol(best.t, "height.tall")?.[r] ?? 0) / 2 };
    }
    const at = cam.look;
    const look = snap || !at ? to : { x: at.x + (to.x - at.x) * k, y: at.y + (to.y - at.y) * k, z: at.z + (to.z - at.z) * k };
    return void (state.camera = { x: 0, y: 0, zoom: 1, look });
  }
  const v = def.camera?.zoom ? numVar(state.vars, def.camera.zoom, 1) : 1;
  const zoomTo = v >= MIN_ZOOM ? Math.min(v, MAX_ZOOM) : MIN_ZOOM; // NaN 은 비교가 거짓이라 하한이 된다
  const eased = cam.zoom + (zoomTo - cam.zoom) * k;
  const zoom = snap || Math.abs(zoomTo - eased) < ZOOM_SNAP ? zoomTo : eased;
  const target = cameraTarget(def, state.ecs.tables, zoom); // 새 배율로 보이는 크기에 맞춘 자리
  if (snap) return void (state.camera = { ...target, zoom });
  // 배율이 바뀌면 화면 가운데를 그대로 두고 커진다: 옛 화면의 가운데를 새 배율의 좌상단으로 옮긴 자리에서 목표로 다가간다
  const was = visibleSize(def, cam.zoom), now = visibleSize(def, zoom);
  const x = cam.x + (was.width - now.width) / 2, y = cam.y + (was.height - now.height) / 2;
  state.camera = { x: x + (target.x - x) * k, y: y + (target.y - y) * k, zoom };
}

/** 3D 로 보는 눈: 눈 자리(eye)에서 바라보는 점(target)을 세로 시야각 fov 로 본다. 좌표는 x 오른쪽·y 앞·z 위 */
export interface View3d {
  eye: [number, number, number];
  target: [number, number, number];
  fov: number;
  light: { from: [number, number, number]; ambient: number; fog?: { color: string; start: number; end: number } };
  /** 화면 흔들림: 그린 화면을 이만큼(화면 px) 옮긴다 */
  shift?: Vec;
}

const PITCH_DEFAULT = 35, YAW_DEFAULT = -90, FOV_DEFAULT = 40;
/** 내려다보는 각도 한계 (바로 위·수평 아래에서는 화면의 위쪽을 정할 수 없다) */
const PITCH_MIN = -89, PITCH_MAX = 89;
const LIGHT_FROM: [number, number, number] = [-0.4, 0.5, 0.8], AMBIENT_DEFAULT = 0.45;

/** camera.orbit 이 있는 씬의 눈: 바라보는 점(state.camera.look)에서 yaw 반대쪽으로 distance 만큼 물러나 pitch 만큼 내려다본다. orbit 이 없으면 undefined. def 는 씬이 적용된 정의 */
export function orbitView(def: GameDef, cam: Camera, vars: Vars): View3d | undefined {
  const o = def.camera?.orbit;
  if (!o) return undefined;
  const val = (v: number | string | undefined, d: number) => (typeof v === "string" ? numVar(vars, v, d) : (v ?? d));
  // NaN 은 비교가 거짓이라 기본값·하한이 된다 (변수가 망가져도 화면이 비지 않게)
  const fin = (v: number, d: number) => (v - v === 0 ? v : d);
  const pitch = Math.max(PITCH_MIN, Math.min(PITCH_MAX, fin(val(o.pitch, PITCH_DEFAULT), PITCH_DEFAULT)));
  const dist = Math.max(1, fin(val(o.distance, 1), 1));
  const [cy, sy] = cosSin(fin(val(o.yaw, YAW_DEFAULT), YAW_DEFAULT)), [cp, sp] = cosSin(pitch);
  const at = cam.look ?? { x: 0, y: 0, z: 0 };
  const target: [number, number, number] = [at.x, at.y, at.z];
  const l = def.light, f = l?.from;
  return {
    eye: [target[0] - cy * cp * dist, target[1] - sy * cp * dist, target[2] + sp * dist],
    target,
    fov: o.fov ?? FOV_DEFAULT,
    light: { from: f && f.length === 3 ? [f[0], f[1], f[2]] : LIGHT_FROM, ambient: l?.ambient ?? AMBIENT_DEFAULT, ...(l?.fog ? { fog: l.fog } : {}) },
  };
}

type V3 = [number, number, number];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V3): V3 => {
  const n = Math.sqrt(dot(a, a)) || 1;
  return [a[0] / n, a[1] / n, a[2] / n];
};

/** 눈의 세 축 (화면 오른쪽·화면 위·보는 쪽)과 화면 높이 절반이 1 이 되는 거리 배수 t = 1 / tan(fov / 2). 렌더러와 판정이 같은 값을 쓴다 */
export function viewAxes(view: View3d): { right: V3; up: V3; forward: V3; t: number } {
  const forward = unit(sub(view.target, view.eye));
  const right = unit(cross([0, 0, 1], forward)); // 좌표가 왼손 좌표계(x 오른쪽·y 앞·z 위)라 위 × 보는 쪽 = 오른쪽
  const [c, s] = cosSin(view.fov / 2);
  return { right, up: cross(forward, right), forward, t: c / s };
}

/** 월드의 점 (x, y, z) 이 화면(view px)의 어디에 보이는가. k: 그 깊이에서 월드 1 이 화면 몇 px 인가. 눈 뒤면 undefined */
export function projectPoint(view: View3d, size: { width: number; height: number }, x: number, y: number, z: number): { x: number; y: number; k: number } | undefined {
  const a = viewAxes(view), v = sub([x, y, z], view.eye);
  const depth = dot(v, a.forward);
  if (depth <= 0) return undefined;
  const k = ((a.t / depth) * size.height) / 2;
  return { x: size.width / 2 + dot(v, a.right) * k + (view.shift?.x ?? 0), y: size.height / 2 - dot(v, a.up) * k + (view.shift?.y ?? 0), k };
}
