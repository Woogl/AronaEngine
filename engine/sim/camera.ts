// 카메라: 화면 크기, 따라갈 목표 위치·배율, State 의 camera 를 매 틱 부드럽게 옮기기. sim 이 계산해 판정(화면 밖·포인터)과 화면이 같은 값을 쓴다.
import { core, numCol, type Table } from "./ecs.ts";
import { lightNow, type LightNow } from "./light.ts";
import { clamp, cosSin, isoProject } from "./math.ts";
import { terrainHeight } from "./terrain.ts";
import type { Camera, CameraDef, CameraRoom, GameDef, IsoDef, OrbitDef, State, Vars, Vec } from "./types.ts";
import { numVar } from "./vars.ts";

/** 엔티티를 가진 플레이어 번호: pawn.player (pawn 이 없으면 1번) */
const playerOf = (t: Table, r: number) => numCol(t, "pawn.player")?.[r] ?? 1;

/** 목표로 다가가는 빠르기 기본값 (초당, camera.speed). 한 틱에 남은 거리의 rate*dt/(1+rate*dt) 만큼 간다 (지수 함수 없이 결정론) */
const FOLLOW_RATE = 10;
/** 배율 범위 (변수 값이 0 이하·NaN·무한대여도 화면이 뒤집히거나 카메라가 NaN 이 되지 않게) */
const MIN_ZOOM = 0.1, MAX_ZOOM = 10;
/** 배율이 목표에 이만큼 가까워지면 목표값으로 맞춘다 (끝없이 다가가기만 하지 않고 정확히 1 로 돌아오게) */
const ZOOM_SNAP = 0.001;

export function viewSize(def: GameDef) {
  return def.view ?? { width: def.world.width, height: def.world.height };
}

/** 그리는 화면 (view px): 창 비율 aspect(가로/세로)에 맞춰 view 를 넓힌 크기와, 그 안에서 view 가 놓인 자리 (ox, oy).
 *  view.expand 가 없거나 aspect 를 모르면 view 그대로 (0, 0). 보이기만 한다: 시뮬레이션은 이 값을 모른다 */
