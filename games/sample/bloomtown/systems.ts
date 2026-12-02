// 블룸타운 전용 시스템 (게임 규칙): 칸 지도 깔기, 카메라 옮기기, 미션(목표·보상·도구 열기·승리)과 미션 목록, 도구로 길·구역·건물 놓기, 달마다 도시 시뮬레이션(연결·전기·오염·땅값·수요·성장·예산), 칸 모습 고르기(길 이음·층 쌓기·보기 모드).
// 게임 로직은 위에서 본 바닥 칸(col, row)으로만 한다. 마름모로 그리고 층을 들어 올리는 일은 엔진(camera.iso·height.z)이 한다.
import { core, fieldCol, numCol } from "../../../engine/sim/ecs.ts";
import { clamp, isoProject } from "../../../engine/sim/math.ts";
import { arr, dict, emits, num, obj, opt, pair, ref, str, system } from "../../../engine/sim/params.ts";
import type { Ctx, SystemRegistry } from "../../../engine/sim/types.ts";
import { C, F, V, vars } from "./components.gen.ts";

/** 이웃 네 칸: 바닥 −x(화면 왼쪽 위), −y(오른쪽 위), +y(왼쪽 아래), +x(오른쪽 아래). 비트는 길 그림 표(with.roads)의 자리 */
const SIDES = [
  { dc: -1, dr: 0, bit: 1 },
  { dc: 0, dr: -1, bit: 2 },
  { dc: 0, dr: 1, bit: 4 },
  { dc: 1, dr: 0, bit: 8 },
] as const;

/** 공공 건물 (구역이 아닌 지은 것) */
const SERVICES = ["power", "school", "police", "hall"];
/** 길처럼 차가 다니는 칸 */
const isWay = (kind: string) => kind === "road" || kind === "bridge";

/** 칸 하나의 값 (cell 컴포넌트를 한 번에 읽은 것) */
interface Cell {
  id: number;
  kind: string;
  zone: string;
  level: number;
  style: number;
  value: number;
  pollution: number;
  powered: boolean;
  linked: boolean;
  stack: string;
}

/** 지금 판의 칸 지도 (cols × rows, 바닥이 없는 칸은 undefined) */
interface Grid {
  cols: number;
  rows: number;
  size: number;
  cells: (Cell | undefined)[];
}

function readGrid(ctx: Ctx, cols: number, rows: number, size: number): Grid {
  const g: Grid = { cols, rows, size, cells: new Array<Cell | undefined>(cols * rows).fill(undefined) };
  for (const t of ctx.tables(C.cell)) {
    const col = numCol(t, F.cell.col), row = numCol(t, F.cell.row), kind = fieldCol(t, F.cell.kind), zone = fieldCol(t, F.cell.zone);
    const level = numCol(t, F.cell.level), style = numCol(t, F.cell.style), value = numCol(t, F.cell.value), pol = numCol(t, F.cell.pollution);
    const powered = fieldCol(t, F.cell.powered), linked = fieldCol(t, F.cell.linked), stack = fieldCol(t, F.cell.stack);
    if (!col || !row) continue;
    for (let r = 0; r < t.ids.length; r++) {
      if (!ctx.alive(t.ids[r])) continue;
      g.cells[row[r] * cols + col[r]] = {
        id: t.ids[r],
        kind: String(kind?.[r] ?? ""),
        zone: String(zone?.[r] ?? ""),
        level: level?.[r] ?? 0,
        style: style?.[r] ?? 0,
        value: value?.[r] ?? 0,
        pollution: pol?.[r] ?? 0,
        powered: powered?.[r] === true,
        linked: linked?.[r] === true,
        stack: String(stack?.[r] ?? ""),
      };
    }
  }
  return g;
}

const inside = (g: Grid, c: number, r: number) => c >= 0 && r >= 0 && c < g.cols && r < g.rows;
const at = (g: Grid, c: number, r: number) => (inside(g, c, r) ? g.cells[r * g.cols + c] : undefined);
const centerOf = (g: Grid, c: number, r: number) => ({ x: c * g.size + g.size / 2, y: r * g.size + g.size / 2 });
/** 칸 (c, r) 둘레 radius 칸 안(체비쇼프 거리)의 칸들 */
function around(g: Grid, c: number, r: number, radius: number, each: (cell: Cell, d: number, i: number) => void) {
  for (let dr = -radius; dr <= radius; dr++)
    for (let dc = -radius; dc <= radius; dc++) {
      const cell = at(g, c + dc, r + dr);
      if (cell) each(cell, Math.max(Math.abs(dc), Math.abs(dr)), (r + dr) * g.cols + c + dc);
    }
}
/** 칸마다 정해진 무늬 번호 (그림 고르기용, 난수 없이 늘 같다) */
const hash = (c: number, r: number) => ((c * 73856093) ^ (r * 19349663)) >>> 0;
const pick = <T>(list: readonly T[], n: number): T => list[n % list.length];

/** 구역을 다시 칠하거나 건물을 허물어 칸을 바꾼다 (층·모습은 dressCity 가 맞춘다) */
function setCell(ctx: Ctx, id: number, kind: string, zone = "", level = 0) {
  ctx.setField(id, F.cell.kind, kind);
  ctx.setField(id, F.cell.zone, zone);
  ctx.setField(id, F.cell.level, level);
}

const gridShape = { cols: num("칸 지도 가로 칸 수"), rows: num("세로 칸 수"), size: num("칸 하나의 바닥 크기 (camera.iso.cell 과 같게)") };

const setupCity = system(
  {
    ...gridShape,
    map: arr(str(), "칸 지도: 한 줄에 한 행, 글자는 legend 의 키"),
    legend: dict(obj({ kind: str("grass·water·road·bridge·zone·park·power·school·police·hall"), zone: opt(str("구역 R·C·I (kind zone)")), level: opt(num("처음 층 수 (구역)")) })),
    eyeAt: pair(num(), "카메라 눈을 둘 칸 [col, row]"),
    eye: ref("prefab", "카메라 눈 프리팹"),
    styles: num("칸마다 건물 모양 번호 cell.style 을 0 ~ styles−1 중 무작위로"),
  },
  "씬 첫 틱에 map 대로 칸마다 바닥(ground 프리팹, cell 컴포넌트)을 만들고 카메라 눈을 둔다",
  (ctx, p) => {
    if (ctx.game.sceneTick !== 0) return;
    p.map.forEach((line, r) => {
      for (let c = 0; c < p.cols; c++) {
        const lg = p.legend[line[c] ?? " "];
        if (!lg) continue;
        const g = ctx.spawn("ground", { pos: { x: c * p.size + p.size / 2, y: r * p.size + p.size / 2 } });
        ctx.setField(g, F.cell.col, c), ctx.setField(g, F.cell.row, r);
        setCell(ctx, g, lg.kind, lg.zone ?? "", lg.level ?? (lg.kind === "zone" ? 0 : 1));
        ctx.setField(g, F.cell.style, ctx.rng.int(0, p.styles - 1));
      }
    });
    ctx.spawn(p.eye, { pos: { x: p.eyeAt[0] * p.size + p.size / 2, y: p.eyeAt[1] * p.size + p.size / 2 } });
    vars(ctx.game)[V.dirty] = true;
  },
);

