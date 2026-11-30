// 마우스 커서: game.json cursor 로 고른 그림 (포인터 아래 엔티티가 over 의 컴포넌트를 가지면 그 그림). 브라우저가 화면 포인터 자리를 주면 draw.ts 가 맨 위에 그린다 (State 는 바꾸지 않는다).
import { listHidden } from "./list.ts";
import { core, numCol } from "./ecs.ts";
import type { CursorDef, State, Vec } from "./types.ts";

/** 월드 자리 pt 에서 보일 커서 그림 이름: over 를 적은 순서대로 보아 그 컴포넌트를 가진 (보이는) 엔티티의 충돌 상자 안이면 그 그림, 아니면 cursor.sprite */
export function cursorSprite(cursor: CursorDef, state: Pick<State, "ecs">, pt: Vec): string {
  const over = Object.entries(cursor.over ?? {});
  if (!over.length) return cursor.sprite;
  const tables = state.ecs.tables;
  const hidden = listHidden(tables); // 목록 상자 밖으로 넘어간 칸은 없는 것으로
  for (const [component, sprite] of over) {
    for (const t of tables) {
      if (!t.components.includes(component)) continue;
      const c = core(t), alpha = numCol(t, "look.alpha");
      for (let r = 0; r < t.ids.length; r++) {
        if ((alpha && alpha[r] <= 0) || hidden.has(t.ids[r])) continue;
        const dx = pt.x - c.x[r], dy = pt.y - c.y[r];
        const inside = c.shape[r] === "circle" ? dx * dx + dy * dy <= (c.w[r] * c.w[r]) / 4 : Math.abs(dx) * 2 <= c.w[r] && Math.abs(dy) * 2 <= c.h[r];
        if (inside) return sprite;
      }
    }
  }
  return cursor.sprite;
}
