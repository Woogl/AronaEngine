// 목록 상자: list 컴포넌트 엔티티(상자)의 자식(parent.id)을 칸으로 늘어놓고 넘긴다 (빌트인 시스템 list), 상자 밖으로 넘어간 칸 찾기(listHidden: 그리기·탭이 건너뛴다).
import { core, fieldCol, numCol, type SystemTable } from "./ecs.ts";
import { opt, ref, system } from "./params.ts";
import type { Ctx, SystemRegistry } from "./types.ts";
import { clamp } from "./math.ts";

/** 방향 액션: 포커스를 옮기는 키 (focus 와 같은 이름). 이걸 누른 틱에 포커스된 칸이 보이게 넘긴다 */
const DIR_ACTIONS = ["left", "right", "up", "down"];

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
  /** 부모 번호 (parent.id, 없으면 undefined) */
  parent?: number;
  /** 목록 상자인가 (list 컴포넌트) */
  list: boolean;
}

/** 자식이나 목록이 있는 테이블의 엔티티 자리·부모 (번호 → 상자) */
function boxes(tables: readonly SystemTable[]): Map<number, Box> {
  const out = new Map<number, Box>();
  for (const t of tables) {
    const pid = numCol(t, "parent.id"), list = fieldCol(t, "list.cols") !== undefined;
    if (!pid && !list) continue;
    const c = core(t);
    for (let r = 0; r < t.ids.length; r++) out.set(t.ids[r], { x: c.x[r], y: c.y[r], w: c.w[r], h: c.h[r], parent: pid?.[r], list });
  }
  return out;
}

/** a 상자가 b 상자 안에 다 들어가나 */
const within = (a: Box, b: Box) => a.x - a.w / 2 >= b.x - b.w / 2 - 0.5 && a.x + a.w / 2 <= b.x + b.w / 2 + 0.5 && a.y - a.h / 2 >= b.y - b.h / 2 - 0.5 && a.y + a.h / 2 <= b.y + b.h / 2 + 0.5;

/**
 * 목록 상자 밖으로 넘어가 숨는 엔티티 번호: 목록의 칸(목록 상자의 자식) 중 상자 안에 다 들어오지 않는 것과 그 자손 모두.
 * 목록이 없으면 빈 집합. 그리기(draw.ts)·탭(focus)·UI 감사가 같은 규칙으로 쓴다
 */
export function listHidden(tables: readonly SystemTable[]): Set<number> {
  const hidden = new Set<number>();
  if (!tables.some((t) => t.ids.length && fieldCol(t, "list.cols") !== undefined)) return hidden; // 목록 없는 흔한 경우: 엔티티를 훑지 않는다
  const all = boxes(tables);
  const memo = new Map<number, boolean>();
  const hides = (id: number, depth: number): boolean => {
    const known = memo.get(id);
    if (known !== undefined) return known;
    const b = all.get(id), up = b?.parent === undefined ? undefined : all.get(b.parent);
    // 부모 고리가 돌면(잘못 고친 parent.id) 깊이로 끊는다
    const v = !!b && !!up && depth < 64 && ((up.list && !within(b, up)) || hides(b.parent!, depth + 1));
    memo.set(id, v);
    return v;
  };
  for (const id of all.keys()) if (hides(id, 0)) hidden.add(id);
  return hidden;
}

export const listSystems: SystemRegistry = {
  list: system(
    { scrollUp: opt(ref("action")), scrollDown: opt(ref("action")) },
    "list 컴포넌트 엔티티(목록 상자, collider 가 보이는 상자)의 자식(parent.id 가 상자 번호인 엔티티, 번호 순)을 cols 칸씩 줄지어 상자 왼쪽 위 pad 안쪽부터 gap 간격으로 놓는다 (칸 크기 = 자식 collider 중 가장 큰 것). " +
      "scrollUp·scrollDown 을 새로 누르면 한 줄씩 넘기고(list.scroll, 위쪽으로 밀린 px), 방향 액션을 누른 틱에는 포커스된(button.focused) 칸이 상자 안에 다 보이게 넘긴다. " +
      "상자 안에 다 들어오지 않는 칸과 그 자손은 그리지 않고 탭도 받지 않는다 (방향 키 포커스는 받는다). 칸은 여기서 자리를 정하므로 focus 뒤, followParent 앞에 둔다 (칸의 자식은 followParent 가 따라오게 한다)",
    (ctx: Ctx, p) => {
      const lists = ctx.rows("list");
      if (!lists.length) return;
      const kids = new Map<number, { t: SystemTable; row: number }[]>();
      for (const { t, row } of ctx.rows("parent")) {
        const pid = numCol(t, "parent.id")![row];
        if (!kids.has(pid)) kids.set(pid, []);
        kids.get(pid)!.push({ t, row });
      }
      const moved = DIR_ACTIONS.some((a) => ctx.pressed.has(a));
      for (const { t, row } of lists) {
        const items = (kids.get(t.ids[row]) ?? []).sort((a, b) => a.t.ids[a.row] - b.t.ids[b.row]);
        const num = (f: string) => numCol(t, `list.${f}`)![row];
        const lc = core(t), lx = lc.x[row], ly = lc.y[row], lw = lc.w[row], lh = lc.h[row];
        const cols = Math.max(1, Math.floor(num("cols"))), gap = num("gap"), pad = num("pad");
        let cw = 0, ch = 0;
        for (const { t: it, row: r } of items) (cw = Math.max(cw, core(it).w[r])), (ch = Math.max(ch, core(it).h[r]));
        const lines = Math.ceil(items.length / cols), step = ch + gap;
        const maxScroll = Math.max(0, pad * 2 + lines * ch + Math.max(0, lines - 1) * gap - lh);
        let scroll = num("scroll");
        if (p.scrollDown !== undefined && ctx.pressed.has(p.scrollDown)) scroll += step;
        if (p.scrollUp !== undefined && ctx.pressed.has(p.scrollUp)) scroll -= step;
        if (moved) {
          const k = items.findIndex(({ t: it, row: r }) => fieldCol(it, "button.focused")?.[r] === true);
          if (k >= 0) {
            const top = pad + Math.floor(k / cols) * step; // 그 칸 줄의 위 (넘기기 전, 상자 위에서)
            scroll = Math.min(Math.max(scroll, top + ch + pad - lh), top - pad);
          }
        }
        scroll = clamp(scroll, 0, maxScroll);
        if (scroll !== num("scroll")) numCol(t, "list.scroll")![row] = scroll;
        items.forEach(({ t: it, row: r }, k) => {
          const ox = -lw / 2 + pad + (k % cols) * (cw + gap) + cw / 2, oy = -lh / 2 + pad + Math.floor(k / cols) * step + ch / 2 - scroll;
          const ic = core(it);
          numCol(it, "parent.ox")![r] = ox;
          numCol(it, "parent.oy")![r] = oy;
          ic.x[r] = lx + ox;
          ic.y[r] = ly + oy;
        });
      }
    },
  ),
};