const panCamera = system(
  { speed: num("화면 방향 키로 카메라 눈을 옮기는 빠르기 (바닥 px/s)"), zoom: pair(num(), "배율 [가장 작게, 가장 크게]"), zoomStep: num("확대·축소 한 번의 배율 차이"), zoomIn: ref("action"), zoomOut: ref("action") },
  "방향 액션으로 카메라 눈(eye)을 화면의 위·아래·왼쪽·오른쪽으로 옮기고 (바닥 좌표로는 대각선), 확대·축소 액션으로 camZoom 을 바꾼다",
  (ctx, p) => {
    const sx = (ctx.input.has("right") ? 1 : 0) - (ctx.input.has("left") ? 1 : 0);
    const sy = (ctx.input.has("down") ? 1 : 0) - (ctx.input.has("up") ? 1 : 0);
    // 화면 오른쪽 = 바닥 (+1, −1), 화면 아래 = 바닥 (+1, +1). 화면에서 같은 빠르기로 보이게 세로는 tileW/tileH 만큼 더 간다
    const iso = ctx.def.camera?.iso, k = iso ? iso.tileW / iso.tileH : 1;
    const v = vars(ctx.game), step = (p.speed * ctx.dt) / 2 / v[V.camZoom];
    for (const t of ctx.tables(C.eye)) {
      const c = core(t);
      for (let r = 0; r < t.ids.length; r++) {
        c.x[r] = clamp(c.x[r] + (sx + sy * k) * step, 0, ctx.def.world.width);
        c.y[r] = clamp(c.y[r] + (-sx + sy * k) * step, 0, ctx.def.world.height);
      }
    }
    if (ctx.pressed.has(p.zoomIn)) v[V.camZoom] = Math.min(p.zoom[1], Math.round((v[V.camZoom] + p.zoomStep) * 100) / 100);
    if (ctx.pressed.has(p.zoomOut)) v[V.camZoom] = Math.max(p.zoom[0], Math.round((v[V.camZoom] - p.zoomStep) * 100) / 100);
  },
);

/** 잠긴 도구 액션들 (vars.locked: 앞뒤·사이가 빈칸인 글) 에 이 액션이 있는가 */
const isLocked = (locked: string, action: string) => locked.includes(` ${action} `);

const missionShape = obj({
  title: str("미션 이름"),
  hint: str("할 일 설명 (HUD)"),
  count: str("진행 막대 앞에 보일 셀 것 이름"),
  stat: ref("var", "이 숫자 변수가 goal 이상이 되면 마친다"),
  goal: num(),
  reward: num("마치면 받는 돈 ($)"),
  unlock: opt(arr(ref("action"), "마치기 전까지 잠긴 도구 (useTools.keys 의 액션)")),
  news: opt(str("마칠 때 보상 뒤에 알릴 말 (열린 도구 등)")),
});

/** 미션 목록 화면에 넘기는 한 줄: "상태 글" (상태 done·now·later) */
const logLine = (state: string, text: string) => `${state} ${text}`;

const runMissions = system(
  {
    ...gridShape,
    missions: arr(missionShape, "차례로 하는 미션 (한 번에 하나, 마지막 미션을 마치면 이긴다)"),
    tallHome: num("높은 집으로 셀 주거 층 수 (vars.tallHomes)"),
    tallShop: num("높은 상가로 셀 상업 층 수 (vars.tallShops)"),
    showTicks: num("새 미션을 보여 준 뒤 마칠 수 있기까지의 틱 (이미 된 미션도 하나씩 보이게)"),
    every: num("칸을 다시 세는 틱 간격"),
    msgTicks: num("마친 알림을 보여 주는 틱"),
    done: emits("미션을 마쳤을 때 (a = 마친 미션 번호, 0부터)"),
  },
  "칸을 세어 미션이 보는 수(vars.roads·homeZones·litHomes·parkHomes·tallHomes·tallShops·halls)를 쓰고, 지금 미션(vars.mission)의 stat 이 goal 이 되면 보상을 주고 다음 미션으로 넘긴다. 아직 안 마친 미션의 unlock 도구는 vars.locked 에 둔다 (useTools 가 막는다). 마지막 미션을 마치고 그 화면을 한 번 그린 뒤 이긴다. 미션 목록 화면에 쓸 줄들은 vars.missionLog",
  (ctx, p) => {
    const v = vars(ctx.game);
    if (ctx.game.sceneTick % p.every === 0) {
      const g = readGrid(ctx, p.cols, p.rows, p.size);
      let roads = 0, homeZones = 0, litHomes = 0, parkHomes = 0, tallHomes = 0, tallShops = 0, halls = 0;
      g.cells.forEach((cell, i) => {
        if (!cell) return;
        const c = i % g.cols, r = (i - c) / g.cols;
        if (isWay(cell.kind)) roads += 1;
        else if (cell.kind === "hall") halls += 1;
        else if (cell.kind === "park") {
          let home = false;
          around(g, c, r, 1, (o) => (o.kind === "zone" && o.zone === "R" && o.level > 0 ? (home = true) : 0));
          if (home) parkHomes += 1;
        } else if (cell.kind === "zone" && cell.zone === "R") {
          if (SIDES.some((s) => isWay(at(g, c + s.dc, r + s.dr)?.kind ?? ""))) homeZones += 1;
          if (cell.linked && cell.powered) litHomes += 1;
          if (cell.level >= p.tallHome) tallHomes += 1;
        } else if (cell.kind === "zone" && cell.zone === "C" && cell.level >= p.tallShop) tallShops += 1;
      });
      (v[V.roads] = roads), (v[V.homeZones] = homeZones), (v[V.litHomes] = litHomes), (v[V.parkHomes] = parkHomes);
      (v[V.tallHomes] = tallHomes), (v[V.tallShops] = tallShops), (v[V.halls] = halls);
    }
    const n = p.missions.length;
    if (v[V.mission] >= n) {
      if (!v[V.dirty]) ctx.game.status = "won"; // 마지막 미션을 마친 화면을 한 틱 그린 뒤
      return;
    }
    const m = p.missions[v[V.mission]];
    const stat = ctx.game.vars[m.stat];
    const have = typeof stat === "number" ? stat : stat === true ? 1 : 0;
    v[V.missionTicks] += 1;
    if (v[V.missionTicks] >= p.showTicks && have >= m.goal) {
      v[V.money] += m.reward;
      v[V.msg] = `미션 완료: ${m.title}! 보상 $${m.reward}${m.news ? ` · ${m.news}` : ""}`;
      v[V.msgTicks] = p.msgTicks;
      ctx.emit(p.done, v[V.mission]);
      v[V.mission] += 1;
      v[V.missionTicks] = 0;
      v[V.dirty] = true;
    }
    const now = p.missions[v[V.mission]];
    v[V.missionNo] = now ? `${v[V.mission] + 1}/${n}` : `${n}/${n}`;
    v[V.missionTitle] = now ? now.title : "모든 미션 완료!";
    v[V.missionHint] = now ? now.hint : "";
    v[V.missionCount] = now ? now.count : "";
    v[V.missionGoal] = now ? now.goal : 1;
    const nowStat = now ? ctx.game.vars[now.stat] : 1;
    v[V.missionHave] = Math.min(v[V.missionGoal], typeof nowStat === "number" ? Math.max(0, nowStat) : nowStat === true ? 1 : 0);
    v[V.locked] = ` ${p.missions.slice(v[V.mission]).flatMap((x) => x.unlock ?? []).join(" ")} `;
    v[V.missionLog] = p.missions
      .map((x, i) => logLine(i < v[V.mission] ? "done" : i === v[V.mission] ? "now" : "later", `${i + 1}. ${x.title}  ·  ${x.count} ${x.goal}${x.reward ? `  ·  보상 $${x.reward}` : ""}${x.news ? `, ${x.news}` : ""}`))
      .join("\n");
  },
);

