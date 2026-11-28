// 카메라: 화면 크기, 따라갈 목표 위치, State 의 camera 를 매 틱 부드럽게 옮기기. sim 이 계산해 판정(화면 밖·포인터)과 화면이 같은 값을 쓴다.
import { core, type Table } from "./ecs.ts";
import type { GameDef, State, Vec } from "./types.ts";

/** 목표로 다가가는 빠르기 (초당). 한 틱에 남은 거리의 rate*dt/(1+rate*dt) 만큼 간다 (지수 함수 없이 결정론) */
const FOLLOW_RATE = 10;

export function viewSize(def: GameDef) {
  return def.view ?? { width: def.world.width, height: def.world.height };
}

/** 카메라 좌상단 월드 좌표(목표값). target(follow 대상) 중심 + 바라보는 쪽 lookahead, 월드 경계로 클램프. 대상이 없으면 (0,0) */
export function cameraAt(def: GameDef, target: { x: number; y: number; facing?: number } | undefined, view = viewSize(def)): Vec {
  if (!target || !def.camera) return { x: 0, y: 0 };
  const clamp = (n: number, max: number) => Math.max(0, Math.min(max, n));
  const look = (def.camera.lookahead ?? 0) * (target.facing ?? 0);
  return {
    x: clamp(target.x + look - view.width / 2, def.world.width - view.width),
    y: clamp(target.y - view.height / 2, def.world.height - view.height),
  };
}

/** camera.follow 컴포넌트를 가진 엔티티 중 번호가 가장 작은 것을 따라갈 목표 위치. def 는 씬이 적용된 정의 */
export function cameraTarget(def: GameDef, tables: readonly Table[]): Vec {
  const follow = def.camera?.follow;
  let best: { t: Table; row: number } | undefined;
  if (follow)
    for (const t of tables) {
      if (!t.ids.length || !t.components.includes(follow)) continue;
      if (!best || t.ids[0] < best.t.ids[best.row]) best = { t, row: 0 }; // 테이블 안은 번호 순
    }
  if (!best) return cameraAt(def, undefined);
  const c = core(best.t);
  return cameraAt(def, { x: c.x[best.row], y: c.y[best.row], facing: c.facing[best.row] ?? 0 });
}

/** 한 틱 동안 state.camera 를 목표로 부드럽게 옮긴다 (snap 이면 바로: 씬에 들어갈 때) */
export function followCamera(def: GameDef, state: Pick<State, "camera" | "ecs">, snap = false) {
  const target = cameraTarget(def, state.ecs.tables);
  if (snap) return void (state.camera = target);
  const k = FOLLOW_RATE / def.tickRate / (1 + FOLLOW_RATE / def.tickRate);
  state.camera = { x: state.camera.x + (target.x - state.camera.x) * k, y: state.camera.y + (target.y - state.camera.y) * k };
}
