// 카메라: 화면 크기, 따라갈 목표 위치·배율, State 의 camera 를 매 틱 부드럽게 옮기기. sim 이 계산해 판정(화면 밖·포인터)과 화면이 같은 값을 쓴다.
import { core, type Table } from "./ecs.ts";
import type { Camera, GameDef, State, Vec } from "./types.ts";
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

/** 화면 좌표(view px) → 월드 좌표 */
export const screenToWorld = (cam: Camera, p: Vec): Vec => ({ x: cam.x + p.x / cam.zoom, y: cam.y + p.y / cam.zoom });

/** 카메라 좌상단 월드 좌표(목표값). target(follow 대상) 중심 + 바라보는 쪽 lookahead, 월드 경계로 클램프. 대상이 없으면 (0,0) */
function cameraAt(def: GameDef, target: { x: number; y: number; facing?: number } | undefined, zoom: number): Vec {
  if (!target || !def.camera) return { x: 0, y: 0 };
  const view = visibleSize(def, zoom);
  const clamp = (n: number, max: number) => Math.max(0, Math.min(max, n));
  const look = (def.camera.lookahead ?? 0) * (target.facing ?? 0);
  return {
    x: clamp(target.x + look - view.width / 2, def.world.width - view.width),
    y: clamp(target.y - view.height / 2, def.world.height - view.height),
  };
}

/** camera.follow 컴포넌트를 가진 엔티티 중 번호가 가장 작은 것을 따라갈 목표 위치. def 는 씬이 적용된 정의 */
function cameraTarget(def: GameDef, tables: readonly Table[], zoom: number): Vec {
  const follow = def.camera?.follow;
  let best: { t: Table; row: number } | undefined;
  if (follow)
    for (const t of tables) {
      if (!t.ids.length || !t.components.includes(follow)) continue;
      if (!best || t.ids[0] < best.t.ids[best.row]) best = { t, row: 0 }; // 테이블 안은 번호 순
    }
  if (!best) return cameraAt(def, undefined, zoom);
  const c = core(best.t);
  return cameraAt(def, { x: c.x[best.row], y: c.y[best.row], facing: c.facing[best.row] ?? 0 }, zoom);
}

/** 한 틱 동안 state.camera 를 목표(위치·배율)로 부드럽게 옮긴다 (snap 이면 바로: 씬에 들어갈 때). 배율 목표는 camera.zoom 변수 값 */
export function followCamera(def: GameDef, state: Pick<State, "camera" | "ecs" | "vars">, snap = false) {
  const k = FOLLOW_RATE / def.tickRate / (1 + FOLLOW_RATE / def.tickRate);
  const cam = state.camera;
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