const missionLog = system(
  {
    row: ref("prefab", "목록 한 줄 (label + parent: 목록 상자 ui_list 의 칸)"),
    colors: obj({ done: str("마친 미션 글 색"), now: str("지금 미션"), later: str("남은 미션") }),
    marks: obj({ done: str("마친 미션 앞 표시"), now: str(), later: str() }),
  },
  "미션 목록 씬 첫 틱에 vars.missionLog 의 줄마다 목록 상자(list 컴포넌트) 안에 row 를 만들고 상태(마침·지금·남음)에 맞는 표시와 색을 칠한다",
  (ctx, p) => {
    if (ctx.game.sceneTick !== 0) return;
    let box = -1;
    for (const t of ctx.tables(C.list)) if (t.ids.length) box = t.ids[0];
    if (box < 0) return;
    for (const line of String(vars(ctx.game)[V.missionLog]).split("\n")) {
      if (!line) continue;
      const cut = line.indexOf(" "), state = line.slice(0, cut) as keyof typeof p.colors, text = line.slice(cut + 1);
      const row = ctx.spawn(p.row, { pos: { x: 0, y: 0 } });
      ctx.setField(row, F.parent.id, box);
      ctx.setField(row, F.label.text, `${p.marks[state] ?? ""} ${text}`);
      ctx.setField(row, F.label.color, p.colors[state] ?? "#ffffff");
    }
  },
);

const toolShape = obj({
  name: str("도구 이름 (HUD)"),
  kind: str("road·zone·park·power·school·police·hall·bulldoze"),
  zone: opt(str("구역 R·C·I (kind zone)")),
  cost: num("한 칸 값 ($)"),
  ghost: ref("picture", "놓을 자리에 비쳐 보일 그림"),
  note: str("고를 때 HUD 에 보일 설명"),
  mark: ref("var", "도구 막대 이 칸 밑에 고른 표시(▲)·잠김을 쓸 vars"),
});

/** 도구를 그 칸에 쓸 수 없는 까닭 (쓸 수 있으면 빈 글) */
function why(cell: Cell | undefined, kind: string): string {
  if (!cell) return "지도 밖이에요";
  const k = cell.kind;
  switch (kind) {
    case "road":
      return k === "grass" || k === "water" || (k === "zone" && cell.level === 0) ? "" : isWay(k) ? "이미 길이에요" : "빈 땅이나 물에만 길을 놓아요";
    case "zone":
      return k === "grass" || (k === "zone" && cell.level === 0) ? "" : "빈 땅에만 구역을 칠해요";
    case "bulldoze":
      return k === "grass" || k === "water" ? "허물 것이 없어요" : "";
    default:
      return k === "grass" || (k === "zone" && cell.level === 0) ? "" : "빈 땅에만 지어요";
  }
}

/** 화면 px 의 포인터가 HUD 도구 막대 위인가 (몇 번째 칸, 아니면 −1) */
function onBar(bar: { x: number; y: number; w: number; h: number; count: number }, p: { x: number; y: number }): number {
  const i = Math.floor((p.x - bar.x) / bar.w);
  return p.y >= bar.y && p.y < bar.y + bar.h && i >= 0 && i < bar.count ? i : -1;
}

/** 화면 점 p 가 네모 box 안인지 */
const inBox = (box: { x: number; y: number; w: number; h: number }, p: { x: number; y: number }) => p.x >= box.x && p.x < box.x + box.w && p.y >= box.y && p.y < box.y + box.h;

