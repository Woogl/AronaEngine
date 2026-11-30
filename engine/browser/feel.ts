// 손맛 (game.json hitStop·vibrate): 이벤트가 나면 시뮬레이션을 잠깐 세우고(히트스톱) 휴대폰을 떨게 한다(진동). 브라우저 전용: 실시간 흐름만 바꾸고 틱·입력·리플레이는 그대로다.
import type { GameDef, GameEvent } from "../sim/types.ts";

export interface Feel {
  /** 한 틱의 이벤트를 본다 (now = 이 프레임 시각 ms). stop 이 거짓이면 진동만 (온라인 판은 둘이 같은 때 틱을 돌아야 한다) */
  onEvents(events: readonly GameEvent[], now: number, o: { stop: boolean; buzz: boolean }): void;
  /** 히트스톱 중인가: 이 동안은 틱을 돌리지 않고 흐른 시간을 쌓지 않는다 (입력은 그대로 모였다가 다음 틱에 들어간다) */
  frozen(now: number): boolean;
  clear(): void;
}

export function createFeel(def: GameDef): Feel | undefined {
  const stops = def.hitStop, buzzes = def.vibrate;
  if (!stops && !buzzes) return undefined;
  let until = 0, rest = 0, last = 0; // 멈춤이 끝나는 시각, 그 뒤 다음 멈춤을 받지 않는 시각, 마지막 멈춤 길이
  return {
    onEvents(events, now, o) {
      let stop = 0, buzz = 0;
      for (const e of events) {
        stop = Math.max(stop, stops?.[e.type] ?? 0);
        buzz = Math.max(buzz, buzzes?.[e.type] ?? 0);
      }
      // 연타가 게임을 느리게 하지 않게: 멈춘 만큼 다시 흐르기 전에는 새로 멈추지 않는다 (더 긴 멈춤, 예: 보스 막타는 받는다)
      if (o.stop && stop > 0 && (now >= rest || stop > last)) (until = now + stop), (rest = until + stop), (last = stop);
      // 진동은 기기가 지원할 때만 (iOS Safari·데스크톱은 없다. 사용자가 페이지를 누른 뒤에만 울린다)
      if (o.buzz && buzz > 0 && typeof navigator.vibrate === "function") navigator.vibrate(buzz);
    },
    frozen: (now) => now < until,
    clear: () => void (until = rest = last = 0),
  };
}
