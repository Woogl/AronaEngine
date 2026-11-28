// UI 장치: 버튼 포커스 이동과 고르기 (빌트인 시스템 focus). 버튼·글자는 엔티티다 (빌트인 컴포넌트 button·label), 그리기는 draw.ts.
import { core, fieldCol } from "./ecs.ts";
import { either, arr, emits, opt, ref, system } from "./params.ts";
import type { Ctx, SystemRegistry } from "./types.ts";

/** 방향 액션 이름 → 방향 (inputMove 와 같은 액션 이름) */
const DIRS: [string, number, number][] = [
  ["left", -1, 0],
  ["right", 1, 0],
  ["up", 0, -1],
  ["down", 0, 1],
];

interface Button {
  id: number;
  x: number;
  y: number;
  w: number;
  h: number;
  focused: boolean;
  /** 고르면 할 일 (button 의 goto·push·pop·emit) */
  goto: string;
  push: string;
  pop: boolean;
  emit: string;
}

const asList = (v: unknown): unknown[] => (Array.isArray(v) ? v : [v]);

function buttons(ctx: Ctx): Button[] {
  return ctx.rows("button").map(({ t, row }) => {
    const c = core(t);
    const text = (f: string) => String(fieldCol(t, `button.${f}`)?.[row] ?? "");
    return { id: t.ids[row], x: c.x[row], y: c.y[row], w: c.w[row], h: c.h[row], focused: fieldCol(t, "button.focused")?.[row] === true, goto: text("goto"), push: text("push"), pop: fieldCol(t, "button.pop")?.[row] === true, emit: text("emit") };
  });
}

/** from 에서 (dx, dy) 쪽으로 가장 가까운 버튼: 그 방향으로 떨어진 거리(가운데끼리)가 옆으로 벗어난 거리보다 크거나 같은 것 중, 거리 + 옆으로 벗어난 만큼이 가장 작은 것 (같으면 번호가 작은 것) */
function nextIn(list: Button[], from: Button, dx: number, dy: number): Button | undefined {
  let best: Button | undefined, bestCost = Infinity;
  for (const b of list) {
    if (b.id === from.id) continue;
    const along = (b.x - from.x) * dx + (b.y - from.y) * dy;
    // 옆으로 벗어난 거리는 상대 버튼의 변까지 잰다 (넓은 버튼은 그 폭 어디서든 바로 위·아래다)
    const side = Math.max(0, Math.abs((b.x - from.x) * dy) - (b.w / 2) * Math.abs(dy)) + Math.max(0, Math.abs((b.y - from.y) * dx) - (b.h / 2) * Math.abs(dx));
    if (along <= 0 || side > along) continue;
    const cost = along + side;
    if (cost < bestCost) (best = b), (bestCost = cost);
  }
  return best;
}

export const uiSystems: SystemRegistry = {
  focus: system(
    { confirm: either(ref("action"), arr(ref("action"))), event: emits(), tap: opt(ref("action")), moveEvent: opt(emits()) },
    "button 컴포넌트 엔티티(버튼) 중 하나에 포커스를 둔다 (button.focused, 화면에 테두리). 방향 액션 left/right/up/down 을 새로 누르면 그쪽으로 가장 가까운 버튼으로 옮기고(moveEvent), " +
      "confirm 을 새로 누르면 event(a=포커스된 버튼). tap(마우스·터치에만 매핑한 액션, confirm 과 달라야 한다. game.json 에 pointer: true 필요)을 새로 누른 자리가 버튼 안이면 그 버튼으로 옮기고 바로 event. " +
      "포커스가 없으면 번호가 가장 작은 버튼에 둔다 (focused: true 를 주면 그 버튼부터). 고른 버튼의 할 일도 여기서 한다: button.emit 이벤트(a=버튼)를 내고, button.goto 씬으로 가거나 button.push 씬을 올리거나 button.pop 이면 이 화면을 내린다. " +
      "게임만의 일(설정 바꾸기 등)은 버튼에 emit 을 적고 게임 시스템이 그 이벤트를 읽는다",
    (ctx, p) => {
      const list = buttons(ctx);
      if (!list.length) return;
      let now = list.find((b) => b.focused) ?? list[0];
      let to = now;
      let chosen = false;
      const pt = p.tap !== undefined && ctx.pressed.has(p.tap) ? ctx.pointer : undefined;
      const hit = pt && list.find((b) => Math.abs(pt.x - b.x) * 2 <= b.w && Math.abs(pt.y - b.y) * 2 <= b.h);
      if (hit) (to = hit), (chosen = true);
      else {
        for (const [action, dx, dy] of DIRS) if (ctx.pressed.has(action)) to = nextIn(list, to, dx, dy) ?? to;
        chosen = (typeof p.confirm === "string" ? [p.confirm] : p.confirm).some((a) => ctx.pressed.has(a));
      }
      // 포커스는 늘 하나: 옮긴 버튼만 켜고 나머지는 끈다 (처음이거나 여럿이 켜져 있던 것도 여기서 맞춘다)
      for (const b of list) if (b.focused !== (b.id === to.id)) ctx.setField(b.id, "button.focused", b.id === to.id);
      if (to.id !== now.id && p.moveEvent) ctx.emit(p.moveEvent, to.id);
      now = to;
      if (!chosen) return;
      ctx.emit(p.event, now.id);
      if (now.emit) ctx.emit(now.emit, now.id);
      if (now.goto) ctx.goto(now.goto);
      else if (now.push) ctx.push(now.push);
      else if (now.pop) ctx.pop();
    },
    {
      check: (p, def) =>
        p.tap === undefined ? undefined
        : !def.pointer ? 'tap 을 쓰려면 game.json 에 "pointer": true 가 필요하다'
        : asList(p.confirm).includes(p.tap) ? `tap 은 confirm 과 다른 액션이어야 한다 ("${p.tap}": 버튼 밖을 눌러도 포커스된 버튼이 골라진다)`
        : undefined,
    },
  ),
};