const useTools = system(
  {
    ...gridShape,
    tools: arr(toolShape, "도구 목록 (1번부터, 숫자 키 keys[i] 가 i+1 번)"),
    keys: arr(ref("action")),
    use: ref("action"),
    bar: obj({ x: num(), y: num(), w: num("칸 하나 너비"), h: num(), count: num() }, "HUD 도구 막대 (화면 px): 누르면 그 도구를 고른다"),
    bridgeCost: num("물 위에 길(다리)을 놓는 값"),
    taxUp: ref("action"),
    taxDown: ref("action"),
    taxDownBox: obj({ x: num(), y: num(), w: num(), h: num() }, "HUD 세금 ▼ 자리 (화면 px): use 로 누르면 세율을 내린다 (터치·마우스)"),
    taxUpBox: obj({ x: num(), y: num(), w: num(), h: num() }, "HUD 세금 ▲ 자리 (화면 px): use 로 누르면 세율을 올린다"),
    tax: pair(num(), "세율 범위 [가장 낮게, 가장 높게] (%)"),
    view: ref("action", "보기 모드를 돌리는 액션"),
    views: num("보기 모드 수 (vars.view 0 ~ views−1)"),
    msgTicks: num("까닭·알림 글을 보여 주는 틱"),
    ghostAlpha: num("놓을 자리에 비쳐 보이는 그림의 투명도"),
    refund: num("허문 공공 건물 값 중 돌려받는 몫 (0~1)"),
    flashTicks: num("공공 건물을 지으면 칸이 번쩍이는 틱"),
    picked: emits(),
    placed: emits(),
    denied: emits(),
    bulldozed: emits(),
  },
  "숫자 키나 HUD 도구 막대로 도구를 고르고, 포인터가 가리키는 칸(포인터가 없으면 카메라 눈 칸)에 cursor·ghost 를 두며, use 를 누르면 그 칸에 도구를 쓴다 (길·구역·허물기는 누른 채 끌면 지나는 칸마다). 세율·보기 모드 액션도 여기서 받는다",
  (ctx, p) => {
    const v = vars(ctx.game);
    const g = readGrid(ctx, p.cols, p.rows, p.size);
    // 세율·보기
    if (ctx.pressed.has(p.taxUp)) v[V.tax] = Math.min(p.tax[1], v[V.tax] + 1);
    if (ctx.pressed.has(p.taxDown)) v[V.tax] = Math.max(p.tax[0], v[V.tax] - 1);
    if (ctx.pressed.has(p.view)) (v[V.view] = (v[V.view] + 1) % p.views), (v[V.dirty] = true);
    // 포인터의 화면 자리: 도구 막대 위면 칸을 고르지 않는다
    const iso = ctx.def.camera?.iso, cam = ctx.game.camera;
    let target = ctx.pointer, barSlot = -1;
    if (ctx.pointer && iso) {
      const sp = isoProject(iso, ctx.pointer.x, ctx.pointer.y);
      const scr = { x: (sp.x - cam.x) * cam.zoom, y: (sp.y - cam.y) * cam.zoom };
      barSlot = onBar(p.bar, scr);
      if (barSlot >= 0) target = undefined;
      // HUD 의 세금 ▼·▲ 를 누르면 세율을 바꾸고 그 칸에는 도구를 쓰지 않는다
      const taxStep = inBox(p.taxDownBox, scr) ? -1 : inBox(p.taxUpBox, scr) ? 1 : 0;
      if (taxStep) {
        target = undefined;
        if (ctx.pressed.has(p.use)) v[V.tax] = clamp(v[V.tax] + taxStep, p.tax[0], p.tax[1]);
      }
    }
    if (!ctx.pointer) for (const t of ctx.tables(C.eye)) if (t.ids.length) target = { x: core(t).x[0], y: core(t).y[0] };
    let tool = v[V.tool];
    p.keys.forEach((k, i) => {
      if (ctx.pressed.has(k)) tool = i + 1;
    });
    if (barSlot >= 0 && ctx.pressed.has(p.use)) tool = barSlot + 1;
    if (tool !== v[V.tool]) ctx.emit(p.picked);
    v[V.tool] = tool;
    const def = p.tools[tool - 1];
    const locked = (i: number) => isLocked(v[V.locked], p.keys[i]);
    v[V.toolName] = def.name;
    v[V.toolCost] = locked(tool - 1) ? `${def.name}: 미션을 마치면 열려요 (M 미션 목록)` : def.note;
    p.tools.forEach((t, i) => (ctx.game.vars[t.mark] = i + 1 === tool ? "▲" : locked(i) ? "잠김" : ""));

    const c = target ? Math.floor(target.x / p.size) : -1, r = target ? Math.floor(target.y / p.size) : -1;
    const cell = at(g, c, r);
    const reason = cell ? (locked(tool - 1) ? "아직 잠겨 있어요: 미션을 마치면 열려요" : why(cell, def.kind)) : "";
    const ok = !!cell && !reason;
    const spot = cell ? centerOf(g, c, r) : undefined;
    for (const t of ctx.tables(C.cursor)) {
      const cc = core(t), alpha = numCol(t, F.look.alpha);
      for (let i = 0; i < t.ids.length; i++) {
        if (spot) (cc.x[i] = spot.x), (cc.y[i] = spot.y), (cc.sprite[i] = ok ? "cursor_ok" : "cursor_bad");
        if (alpha) alpha[i] = spot ? 1 : 0;
      }
    }
    for (const t of ctx.tables(C.ghost)) {
      const cc = core(t), alpha = numCol(t, F.look.alpha);
      for (let i = 0; i < t.ids.length; i++) {
        if (spot) (cc.x[i] = spot.x), (cc.y[i] = spot.y), (cc.sprite[i] = def.ghost);
        if (alpha) alpha[i] = ok && def.kind !== "zone" && def.kind !== "bulldoze" ? p.ghostAlpha : 0;
      }
    }
    // 끌어 칠하기: 길·구역·허물기는 누르고 있는 동안 새 칸마다, 건물은 새로 누를 때만
    const drag = def.kind === "road" || def.kind === "zone" || def.kind === "bulldoze";
    const fresh = ctx.pressed.has(p.use), held = ctx.input.has(p.use);
    const key = cell ? r * p.cols + c : -1;
    if (!held) v[V.lastCell] = -1;
    if (!cell || barSlot >= 0 || !(fresh || (drag && held && key !== v[V.lastCell]))) return;
    v[V.lastCell] = key;
    const deny = (msg: string) => {
      if (!fresh) return; // 끌며 지나간 못 쓰는 칸은 조용히 건너뛴다
      v[V.msg] = msg;
      v[V.msgTicks] = p.msgTicks;
      ctx.emit(p.denied);
    };
    if (reason) return deny(reason);
    const cost = def.kind === "road" && cell.kind === "water" ? p.bridgeCost : def.cost;
    if (v[V.money] < cost) return deny("돈이 모자라요");
    v[V.money] -= cost;
    v[V.dirty] = true;
    switch (def.kind) {
      case "road":
        setCell(ctx, cell.id, cell.kind === "water" ? "bridge" : "road");
        return ctx.emit(p.placed, cell.id);
      case "zone":
        setCell(ctx, cell.id, "zone", def.zone ?? "");
        return ctx.emit(p.placed, cell.id);
      case "bulldoze": {
        const refund = SERVICES.includes(cell.kind) || cell.kind === "park" ? Math.floor((p.tools.find((t) => t.kind === cell.kind)?.cost ?? 0) * p.refund) : 0;
        v[V.money] += refund;
        // 다리를 허물면 물, 건물이 선 구역은 빈 구역, 빈 구역·길·공공 건물은 풀밭
        if (cell.kind === "bridge") setCell(ctx, cell.id, "water");
        else if (cell.kind === "zone" && cell.level > 0) setCell(ctx, cell.id, "zone", cell.zone);
        else setCell(ctx, cell.id, "grass");
        return ctx.emit(p.bulldozed, cell.id);
      }
      default:
        setCell(ctx, cell.id, def.kind, "", 1);
        ctx.setField(cell.id, F.flash.ticks, p.flashTicks);
        if (!SIDES.some((s) => isWay(at(g, c + s.dc, r + s.dr)?.kind ?? ""))) {
          v[V.msg] = "길에 닿아야 일해요";
          v[V.msgTicks] = p.msgTicks;
        }
        return ctx.emit(p.placed, cell.id);
    }
  },
);