export function screenFrame(def: GameDef, aspect?: number): { width: number; height: number; ox: number; oy: number } {
  const v = viewSize(def);
  if (!def.view?.expand || !aspect || !Number.isFinite(aspect) || aspect <= 0) return { width: v.width, height: v.height, ox: 0, oy: 0 };
  const width = Math.round(Math.max(v.width, v.height * aspect)), height = Math.round(Math.max(v.height, v.width / aspect));
  return { width, height, ox: Math.round((width - v.width) / 2), oy: Math.round((height - v.height) / 2) };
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

/** 유한한 수면 그대로, 아니면 d (NaN·무한대 변수가 카메라를 망가뜨리지 않게) */
const fin = (v: number, d: number) => (v - v === 0 ? v : d);

/** 숫자나 숫자 vars 이름인 카메라 값 */
const valueOf = (vars: Vars, v: number | string | undefined, d: number) => (typeof v === "string" ? numVar(vars, v, d) : (v ?? d));

/** 이번 틱 따라갈 컴포넌트: camera.focus 변수의 값(그 컴포넌트를 가진 엔티티가 있을 때)이나 camera.follow */
function targetComponent(cam: CameraDef, tables: readonly Table[], vars: Vars): string {
  const f = cam.focus ? vars[cam.focus] : undefined;
  if (typeof f === "string" && f && tables.some((t) => t.ids.length > 0 && t.components.includes(f))) return f;
  return cam.follow;
}

/** 카메라가 따라갈 수 있는 엔티티인가: 누구의 카메라도 아니면 (undefined) 모두, n번 플레이어 카메라면 pawn.player 가 n 인 것 (pawn 이 없으면 1번 것) */
type Owner = number | undefined;
const owns = (who: Owner, t: Table, r: number) => who === undefined || playerOf(t, r) === who;

/** comp 컴포넌트를 가진 (who 의) 엔티티 중 번호가 가장 작은 것 */
function first(comp: string, tables: readonly Table[], who: Owner): { t: Table; row: number } | undefined {
  let best: { t: Table; row: number } | undefined;
  for (const t of tables) {
    if (!t.ids.length || !t.components.includes(comp)) continue;
    const r = t.ids.findIndex((_, i) => owns(who, t, i)); // 테이블 안은 번호 순
    if (r >= 0 && (!best || t.ids[r] < best.t.ids[best.row])) best = { t, row: r };
  }
  return best;
}

/** 월드 스트리밍이 둘레를 올릴 엔티티들의 자리: camera.follow 컴포넌트를 가진 것 모두와, camera.focus 변수가 가리키는 것 모두 (연출로 다른 곳을 봐도 주인공 둘레는 남는다) */
export function followed(def: GameDef, state: Pick<State, "ecs" | "vars">): Vec[] {
  const cd = def.camera;
  if (!cd) return [];
  const tables = state.ecs.tables, focus = targetComponent(cd, tables, state.vars);
  const out: Vec[] = [];
  for (const t of tables) {
    if (!t.components.includes(cd.follow) && !t.components.includes(focus)) continue;
    const c = core(t);
    for (let r = 0; r < t.ids.length; r++) out.push({ x: c.x[r], y: c.y[r] });
  }
  return out;
}

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** 따라갈 엔티티들의 따라갈 점(중심 + 앞보기·아래 보기·offset)을 감싼 상자 box, 엔티티 중심만 감싼 상자의 가운데 at (방 고르기는 앞보기에 흔들리지 않게 at 으로),
 *  번호가 가장 작은 엔티티(주인공)의 따라갈 점 lead. 없으면 undefined */
function framed(cam: CameraDef, tables: readonly Table[], vars: Vars, who: Owner): { box: Box; at: Vec; lead: Vec } | undefined {
  const comp = targetComponent(cam, tables, vars);
  const look = cam.lookahead ?? 0, down = cam.lookdown ?? 0, ox = cam.offset?.x ?? 0, oy = cam.offset?.y ?? 0, iso = cam.iso;
  const plane = (x: number, y: number): Vec => (iso ? isoProject(iso, x, y) : { x, y }); // 카메라는 그리는 평면에 있다 (아이소면 투영한 자리)
  let box: Box | undefined, raw: Box | undefined, lead: { id: number; x: number; y: number } | undefined;
  const grow = (b: Box | undefined, x: number, y: number): Box => (b ? { x0: Math.min(b.x0, x), y0: Math.min(b.y0, y), x1: Math.max(b.x1, x), y1: Math.max(b.y1, y) } : { x0: x, y0: y, x1: x, y1: y });
  for (const t of tables) {
    if (!t.ids.length || !t.components.includes(comp)) continue;
    const c = core(t);
    for (let r = 0; r < t.ids.length; r++) {
      if (!owns(who, t, r)) continue;
      const p = plane(c.x[r] + look * (c.facing[r] ?? 0) + ox, c.y[r] + (c.vy[r] > 0 ? down : 0) + oy), q = plane(c.x[r], c.y[r]);
      raw = grow(raw, q.x, q.y);
      box = grow(box, p.x, p.y);
      if (!lead || t.ids[r] < lead.id) lead = { id: t.ids[r], x: p.x, y: p.y };
    }
  }
  return box && raw && lead && { box, at: { x: (raw.x0 + raw.x1) / 2, y: (raw.y0 + raw.y1) / 2 }, lead };
}

/** 카메라가 머물 방 번호: 지금 방(was)이 점 p 를 품으면 그 방 (겹친 곳에서 오가지 않게), 아니면 p 가 든 첫 방, 없으면 undefined (월드. NaN 은 어느 방에도 없다) */
function roomAt(def: GameDef, p: Vec, was: number | undefined): number | undefined {
  const rooms = def.camera?.rooms ?? [], has = (r: CameraRoom | undefined) => !!r && p.x >= r.x && p.x < r.x + r.width && p.y >= r.y && p.y < r.y + r.height;
  if (was !== undefined && has(rooms[was])) return was;
  const i = rooms.findIndex(has);
  return i < 0 ? undefined : i;
}

/** 방 번호의 범위 (없으면 월드. camera.iso 면 월드 네 꼭짓점을 투영한 상자, 방은 검증기가 막는다) */
function boundsOf(def: GameDef, room: number | undefined): Box {
  const r = room === undefined ? undefined : def.camera?.rooms?.[room], iso = def.camera?.iso;
  if (r) return { x0: r.x, y0: r.y, x1: r.x + r.width, y1: r.y + r.height };
  const { width: w, height: h } = def.world;
  if (!iso) return { x0: 0, y0: 0, x1: w, y1: h };
  return { x0: isoProject(iso, 0, h).x, y0: 0, x1: isoProject(iso, w, 0).x, y1: isoProject(iso, w, h).y };
}

/** 범위 [lo, hi] 안에 크기 size 의 화면 시작점 n 을 가둔다 (범위가 더 작으면 lo 에 붙이고, mid 면(아이소 평면은 왼쪽이 음수라) 가운데에) */
const clampIn = (n: number, lo: number, hi: number, size: number, mid = false) => (mid && hi - lo < size ? (lo + hi - size) / 2 : clamp(n, lo, Math.max(lo, hi - size)));

/** 목표 배율: camera.zoom 변수 값, fit 이면 상자가 화면 안쪽 margin 안에 들도록 더 작게 (minZoom 까지, 범위 bd 보다 넓게 보이지는 않게) */
function zoomTarget(def: GameDef, vars: Vars, box: Box | undefined, bd: Box): number {
  const cam = def.camera;
  const v = cam?.zoom ? numVar(vars, cam.zoom, 1) : 1;
  const z = v >= MIN_ZOOM ? Math.min(v, MAX_ZOOM) : MIN_ZOOM; // NaN 은 비교가 거짓이라 하한이 된다
  if (!cam?.fit || !box) return z;
  const view = viewSize(def), m = cam.fit.margin;
  const need = (inner: number, span: number) => (span > 0 ? inner / span : z);
  const fitZ = Math.min(need(view.width - 2 * m, box.x1 - box.x0), need(view.height - 2 * m, box.y1 - box.y0));
  const floor = Math.max(cam.fit.minZoom, view.width / (bd.x1 - bd.x0), view.height / (bd.y1 - bd.y0), MIN_ZOOM);
  return clamp(floor, fitZ, z);
}

/** 플레이어 n 이 보는 값: 전역 값에 그 플레이어의 값(players.vars) 중 전역에 없는 이름을 더한 것 (같은 이름이면 전역 값. 화면 글의 {이름}·카메라 변수가 이것을 읽는다) */
export function playerView(state: Pick<State, "vars" | "players">, n: number): Vars {
  const own = state.players[n - 1]?.vars;
  return own ? { ...own, ...state.vars } : state.vars;
}

/** n번 플레이어가 보는 State: 카메라는 그 플레이어의 것 (camera.perPlayer 씬, 아래에 깔린 씬도), vars 는 playerView. 그리기만 쓴다 (sim 은 늘 1번 카메라) */
export function seenBy<S extends Pick<State, "camera" | "vars" | "players" | "below">>(state: S, n: number): S {
  const pick = (c: Camera) => (n > 1 && c.players?.[n - 2]) || c;
  return { ...state, camera: pick(state.camera), below: state.below.map((b) => ({ ...b, camera: pick(b.camera) })), vars: playerView(state, n) };
}

/** 한 틱 동안 state.camera 를 목표(위치·배율)로 부드럽게 옮긴다 (snap 이면 바로: 씬에 들어갈 때). camera.perPlayer 면 플레이어마다 (2번부터는 state.camera.players, 제 엔티티가 없으면 1번과 같은 화면). def 는 씬이 적용된 정의 */
export function followCamera(def: GameDef, state: Pick<State, "camera" | "ecs" | "vars" | "players">, snap = false) {
  if (!def.camera?.perPlayer) return void (state.camera = moveCamera(def, state.camera, state.ecs.tables, state.vars, snap, undefined));
  const was = state.camera.players ?? [], tables = state.ecs.tables;
  const mine = moveCamera(def, state.camera, tables, playerView(state, 1), snap, 1);
  const rest = state.players.slice(1).map((_, i) => {
    const n = i + 2, from = was[i];
    // 따라갈 제 엔티티가 아직 없는 플레이어(참가 전)는 1번 화면을 본다. 처음 생긴 카메라는 바로 맞춘다
    if (!first(targetComponent(def.camera!, tables, playerView(state, n)), tables, n)) return { ...mine };
    return moveCamera(def, from ?? mine, tables, playerView(state, n), snap || !from, n);
  });
  state.camera = { ...mine, players: rest };
}

/** 카메라 하나를 한 틱 옮긴 새 값 (who: 그 카메라의 플레이어, 모두를 따라가면 undefined) */
function moveCamera(def: GameDef, cam: Camera, tables: Table[], vars: Vars, snap: boolean, who: Owner): Camera {
  const cd = def.camera;
  const speed = fin(valueOf(vars, cd?.speed, FOLLOW_RATE), FOLLOW_RATE), rate = speed > 0 ? speed : FOLLOW_RATE; // 0 이하·NaN 변수는 기본값 (카메라가 굳지 않게)
  const k = rate / def.tickRate / (1 + rate / def.tickRate);
  if (cd?.orbit) {
    // 3D 카메라: 바라보는 점이 따라가는 엔티티의 가운데로 다가간다 (없으면 월드 가운데 바닥). 화면 층(UI·HUD)은 움직이지 않는다
    const best = first(targetComponent(cd, tables, vars), tables, who);
    let to = { x: def.world.width / 2, y: def.world.height / 2, z: 0 };
    if (best) {
      const c = core(best.t), r = best.row;
      to = { x: c.x[r], y: c.y[r], z: (numCol(best.t, "height.z")?.[r] ?? 0) + (numCol(best.t, "height.tall")?.[r] ?? 0) / 2 };
    }
    const at = cam.look;
    const look = snap || !at ? to : { x: at.x + (to.x - at.x) * k, y: at.y + (to.y - at.y) * k, z: at.z + (to.z - at.z) * k };
    const avoid = cd.orbit.avoid;
    if (avoid === undefined) return { x: 0, y: 0, zoom: 1, look };
    // 벽 피하기: 바라보는 점에서 눈 쪽으로 가다 지형·avoid 상자에 닿으면 그 앞까지만 물러난다 (닿으면 바로 당기고, 트이면 따라가는 빠르기로 다시 물러난다)
    const { dir, dist } = orbitAim(cd.orbit, vars);
    const free = cameraReach(def, tables, look, dir, dist, avoid), was = cam.reach ?? dist;
    const reach = snap || free <= was ? free : was + (free - was) * k;
    return { x: 0, y: 0, zoom: 1, look, reach };
  }
  const f = cd ? framed(cd, tables, vars, who) : undefined;
  const box = f?.box, aim = box && { x: (box.x0 + box.x1) / 2, y: (box.y0 + box.y1) / 2 };
  const was = visibleSize(def, cam.zoom);
  const room = roomAt(def, f?.at ?? { x: Number.NaN, y: Number.NaN }, snap ? undefined : cam.room); // 방은 엔티티 중심으로 고른다 (대상이 없으면 월드)
  const bd = boundsOf(def, room), inRoom = room === undefined ? {} : { room };
  const zoomTo = zoomTarget(def, vars, box, bd);
  const eased = cam.zoom + (zoomTo - cam.zoom) * k;
  const zoom = snap || Math.abs(zoomTo - eased) < ZOOM_SNAP ? zoomTo : eased;
  const now = visibleSize(def, zoom);
  // 배율이 바뀌면 화면 가운데를 그대로 두고 커진다: 옛 화면의 가운데를 새 배율의 좌상단으로 옮긴 자리에서 목표로 다가간다
  const x = cam.x + (was.width - now.width) / 2, y = cam.y + (was.height - now.height) / 2;
  if (!aim) return snap ? { x: 0, y: 0, zoom, ...inRoom } : { x: x - x * k, y: y - y * k, zoom, ...inRoom }; // 대상이 없으면 (0,0) 으로
  // 데드존: 지금 화면 가운데에서 상자(화면 px → 월드 px) 밖으로 나간 만큼만 가운데를 옮긴다 (씬에 들어갈 때는 바로 대상에)
  let to = aim;
  if (cd?.deadzone && !snap) {
    const cx = x + now.width / 2, cy = y + now.height / 2;
    const hw = cd.deadzone.width / zoom / 2, hh = cd.deadzone.height / zoom / 2;
    to = { x: clamp(cx, aim.x - hw, aim.x + hw), y: clamp(cy, aim.y - hh, aim.y + hh) };
  }
  if (cd?.fit && f) {
    // 다 담지 못할 만큼 멀면 주인공(번호가 가장 작은 엔티티)은 화면 안쪽 margin 안에 둔다
    const m = cd.fit.margin / zoom, hw = Math.max(0, now.width / 2 - m), hh = Math.max(0, now.height / 2 - m);
    to = { x: clamp(to.x, f.lead.x - hw, f.lead.x + hw), y: clamp(to.y, f.lead.y - hh, f.lead.y + hh) };
  }
  const mid = !!cd?.iso, target = { x: clampIn(to.x - now.width / 2, bd.x0, bd.x1, now.width, mid), y: clampIn(to.y - now.height / 2, bd.y0, bd.y1, now.height, mid) };
  if (snap) return { ...target, zoom, ...inRoom };
  return { x: x + (target.x - x) * k, y: y + (target.y - y) * k, zoom, ...inRoom };
}

/** 3D 로 보는 눈: 눈 자리(eye)에서 바라보는 점(target)을 세로 시야각 fov 로 본다. 좌표는 x 오른쪽·y 앞·z 위 */
export interface View3d {
  eye: [number, number, number];
  target: [number, number, number];
  fov: number;
  light: LightNow & { points?: PointLight[] };
  /** 화면 흔들림: 그린 화면을 이만큼(화면 px) 옮긴다 */
  shift?: Vec;
}

/** 3D 점광원 (빌트인 glow 엔티티): 월드 자리 (x, y, z) 에서 반지름 r 까지 color 빛으로 둘레의 면을 밝힌다. strength: 세기 0..1 (look.alpha) */
export interface PointLight {
  x: number;
  y: number;
  z: number;
  r: number;
  color: string;
  strength: number;
}
/** 한 화면에 비추는 점광원 수의 한계 (바라보는 점에서 가까운 것부터). 렌더러의 uniform 크기와 같다 */
export const MAX_POINT_LIGHTS = 16;

const PITCH_DEFAULT = 35, YAW_DEFAULT = -90, FOV_DEFAULT = 40;
/** 내려다보는 각도 한계 (바로 위·수평 아래에서는 화면의 위쪽을 정할 수 없다) */
const PITCH_MIN = -89, PITCH_MAX = 89;
/** 시야각 한계 (0·180 도에서는 화면을 만들 수 없다: 변수 값이 넘으면 자른다) */
const FOV_MIN = 1, FOV_MAX = 179;

type V3 = [number, number, number];
/** orbit 카메라의 눈 방향(바라보는 점 → 눈, 길이 1)과 거리 (변수 값을 읽고 범위를 자른다) */
function orbitAim(o: OrbitDef, vars: Vars): { dir: V3; dist: number } {
  const pitch = clamp(fin(valueOf(vars, o.pitch, PITCH_DEFAULT), PITCH_DEFAULT), PITCH_MIN, PITCH_MAX);
  const [cy, sy] = cosSin(fin(valueOf(vars, o.yaw, YAW_DEFAULT), YAW_DEFAULT)), [cp, sp] = cosSin(pitch);
  return { dir: [-cy * cp, -sy * cp, sp], dist: Math.max(1, fin(valueOf(vars, o.distance, 1), 1)) };
}

/** 눈이 벽·땅에서 떨어질 거리 (월드 px): 막힌 곳 바로 앞에 서면 가까운 면이 화면을 가르므로 조금 앞에 선다 */
const AVOID_PAD = 12;

/** 바라보는 점 from 에서 dir 쪽으로 dist 까지 가는 동안 지형이나 avoid 컴포넌트 상자(collider × height)에 처음 닿는 거리 (안 닿으면 dist).
 *  눈은 벽·땅에서 AVOID_PAD 만큼 떨어진다. 바라보는 점이 그 여유보다 가까우면 여유를 그만큼 줄이고, 상자 안이면 그 상자는 무시한다 (상자 위에 선 엔티티) */
function cameraReach(def: GameDef, tables: Table[], from: { x: number; y: number; z: number }, dir: V3, dist: number, avoid: string): number {
  let best = dist;
  const o: V3 = [from.x, from.y, from.z];
  for (const t of tables) {
    if (!t.components.includes(avoid)) continue;
    const c = core(t), zs = numCol(t, "height.z"), talls = numCol(t, "height.tall");
    for (let r = 0; r < t.ids.length; r++) {
      const z0 = zs?.[r] ?? 0, z1 = z0 + (talls?.[r] ?? 0), hw = c.w[r] / 2, hh = c.h[r] / 2;
      // 바라보는 점에서 상자 겉면까지의 거리 (안이면 0): 여유는 그보다 크지 않게
      const gx = Math.max(0, Math.abs(o[0] - c.x[r]) - hw), gy = Math.max(0, Math.abs(o[1] - c.y[r]) - hh), gz = Math.max(0, z0 - o[2], o[2] - z1);
      const gap = Math.sqrt(gx * gx + gy * gy + gz * gz);
      if (gap <= 0) continue;
      const pad = Math.min(AVOID_PAD, gap * 0.5);
      const lo: V3 = [c.x[r] - hw - pad, c.y[r] - hh - pad, z0 - pad], hi: V3 = [c.x[r] + hw + pad, c.y[r] + hh + pad, z1 + pad];
      // 판 자르기: 세 축마다 상자 두 면 사이에 든 구간을 겹친다
      let near = 0, far = best;
      for (let a = 0; a < 3 && near <= far; a++) {
        if (Math.abs(dir[a]) < 1e-9) {
          if (o[a] < lo[a] || o[a] > hi[a]) far = -1;
          continue;
        }
        const t1 = (lo[a] - o[a]) / dir[a], t2 = (hi[a] - o[a]) / dir[a];
        near = Math.max(near, Math.min(t1, t2));
        far = Math.min(far, Math.max(t1, t2));
      }
      if (near <= far && near < best) best = near;
    }
  }
  const tr = def.terrain;
  if (tr) {
    // 땅: 눈이 땅 위 여유보다 낮아지는 첫 자리. 칸 1/4 걸음으로 찾고 그 사이는 반씩 좁힌다 (땅이 없는 칸은 지나간다)
    const h0 = terrainHeight(tr, o[0], o[1]);
    const pad = h0 === undefined ? AVOID_PAD : clamp(o[2] - h0, 0, AVOID_PAD);
    const under = (d: number) => {
      const h = terrainHeight(tr, o[0] + dir[0] * d, o[1] + dir[1] * d);
      return h !== undefined && o[2] + dir[2] * d < h + pad;
    };
    const stepLen = Math.max(1, tr.cell / 4);
    let clear = 0;
    for (let d = stepLen; clear < best; d += stepLen) {
      const at = Math.min(d, best);
      if (!under(at)) {
        clear = at;
        continue;
      }
      let hit = at;
      for (let i = 0; i < 10; i++) {
        const mid = (clear + hit) / 2;
        if (under(mid)) hit = mid;
        else clear = mid;
      }
      best = clear;
      break;
    }
  }
  return best;
}

/** camera.orbit 이 있는 씬의 눈: 바라보는 점(state.camera.look)에서 yaw 반대쪽으로 distance 만큼 물러나 pitch 만큼 내려다본다. orbit 이 없으면 undefined. def 는 씬이 적용된 정의 */
export function orbitView(def: GameDef, cam: Camera, vars: Vars): View3d | undefined {
  const o = def.camera?.orbit;
  if (!o) return undefined;
  const { dir, dist: far } = orbitAim(o, vars);
  const dist = Math.max(1, Math.min(far, cam.reach ?? far)); // avoid: 벽에 막히면 그 앞까지만 (state.camera.reach)
  const at = cam.look ?? { x: 0, y: 0, z: 0 };
  const target: [number, number, number] = [at.x, at.y, at.z];
  return {
    eye: [target[0] + dir[0] * dist, target[1] + dir[1] * dist, target[2] + dir[2] * dist],
    target,
    fov: clamp(fin(valueOf(vars, o.fov, FOV_DEFAULT), FOV_DEFAULT), FOV_MIN, FOV_MAX),
    light: lightNow(def, vars),
  };
}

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
