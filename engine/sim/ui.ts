// UI 장치: 버튼 포커스 이동과 고르기 (빌트인 시스템 focus), UI 감사(uiProblems: 화면 밖·겹침·방향 키로 닿는지). 버튼·글자는 엔티티다 (빌트인 컴포넌트 button·label), 그리기는 draw.ts.
import { visibleSize } from "./camera.ts";
import { core, entities, fieldCol, numCol } from "./ecs.ts";
import { listHidden } from "./list.ts";
import { isoProject } from "./math.ts";
import { either, arr, emits, opt, ref, system } from "./params.ts";
import { numVar } from "./vars.ts";
import type { Ctx, GameDef, State, SystemRegistry } from "./types.ts";

/** 방향 액션 이름 → 방향 (inputMove 와 같은 액션 이름) */
const DIRS: [string, number, number][] = [
  ["left", -1, 0],
  ["right", 1, 0],
  ["up", 0, -1],
  ["down", 0, 1],
];

/** 버튼의 자리 (가운데 x·y, 크기 w·h) */
interface Box {
  id: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 슬라이더(slider 컴포넌트)의 값 범위 */
interface Slider {
  var: string;
  min: number;
  max: number;
  step: number;
  /** 누른 채 끄는 중 */
  held: boolean;
}

interface Button extends Box {
  focused: boolean;
  /** 슬라이더면 그 범위 (left/right 가 포커스를 옮기지 않고 값을 바꾼다) */
  slider?: Slider;
  /** 고르면 할 일 (button 의 goto·push·pop·emit) */
  goto: string;
  push: string;
  pop: boolean;
  emit: string;
  /** 포커스된 동안 설명 상자에 보일 글 */
  tip: string;
  /** 이 버튼이 기억하는 지난 틱의 포인터 자리 (-1 = 모름) */
  px: number;
  py: number;
}

/** 슬라이더 값 v 에서 가장 가까운 눈금 (min 에서 step 씩) */
const grid = (s: Slider, v: number) => s.min + Math.round((v - s.min) / s.step) * s.step;

/** v 에서 dx(-1·1) 쪽으로 바로 다음 눈금 (눈금 사이 값에서는 가까운 그쪽 눈금) */
const nextMark = (s: Slider, v: number, dx: number) => s.min + (dx > 0 ? Math.floor((v - s.min) / s.step) + 1 : Math.ceil((v - s.min) / s.step) - 1) * s.step;

const asList = (v: unknown): unknown[] => (Array.isArray(v) ? v : [v]);

function buttons(ctx: Ctx): Button[] {
  return ctx.rows("button").map(({ t, row }) => {
    const c = core(t);
    const text = (f: string) => String(fieldCol(t, `button.${f}`)?.[row] ?? "");
    const v = fieldCol(t, "slider.var")?.[row];
    // 변수 없는 슬라이더(키트 ui_slider 를 그대로 만든 것)는 그냥 버튼이다
    const num = (f: string) => numCol(t, `slider.${f}`)?.[row] ?? 0;
    const slider = typeof v === "string" && v !== "" && num("step") > 0 ? { var: v, min: num("min"), max: num("max"), step: num("step"), held: fieldCol(t, "slider.held")?.[row] === true } : undefined;
    return { slider, id: t.ids[row], x: c.x[row], y: c.y[row], w: c.w[row], h: c.h[row], focused: fieldCol(t, "button.focused")?.[row] === true, goto: text("goto"), push: text("push"), pop: fieldCol(t, "button.pop")?.[row] === true, emit: text("emit"), tip: text("tip"), px: numCol(t, "button.px")?.[row] ?? -1, py: numCol(t, "button.py")?.[row] ?? -1 };
  });
}

/** from 에서 (dx, dy) 쪽으로 가장 가까운 버튼: 그 방향으로 떨어진 거리(가운데끼리)가 옆으로 벗어난 거리보다 크거나 같은 것 중, 거리 + 옆으로 벗어난 만큼이 가장 작은 것 (같으면 번호가 작은 것) */
function nextIn<B extends Box>(list: B[], from: B, dx: number, dy: number): B | undefined {
  let best: B | undefined, bestCost = Infinity;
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

/**
 * UI 감사 (계약 테스트가 부른다): 지금 화면의 버튼(button 컴포넌트 엔티티)이 화면 안에 다 들어오는지, 서로 겹치지 않는지,
 * 처음 포커스에서 방향 액션(focus 와 같은 규칙)만으로 모든 버튼에 닿는지 본다. 문제마다 한 줄, 없으면 빈 배열.
 * def 는 게임 정의 (씬을 적용하기 전): 렌더러처럼 화면 크기를 게임 정의로 잰다
 */
export function uiProblems(state: State, def: GameDef): string[] {
  const iso = (def.scenes?.[state.scene]?.camera ?? def.camera)?.iso; // 아이소 씬은 투영한 자리가 화면 자리 (씬의 camera 는 통째로 덮어쓴다)
  const list = entities(state)
    .filter((e) => "button" in e.components)
    .map((e) => ({ ...(iso ? isoProject(iso, e.pos.x, e.pos.y) : e.pos), id: e.id, w: e.collider.w, h: e.collider.h, focused: e.components.button.focused === true, slider: "slider" in e.components, name: `버튼 ${e.id}(${String(e.components.label?.text ?? e.prefab)})` }));
  if (!list.length) return [];
  const where = `씬 ${state.scene || "(없음)"}`;
  const out: string[] = [];
  const clipped = listHidden(state.ecs.tables); // 목록 상자 밖으로 넘긴 칸은 화면 밖·겹침을 보지 않는다 (넘기면 들어온다)
  const { x: cx, y: cy, zoom } = state.camera;
  const { width: vw, height: vh } = visibleSize(def, zoom);
  for (const b of list) {
    if (clipped.has(b.id)) continue;
    if (b.x - b.w / 2 < cx || b.y - b.h / 2 < cy || b.x + b.w / 2 > cx + vw || b.y + b.h / 2 > cy + vh) out.push(`${where}: ${b.name} 이 화면(${vw}×${vh}) 밖으로 나간다`);
  }
  for (let i = 0; i < list.length; i++)
    for (let j = i + 1; j < list.length; j++) {
      const [a, b] = [list[i], list[j]];
      if (clipped.has(a.id) || clipped.has(b.id)) continue;
      if (Math.abs(a.x - b.x) * 2 < a.w + b.w && Math.abs(a.y - b.y) * 2 < a.h + b.h) out.push(`${where}: ${a.name} 과 ${b.name} 이 겹친다`);
    }
  const start = list.find((b) => b.focused) ?? list[0];
  const seen = new Set([start.id]);
  for (const queue = [start]; queue.length; ) {
    const from = queue.shift()!;
    for (const [, dx, dy] of DIRS) {
      if (from.slider && dx !== 0) continue; // 슬라이더에서 left/right 는 값을 바꾼다
      const to = nextIn(list, from, dx, dy);
      if (to && !seen.has(to.id)) seen.add(to.id), queue.push(to);
    }
  }
  for (const b of list) if (!seen.has(b.id)) out.push(`${where}: ${b.name} 에 방향 키로 닿지 않는다 (처음 포커스 ${start.name} 에서)`);
  return out;
}

/** 설명 상자(tooltip 컴포넌트): 포커스된 버튼의 tip 을 쓰고 그 버튼 옆(오른쪽, 안 되면 왼쪽)에, 옆에 자리가 없으면 아래(안 되면 위)에 화면 안으로 맞춰 놓는다. tip 이 없으면 숨긴다 */
function showTip(ctx: Ctx, b: Button) {
  const boxes = ctx.rows("tooltip");
  if (!boxes.length) return;
  const { width: vw, height: vh } = visibleSize(ctx.def, ctx.game.camera.zoom);
  const { x: cx, y: cy } = ctx.game.camera;
  for (const { t, row } of boxes) {
    const c = core(t), w = c.w[row], h = c.h[row];
    // 오른쪽 → 왼쪽 (세로 메뉴의 이웃 버튼을 가리지 않게) → 아래 → 위. 세로는 화면 안으로 맞춘다
    const right = b.x + b.w / 2 + TIP_GAP + w / 2, left = b.x - b.w / 2 - TIP_GAP - w / 2, below = b.y + b.h / 2 + TIP_GAP + h / 2;
    const side = right + w / 2 <= cx + vw ? right : left - w / 2 >= cx ? left : undefined;
    if (side !== undefined) (c.x[row] = side), (c.y[row] = Math.min(Math.max(b.y, cy + h / 2), cy + vh - h / 2));
    else (c.x[row] = Math.min(Math.max(b.x, cx + w / 2), cx + vw - w / 2)), (c.y[row] = below + h / 2 <= cy + vh ? below : b.y - b.h / 2 - TIP_GAP - h / 2);
    const id = t.ids[row];
    if (fieldCol(t, "label.text")?.[row] !== b.tip) ctx.setField(id, "label.text", b.tip);
    const alpha = b.tip === "" ? 0 : 1;
    if (numCol(t, "look.alpha")?.[row] !== alpha) ctx.setField(id, "look.alpha", alpha);
  }
}

/** 설명 상자와 버튼 사이 (px) */
const TIP_GAP = 6;

export const uiSystems: SystemRegistry = {
  focus: system(
    { confirm: either(ref("action"), arr(ref("action"))), event: emits(), tap: opt(ref("action")), moveEvent: opt(emits()) },
    "button 컴포넌트 엔티티(버튼) 중 하나에 포커스를 둔다 (button.focused, 화면에 테두리). 방향 액션 left/right/up/down 을 새로 누르면 그쪽으로 가장 가까운 버튼으로 옮기고(moveEvent), " +
      "confirm 을 새로 누르면 event(a=포커스된 버튼). tap(마우스·터치에만 매핑한 액션, confirm 과 달라야 한다. game.json 에 pointer: true 필요)을 새로 누른 자리가 버튼 안이면 그 버튼으로 옮기고 바로 event. " +
      "tap 이 있으면 포인터가 새로 올라선 버튼으로도 옮긴다(hover). 포커스된 버튼의 tip 은 설명 상자(tooltip 컴포넌트, 키트 ui_tip)에 보인다. " +
      "포커스가 없으면 번호가 가장 작은 버튼에 둔다 (focused: true 를 주면 그 버튼부터). 고른 버튼의 할 일(button.emit 이벤트 a=버튼·goto·push·pop)도 여기서 한다. " +
      "slider 가 붙은 버튼은 고르지 않는다 (confirm·tap 에 event 없음): 포커스된 동안 left/right 가 포커스를 옮기는 대신 그 변수를 step 씩 바꾸고, tap 으로 누르거나 누른 채 끌면 그 자리의 값이 된다 (tap 이 없으면 키로만). 값이 바뀔 때마다 button.emit",
    (ctx, p) => {
      const list = buttons(ctx);
      if (!list.length) return;
      let now = list.find((b) => b.focused) ?? list[0];
      let to = now;
      let chosen = false;
      const inside = (b: Button, pt: { x: number; y: number }) => Math.abs(pt.x - b.x) * 2 <= b.w && Math.abs(pt.y - b.y) * 2 <= b.h;
      const pt = p.tap !== undefined && ctx.pressed.has(p.tap) ? ctx.pointer : undefined;
      // 포인터 (tap 이 있을 때만: 마우스·터치 게임). 목록 상자 밖으로 넘어가 안 보이는 칸은 누르지도 올라서지도 못한다
      const at = p.tap !== undefined ? ctx.pointer : undefined;
      const clipped = at ? listHidden([...ctx.tables("parent"), ...ctx.tables("list")]) : undefined;
      const under = at && list.find((b) => !clipped?.has(b.id) && inside(b, at));
      const hit = pt && under;
      // 올라서기(hover): 포인터가 움직인 틱에만 그 아래 버튼으로 포커스를 옮긴다. 멈춘 포인터 아래로 버튼이 새로 생기거나 넘어와도(씬 시작·목록 넘기기) 키 포커스를 빼앗지 않고,
      // 누른 채 끄는 동안(슬라이더 끌기·터치)은 옮기지 않는다. 지난 자리는 버튼마다 기억한다 (새로 생긴 버튼은 모른다: 아는 버튼이 하나도 없으면 움직였다고 보지 않는다)
      const seen = list.find((b) => b.px >= 0);
      const moved = !!at && !!seen && (at.x !== seen.px || at.y !== seen.py);
      if (moved && under && p.tap !== undefined && !ctx.input.has(p.tap)) to = under;
      if (at) for (const b of list) if (b.px !== at.x || b.py !== at.y) (ctx.setField(b.id, "button.px", at.x), ctx.setField(b.id, "button.py", at.y));
      let value: number | undefined; // 슬라이더의 새 값
      if (hit) (to = hit), (chosen = !hit.slider);
      else {
        for (const [action, dx, dy] of DIRS) {
          if (!ctx.pressed.has(action)) continue;
          if (to.slider && dx !== 0) value = nextMark(to.slider, numVar(ctx.game.vars, to.slider.var), dx);
          else to = nextIn(list, to, dx, dy) ?? to;
        }
        chosen = !to.slider && (typeof p.confirm === "string" ? [p.confirm] : p.confirm).some((a) => ctx.pressed.has(a));
      }
      // 슬라이더를 누르면 잡고(slider.held), 떼기 전까지는 포인터가 상자 밖으로 나가도 그 x 자리의 값을 따라간다
      const drag = p.tap !== undefined && ctx.input.has(p.tap) ? ctx.pointer : undefined;
      for (const b of list) {
        if (!b.slider) continue;
        const held = drag !== undefined && (b === hit || (b.slider.held && b.id === to.id));
        if (held !== b.slider.held) ctx.setField(b.id, "slider.held", held);
        if (held) value = grid(b.slider, b.slider.min + ((drag.x - (b.x - b.w / 2)) / b.w) * (b.slider.max - b.slider.min));
      }
      if (to.slider && value !== undefined) {
        const s = to.slider, next = Math.min(s.max, Math.max(s.min, value));
        if (next !== numVar(ctx.game.vars, s.var)) {
          ctx.game.vars[s.var] = next;
          if (to.emit) ctx.emit(to.emit, to.id);
        }
      }
      // 포커스는 늘 하나: 옮긴 버튼만 켜고 나머지는 끈다 (처음이거나 여럿이 켜져 있던 것도 여기서 맞춘다)
      for (const b of list) if (b.focused !== (b.id === to.id)) ctx.setField(b.id, "button.focused", b.id === to.id);
      if (to.id !== now.id && p.moveEvent) ctx.emit(p.moveEvent, to.id);
      showTip(ctx, to);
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
        : !def.pointer ? 'tap 을 쓰려면 game.json(또는 이 씬)에 "pointer": true 가 필요하다'
        : asList(p.confirm).includes(p.tap) ? `tap 은 confirm 과 다른 액션이어야 한다 ("${p.tap}": 버튼 밖을 눌러도 포커스된 버튼이 골라진다)`
        : undefined,
    },
  ),
};