/** 지도 가장자리의 길(바깥으로 이어진 큰길)에서 길로 이어진 칸을 찾는다. 이어진 길 옆의 구역·건물도 이어진 것이다 */
function link(g: Grid): boolean[] {
  const n = g.cols * g.rows, linked = new Array<boolean>(n).fill(false), queue: number[] = [];
  for (let i = 0; i < n; i++) {
    const c = i % g.cols, r = (i - c) / g.cols, cell = g.cells[i];
    if (cell && isWay(cell.kind) && (c === 0 || r === 0 || c === g.cols - 1 || r === g.rows - 1)) (linked[i] = true), queue.push(i);
  }
  for (let q = 0; q < queue.length; q++) {
    const i = queue[q], c = i % g.cols, r = (i - c) / g.cols;
    for (const s of SIDES) {
      const nc = c + s.dc, nr = r + s.dr, cell = at(g, nc, nr);
      if (!cell) continue;
      const j = nr * g.cols + nc;
      if (linked[j]) continue;
      if (isWay(cell.kind)) (linked[j] = true), queue.push(j);
      else if (cell.kind !== "grass" && cell.kind !== "water") linked[j] = true;
    }
  }
  return linked;
}

/** 지금 인구·일자리 (구역 층 수 × 칸 하나의 수용) */
function census(g: Grid, cap: { R: number; C: number; I: number }) {
  let pop = 0, jobsC = 0, jobsI = 0;
  for (const cell of g.cells) {
    if (!cell || cell.kind !== "zone") continue;
    if (cell.zone === "R") pop += cell.level * cap.R;
    else if (cell.zone === "C") jobsC += cell.level * cap.C;
    else if (cell.zone === "I") jobsI += cell.level * cap.I;
  }
  return { pop, jobsC, jobsI };
}

