// 화면 크기와 카메라 목표 위치 계산 (그리기와 시스템이 같은 값을 쓴다). 브라우저는 이 목표를 부드럽게 따라간다.
import type { GameDef, Vec } from "./types.ts";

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