const runCity = system(
  {
    ...gridShape,
    monthTicks: num("한 달 (시뮬레이션 한 번) 틱"),
    months: num("한 해의 달 수"),
    power: obj({ radius: num("이어진 발전소가 전기를 보내는 칸 거리"), upkeep: num("발전소 하나의 달 유지비") }),
    upkeep: obj({ road: num("길·다리 한 칸의 달 유지비"), park: num(), school: num(), police: num(), hall: num() }),
    capacity: obj({ R: num("주거 한 층의 사람"), C: num("상업 한 층의 일자리"), I: num("공업 한 층의 일자리") }),
    demand: obj({
      jobsPerPerson: num("일자리 하나가 부르는 사람"),
      base: num("일자리가 없어도 오려는 사람"),
      shopPerPerson: num("사람 하나가 바라는 상업 일자리"),
      factoryPerPerson: num("사람 하나가 바라는 공업 일자리"),
      factoryPerShop: num("상업 일자리 하나가 바라는 공업 일자리 (물건)"),
      taxNeutral: num("수요가 그대로인 세율 (%)"),
      taxWeight: num("세율 1% 차이마다 모든 수요가 줄거나 느는 정도"),
      scaleR: num("주거 수요를 −1~1 로 나눌 때 인구에 곱하는 몫"),
      scaleC: num(),
      scaleI: num(),
      minSpan: num("상업·공업 수요를 나누는 가장 작은 값 (인구가 적을 때 막대가 널뛰지 않게)"),
    }),
    value: obj({ parkRadius: num(), parkMax: num("공원으로 오르는 땅값 한도"), max: num("땅값 가장 높은 값 (0 ~ max)"), schoolRadius: num(), policeRadius: num(), waterRadius: num() }),
    pollution: obj({ industryRadius: num("공업 칸이 층 수만큼 오염을 퍼뜨리는 거리"), powerRadius: num(), powerAmount: num("발전소 둘레 오염"), parkClean: num("공원 옆 칸 오염을 줄이는 양"), homeLimit: num("이 오염부터 주거가 1층보다 못 자라고 줄어든다") }),
    growth: obj({ base: num("수요가 있을 때 한 칸이 한 달에 자랄 기본 확률"), perDemand: num("수요 1 에 더하는 확률"), perMonth: num("한 달에 자라는 칸 수 기본"), perPop: num("인구 이만큼마다 한 달에 한 칸 더"), decline: num("수요가 크게 모자랄 때 줄어들 확률"), abandon: num("길·전기가 끊긴 건물이 줄어들 확률"), crowd: num("이 수요 아래(음수)면 줄어든다") }),
    levels: obj({ R: num("주거 최고 층"), C: num(), I: num(), schoolFor: num("이 층부터 주거는 학교 반경 안이어야 한다"), policeFor: num("이 층부터 상업은 경찰서 반경 안이어야 한다") }),
    taxIncome: obj({ perPerson: num("세율 100% 일 때 사람 하나의 달 세금"), perJob: num("일자리 하나의 달 세금") }),
    bankrupt: num("돈이 이 아래로 debtLimit 달 이어지면 파산 (진다)"),
    debtLimit: num(),
    msgTicks: num("알림 글을 보여 주는 틱"),
    floatAt: num("자란 건물 위에 뜨는 글의 처음 높이 (평면 px)"),
    floatPerLevel: num("뜨는 글을 층마다 더 올리는 높이 (평면 px)"),
    flashTicks: num("건물이 자라면 칸이 번쩍이는 틱"),
    grew: emits(),
    shrank: emits(),
    paid: emits("달마다 세금을 걷은 뒤"),
    warn: emits(),
  },
  "달마다: 바깥 큰길에서 이어진 칸(cell.linked)·전기(cell.powered)·오염·땅값(cell.value)을 다시 구하고, 주거·상업·공업 수요를 세고, 수요·땅값·전기·학교·경찰서에 맞춰 구역 건물을 한 층씩 키우거나 줄이고, 세금과 유지비를 셈한다 (vars.income = 이번 달 세금 − 유지비). 빚이 오래가면 진다",
  (ctx, p) => {
    const v = vars(ctx.game);
    if (v[V.msgTicks] > 0 && --v[V.msgTicks] === 0) v[V.msg] = "";
    const g = readGrid(ctx, p.cols, p.rows, p.size);
    const say = (msg: string) => ((v[V.msg] = msg), (v[V.msgTicks] = p.msgTicks));
    // 인구·일자리 (바뀌면 바로)
    const cap = p.capacity;
    const now = census(g, cap);
    v[V.pop] = now.pop;
    v[V.jobsC] = now.jobsC;
    v[V.jobsI] = now.jobsI;
    v[V.jobs] = now.jobsC + now.jobsI;
    if (++v[V.monthTicks] < p.monthTicks) return;
    v[V.monthTicks] = 0;
    v[V.dirty] = true;
    v[V.checked] = true; // 연결·전기를 한 번 셈했다 (그 전에는 끊긴 건물로 칠하지 않는다)
    const n = g.cols * g.rows, coord = (i: number) => [i % g.cols, Math.floor(i / g.cols)] as const;
    // 연결·전기
    const linked = link(g);
    const powered = new Array<boolean>(n).fill(false), pollution = new Array<number>(n).fill(0);
    g.cells.forEach((cell, i) => {
      if (!cell) return;
      const [c, r] = coord(i);
      if (cell.kind === "power" && linked[i]) around(g, c, r, p.power.radius, (_o, _d, j) => (powered[j] = true));
      if (cell.kind === "power") around(g, c, r, p.pollution.powerRadius, (_o, _d, j) => (pollution[j] += p.pollution.powerAmount));
      if (cell.kind === "zone" && cell.zone === "I" && cell.level > 0) around(g, c, r, p.pollution.industryRadius, (_o, d, j) => (pollution[j] += d === 0 ? 0 : Math.max(1, cell.level - d + 1)));
    });
    g.cells.forEach((cell, i) => {
      if (!cell || cell.kind !== "park") return;
      const [c, r] = coord(i);
      around(g, c, r, 1, (_o, _d, j) => (pollution[j] = Math.max(0, pollution[j] - p.pollution.parkClean)));
    });
    // 땅값: 1 + 공원(한도까지) + 학교 + 경찰서 + 물가 − 오염/2, 0~4
    const has = (c: number, r: number, kind: string, radius: number) => {
      let k = 0;
      around(g, c, r, radius, (o) => (o.kind === kind ? (k += 1) : 0));
      return k;
    };
    const value = g.cells.map((cell, i) => {
      if (!cell) return 0;
      const [c, r] = coord(i);
      const raw = 1 + Math.min(p.value.parkMax, has(c, r, "park", p.value.parkRadius)) + Math.min(1, has(c, r, "school", p.value.schoolRadius)) + Math.min(1, has(c, r, "police", p.value.policeRadius)) + Math.min(1, has(c, r, "water", p.value.waterRadius)) - Math.floor(pollution[i] / 2);
      return clamp(raw, 0, p.value.max);
    });
    // 수요 (−1 ~ 1): 사람은 일자리를, 상업은 사람을, 공업은 사람과 상업을 따라온다. 세금이 높으면 모두 준다
    const d = p.demand, tax = (d.taxNeutral - v[V.tax]) * d.taxWeight;
    const dR = clamp((v[V.jobs] * d.jobsPerPerson + d.base - v[V.pop]) / Math.max(d.base, v[V.pop] * d.scaleR) + tax, -1, 1);
    const dC = clamp((v[V.pop] * d.shopPerPerson - v[V.jobsC]) / Math.max(d.minSpan, v[V.pop] * d.scaleC) + tax, -1, 1);
    const dI = clamp((v[V.pop] * d.factoryPerPerson + v[V.jobsC] * d.factoryPerShop - v[V.jobsI]) / Math.max(d.minSpan, v[V.pop] * d.scaleI) + tax, -1, 1);
    const demandOf = (z: string) => (z === "R" ? dR : z === "C" ? dC : dI);
    // 성장·쇠퇴: 이어지고 전기가 든 구역만 자란다
    const order = g.cells.map((_, i) => i).filter((i) => g.cells[i]?.kind === "zone");
    for (let i = order.length - 1; i > 0; i--) {
      const j = ctx.rng.int(0, i);
      [order[i], order[j]] = [order[j], order[i]];
    }
    let room = p.growth.perMonth + Math.floor(v[V.pop] / p.growth.perPop), grew = 0;
    let blocked = "";
    for (const i of order) {
      const cell = g.cells[i]!;
      const [c, r] = coord(i);
      const dm = demandOf(cell.zone), lv = cell.level;
      const ok = linked[i] && powered[i];
      const homeBad = cell.zone === "R" && pollution[i] >= p.pollution.homeLimit;
      // 이 칸이 오를 수 있는 층: 땅값(공업은 그대로), 학교·경찰서, 주거 오염
      let top = cell.zone === "I" ? p.levels.I : clamp(value[i], 1, cell.zone === "R" ? p.levels.R : p.levels.C);
      if (cell.zone === "R" && top >= p.levels.schoolFor && !has(c, r, "school", p.value.schoolRadius)) top = p.levels.schoolFor - 1;
      if (cell.zone === "C" && top >= p.levels.policeFor && !has(c, r, "police", p.value.policeRadius)) top = p.levels.policeFor - 1;
      if (homeBad) top = 1;
      let next = lv;
      if (lv > 0 && (!ok || lv > top) && ctx.rng.next() < p.growth.abandon) next = lv - 1;
      else if (lv > 0 && dm < p.growth.crowd && ctx.rng.next() < p.growth.decline) next = lv - 1;
      else if (ok && dm > 0 && lv < top && room > 0 && ctx.rng.next() < p.growth.base + p.growth.perDemand * dm) (next = lv + 1), (room -= 1);
      if (!ok && !blocked) blocked = linked[i] ? "전기가 없는 구역은 자라지 않아요: 발전소를 지으세요" : "구역은 바깥 큰길과 이어진 길에 닿아야 해요";
      if (next !== lv) {
        ctx.setField(cell.id, F.cell.level, next);
        ctx.emit(next > lv ? p.grew : p.shrank, cell.id);
        if (next > lv) {
          grew += 1;
          ctx.setField(cell.id, F.flash.ticks, p.flashTicks);
          const f = ctx.spawn("float", { pos: centerOf(g, c, r) });
          ctx.setField(f, F.label.text, `+${cell.zone === "R" ? cap.R : cell.zone === "C" ? cap.C : cap.I}`);
          ctx.setField(f, F.height.z, p.floatAt + next * p.floatPerLevel);
        }
      }
    }
    g.cells.forEach((cell, i) => {
      if (!cell) return;
      ctx.setField(cell.id, F.cell.linked, linked[i]);
      ctx.setField(cell.id, F.cell.powered, powered[i]);
      ctx.setField(cell.id, F.cell.pollution, pollution[i]);
      ctx.setField(cell.id, F.cell.value, value[i]);
    });
    v[V.demandR] = Math.round(Math.max(0, dR) * 100);
    v[V.demandC] = Math.round(Math.max(0, dC) * 100);
    v[V.demandI] = Math.round(Math.max(0, dI) * 100);
    // 예산: 세금 − 유지비
    let upkeep = 0;
    for (const cell of g.cells) {
      if (!cell) continue;
      if (isWay(cell.kind)) upkeep += p.upkeep.road;
      else if (cell.kind === "power") upkeep += p.power.upkeep;
      else if (cell.kind === "park" || cell.kind === "school" || cell.kind === "police" || cell.kind === "hall") upkeep += p.upkeep[cell.kind];
    }
    const after = census(g, cap); // 이번 달 자란 것은 다음 달 세금부터
    const income = Math.floor(((after.pop * p.taxIncome.perPerson + (after.jobsC + after.jobsI) * p.taxIncome.perJob) * v[V.tax]) / 100);
    const flow = income - Math.round(upkeep);
    v[V.money] += flow;
    v[V.income] = flow;
    v[V.flow] = `${flow >= 0 ? "+" : ""}${flow} / 달 · 유지비 ${Math.round(upkeep)}`;
    ctx.emit(p.paid);
    if (++v[V.month] > p.months) (v[V.month] = 1), (v[V.year] += 1);
    if (v[V.money] < 0) {
      v[V.debtMonths] += 1;
      say(v[V.money] < p.bankrupt ? `빚이 너무 많아요! ${p.debtLimit - v[V.debtMonths]}달 안에 갚지 못하면 파산` : "돈이 바닥났어요: 세금을 올리거나 유지비를 줄이세요");
      ctx.emit(p.warn);
      if (v[V.money] < p.bankrupt && v[V.debtMonths] >= p.debtLimit) ctx.game.status = "lost";
    } else v[V.debtMonths] = 0;
    if (!grew && blocked && !v[V.msgTicks]) say(blocked);
  },
);

const familyShape = obj({ ground: arr(ref("picture"), "1층(바닥 포함) 그림들"), floors: arr(ref("picture"), "위층 그림들"), roofs: arr(ref("picture"), "지붕 그림들") });

const dressCity = system(
  {
    ...gridShape,
    grass: arr(ref("picture")),
    water: arr(ref("picture")),
    waterDecor: arr(ref("picture"), "가끔 섞는 물 그림 (물결·바위·풀섬)"),
    waterDecorEvery: num("물 칸 몇 개 중 하나에 waterDecor"),
    roads: arr(arr(ref("picture")), "이웃 비트(−x 1, −y 2, +y 4, +x 8) → 풀밭 길 그림들 (16칸, 칸마다 그중 하나)"),
    cityRoads: arr(arr(ref("picture")), "같은 방식의 시내(포장) 길 그림들: 둘레에 상업 건물이나 3층 넘는 건물이 있으면"),
    bridges: pair(arr(ref("picture")), "다리 그림들 [x 방향, y 방향]"),
    parks: arr(ref("picture"), "공원 그림들 (칸마다 하나)"),
    rubble: arr(ref("picture"), "건물이 무너진 빈 구역 그림"),
    families: dict(arr(familyShape), "구역 R·C·I → 건물 계열들 (칸 style 로 계열과 그림을 고른다)"),
    services: dict(obj({ ground: ref("picture"), floors: arr(ref("picture")), roof: ref("picture") }), "공공 건물 kind → 층 그림"),
    antenna: ref("picture", "높은 상업 건물 지붕의 안테나"),
    antennaLevel: num("이 층 수부터 상업 건물에 안테나"),
    storey: num("한 층 높이 (평면 px, height.z)"),
    antennaLift: num("지붕 위 안테나를 더 올리는 높이"),
    zoneTint: dict(str(), "빈 구역 R·C·I 의 물들일 색"),
    zoneMix: num("빈 구역 물들이기 세기"),
    dark: str("전기나 길이 끊긴 건물의 색"),
    darkMix: num(),
    viewTints: arr(str(), "땅값·오염 보기의 색 (0 → 4)"),
    viewMix: num(),
    powerTint: pair(str(), "전기 보기 [끊김, 들어옴]"),
    views: arr(str(), "보기 모드 이름 (vars.view 번째)"),
    rise: arr(obj({ tag: ref("component"), speed: num("평면 px/초") }), "떠오르는 것들 (연기·뜨는 글): tag 엔티티의 height.z 를 speed 로 올린다"),
    puffEvery: num("발전소·공장이 연기를 피우는 평균 틱"),
    puffCheck: num("연기를 피울지 정하는 틱 간격"),
  },
  "그림 고르기: dirty 일 때 칸마다 바닥(풀밭·물·길 이음·시내 길·다리·공원·빈 구역 색)과 건물(1층 + 층 + 지붕을 height.z 로 쌓은 floor 엔티티)을 맞추고, 보기 모드(땅값·오염·전기)면 칸을 물들인다. 발전소와 공장은 가끔 연기를 피운다",
  (ctx, p) => {
    const v = vars(ctx.game);
    const g = readGrid(ctx, p.cols, p.rows, p.size);
    // 연기·뜨는 글이 떠오른다 (height.z 는 칸 높이에서 시작하므로 트윈이 아니라 더한다)
    for (const { tag, speed } of p.rise)
      for (const t of ctx.tables(tag)) {
        const z = numCol(t, F.height.z);
        if (z) for (let r = 0; r < t.ids.length; r++) z[r] += speed * ctx.dt;
      }
    // 연기
    if (ctx.game.sceneTick % p.puffCheck === 0)
      g.cells.forEach((cell, i) => {
        if (!cell || !(cell.kind === "power" || (cell.kind === "zone" && cell.zone === "I" && cell.level >= 2))) return;
        if (ctx.rng.next() * p.puffEvery >= p.puffCheck) return;
        const f = ctx.spawn("puff", { pos: centerOf(g, i % g.cols, Math.floor(i / g.cols)) });
        ctx.setField(f, F.height.z, p.storey * (cell.kind === "power" ? p.services.power.floors.length + 1 : cell.level));
      });
    if (!v[V.dirty]) return;
    v[V.dirty] = false;
    v[V.viewName] = p.views[v[V.view]] ?? "";
    // 쌓인 층 엔티티 (칸 번호 → 번호들)
    const floors = new Map<number, number[]>();
    for (const t of ctx.tables(C.floor)) {
      const col = numCol(t, F.floor.col), row = numCol(t, F.floor.row);
      for (let r = 0; r < t.ids.length; r++) {
        const k = (row?.[r] ?? 0) * g.cols + (col?.[r] ?? 0);
        floors.set(k, [...(floors.get(k) ?? []), t.ids[r]]);
      }
    }
    const kindAt = (c: number, r: number) => at(g, c, r)?.kind ?? "";
    for (let r = 0; r < g.rows; r++)
      for (let c = 0; c < g.cols; c++) {
        const i = r * g.cols + c, cell = g.cells[i];
        if (!cell) continue;
        const h = hash(c, r);
        let ground = pick(p.grass, h), stack: string[] = [];
        let tint = "", mix = 0;
        if (cell.kind === "water") ground = h % p.waterDecorEvery === 0 ? pick(p.waterDecor, h >> 4) : pick(p.water, h);
        else if (cell.kind === "road") {
          let mask = 0;
          for (const s of SIDES) if (isWay(kindAt(c + s.dc, r + s.dr))) mask |= s.bit;
          let city = false;
          around(g, c, r, 1, (o) => (o.kind === "zone" && ((o.zone === "C" && o.level > 0) || o.level >= 3) ? (city = true) : 0));
          ground = pick((city ? p.cityRoads : p.roads)[mask], h >> 3);
        } else if (cell.kind === "bridge") {
          const alongY = isWay(kindAt(c, r - 1)) || isWay(kindAt(c, r + 1));
          const alongX = isWay(kindAt(c - 1, r)) || isWay(kindAt(c + 1, r));
          ground = pick(p.bridges[alongY && !alongX ? 1 : 0], h >> 3);
        } else if (cell.kind === "park") ground = pick(p.parks, h >> 2);
        else if (SERVICES.includes(cell.kind)) {
          const s = p.services[cell.kind];
          ground = s.ground;
          stack = [...s.floors, s.roof];
        } else if (cell.kind === "zone") {
          const fams = p.families[cell.zone] ?? [];
          const fam = pick(fams, cell.style);
          if (cell.level === 0) {
            ground = cell.stack ? pick(p.rubble, h) : pick(p.grass, h); // 무너진 자리는 흙
            tint = p.zoneTint[cell.zone] ?? "";
            mix = p.zoneMix;
          } else {
            ground = pick(fam.ground, cell.style >> 2);
            for (let k = 1; k < cell.level; k++) stack.push(pick(fam.floors, (cell.style >> 3) + (cell.zone === "C" ? 0 : k)));
            stack.push(pick(fam.roofs, (cell.style >> 4) + cell.level));
            if (cell.zone === "C" && cell.level >= p.antennaLevel) stack.push(p.antenna);
          }
          if (cell.level > 0 && v[V.checked] && (!cell.linked || !cell.powered)) (tint = p.dark), (mix = p.darkMix);
        }
        // 보기 모드
        if (v[V.view] === 1) (tint = pick(p.viewTints, cell.value)), (mix = p.viewMix);
        else if (v[V.view] === 2) (tint = pick(p.viewTints, Math.max(0, 4 - cell.pollution))), (mix = cell.pollution > 0 ? p.viewMix : 0);
        else if (v[V.view] === 3) (tint = p.powerTint[cell.powered ? 1 : 0]), (mix = cell.kind === "grass" || cell.kind === "water" ? 0 : p.viewMix);
        const l = ctx.locate(cell.id);
        if (l) core(l.t).sprite[l.row] = ground;
        ctx.setField(cell.id, F.look.tint, tint || "#ffffff");
        ctx.setField(cell.id, F.look.mix, tint ? mix : 0);
        // 층: 바뀌었을 때만 다시 쌓는다 (새로 올라간 층만 튀어 오른다)
        const key = stack.join(" ");
        if (key === cell.stack) {
          for (const id of floors.get(i) ?? []) (ctx.setField(id, F.look.tint, tint || "#ffffff"), ctx.setField(id, F.look.mix, tint ? mix : 0));
          continue;
        }
        // 아래부터 그대로인 층은 두고 (튀지 않는다), 처음 달라진 층부터 다시 쌓는다
        const old = cell.stack ? cell.stack.split(" ") : [], ids = [...(floors.get(i) ?? [])].sort((a, b) => a - b);
        let same = 0;
        while (same < stack.length && same < ids.length && old[same] === stack[same]) same += 1;
        for (const id of ids.slice(same)) ctx.destroy(id);
        for (const id of ids.slice(0, same)) (ctx.setField(id, F.look.tint, tint || "#ffffff"), ctx.setField(id, F.look.mix, tint ? mix : 0));
        stack.forEach((sprite, k) => {
          if (k < same) return;
          const f = ctx.spawn("floor", { pos: centerOf(g, c, r) });
          const l2 = ctx.locate(f);
          if (l2) core(l2.t).sprite[l2.row] = sprite;
          ctx.setField(f, F.floor.col, c), ctx.setField(f, F.floor.row, r);
          const antenna = sprite === p.antenna;
          ctx.setField(f, F.height.z, p.storey * (antenna ? k : k + 1) + (antenna ? p.antennaLift : 0));
          if (tint) ctx.setField(f, F.look.tint, tint), ctx.setField(f, F.look.mix, mix);
        });
        ctx.setField(cell.id, F.cell.stack, key || (cell.kind === "zone" && cell.level === 0 && cell.stack ? "rubble" : ""));
      }
  },
);

export const systems: SystemRegistry = { setupCity, panCamera, runMissions, missionLog, useTools, runCity, dressCity };
