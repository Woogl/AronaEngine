// 리버홀드 전용 시스템 (게임 규칙): 칸 지도 깔기, 깃발 색 고르기, 카메라 옮기기, 도구로 짓기·거두기·허물기, 계절·생산·인구, 계절·땅·이웃에 맞춘 그림.
// 게임 로직은 위에서 본 바닥 칸(col, row)으로만 한다. 마름모로 그리는 일은 엔진(camera.iso)이 한다.
import { core, fieldCol, numCol } from "../../engine/sim/ecs.ts";
import { isoProject } from "../../engine/sim/math.ts";
import { arr, bool, dict, emits, num, obj, opt, pair, ref, str, system } from "../../engine/sim/params.ts";
import type { Ctx, SystemRegistry } from "../../engine/sim/types.ts";
import { C, F, V, vars } from "./components.gen.ts";

/** 이웃 네 칸: 바닥 −x(화면 왼쪽 위), −y(오른쪽 위), +y(왼쪽 아래), +x(오른쪽 아래). 비트는 그림 번호 표(with.joins)의 자리 */
const SIDES = [
  { dc: -1, dr: 0, bit: 1 },
  { dc: 0, dr: -1, bit: 2 },
  { dc: 0, dr: 1, bit: 4 },
  { dc: 1, dr: 0, bit: 8 },
] as const;

/** 지금 판의 칸 지도: 칸마다 바닥 엔티티(cell)와 그 위 물건(thing) 번호 (없으면 0) */
interface Grid {
  cols: number;
  rows: number;
  size: number;
  cell: number[];
  thing: number[];
}

function readGrid(ctx: Ctx, cols: number, rows: number, size: number): Grid {
  const g: Grid = { cols, rows, size, cell: new Array<number>(cols * rows).fill(0), thing: new Array<number>(cols * rows).fill(0) };
  for (const [comp, into] of [[C.cell, g.cell], [C.thing, g.thing]] as const)
    for (const t of ctx.tables(comp)) {
      const col = numCol(t, `${comp}.col`), row = numCol(t, `${comp}.row`);
      if (!col || !row) continue;
      for (let r = 0; r < t.ids.length; r++) if (ctx.alive(t.ids[r])) into[row[r] * cols + col[r]] = t.ids[r];
    }
  return g;
}

const inside = (g: Grid, c: number, r: number) => c >= 0 && r >= 0 && c < g.cols && r < g.rows;
const centerOf = (g: Grid, c: number, r: number) => ({ x: c * g.size + g.size / 2, y: r * g.size + g.size / 2 });

/** 엔티티 한 칸의 문자열 필드 읽기·쓰기 (번호로) */
function strField(ctx: Ctx, id: number, path: string): string {
  const l = ctx.locate(id);
  const v = l ? fieldCol(l.t, path)?.[l.row] : undefined;
  return typeof v === "string" ? v : "";
}
function boolField(ctx: Ctx, id: number, path: string): boolean {
  const l = ctx.locate(id);
  return l ? fieldCol(l.t, path)?.[l.row] === true : false;
}
function numField(ctx: Ctx, id: number, path: string): number {
  const l = ctx.locate(id);
  return l ? (numCol(l.t, path)?.[l.row] ?? 0) : 0;
}
function setSprite(ctx: Ctx, id: number, sprite: string) {
  const l = ctx.locate(id);
  if (l) core(l.t).sprite[l.row] = sprite;
}
const kindAt = (ctx: Ctx, g: Grid, c: number, r: number) => (inside(g, c, r) ? strField(ctx, g.cell[r * g.cols + c], F.cell.kind) : "");
const thingAt = (ctx: Ctx, g: Grid, c: number, r: number) => (inside(g, c, r) && g.thing[r * g.cols + c] ? strField(ctx, g.thing[r * g.cols + c], F.thing.kind) : "");

/** 거둘 수 있는 물건 (나무·선인장은 목재, 바위는 돌) */
const NATURE = ["tree", "rock", "cactus"];

const gridShape = { cols: num("칸 지도 가로 칸 수"), rows: num("세로 칸 수"), size: num("칸 하나의 바닥 크기 (camera.iso.cell 과 같게)") };

const setupTown = system(
  {
    ...gridShape,
    map: arr(str(), "칸 지도: 한 줄에 한 행, 글자는 legend 의 키 (legend 에 없는 글자는 빈칸: 카메라가 지도 가장자리까지 보이도록 둘레에 둔다)"),
    legend: dict(obj({ cell: str("바닥 종류 (grass·sand·river·road·field·bridge)"), thing: opt(str("그 위 물건 프리팹 이름 (tree·rock·cactus·house·mill·smithy·wall·keep)")), looks: opt(num("물건 그림 가짓수: 처음 thing.variant 는 1~looks 중 무작위 (없으면 with.looks)")), sand: opt(bool("사막 땅 (cell.sand: 길·강·장식이 사막 그림, 겨울에도 눈이 없다)")) })),
    decor: num("풀밭·모래 칸에 작은 풀·돌 장식을 둘 확률 (0~1)"),
    decorLooks: num("장식 그림 가짓수 (decor.variant 1~decorLooks)"),
    decorJitter: num("장식을 칸 가운데에서 흩뜨리는 거리 (바닥 px)"),
    looks: num("legend 에 looks 가 없는 물건의 처음 thing.variant 범위 (건물은 문 방향 가짓수)"),
    houseStyles: num("집 모양 가짓수 (thing.style 은 0 ~ houseStyles−1 중 무작위)"),
    eye: ref("prefab", "성 자리에 둘 카메라 눈 프리팹"),
  },
  "씬 첫 틱에 map 대로 칸마다 바닥(cell 프리팹 ground)과 물건(thing)을 만들고, 성(keep) 자리에 카메라 눈(eye 프리팹)을 둔다",
  (ctx, p) => {
    if (ctx.game.sceneTick !== 0) return;
    let keep = { x: (p.cols * p.size) / 2, y: (p.rows * p.size) / 2 };
    p.map.forEach((line, r) => {
      for (let c = 0; c < p.cols; c++) {
        const lg = p.legend[line[c] ?? " "];
        if (!lg) continue; // 지도 밖 (빈칸): 바닥이 없다
        const at = { x: c * p.size + p.size / 2, y: r * p.size + p.size / 2 };
        const g = ctx.spawn("ground", { pos: at });
        ctx.setField(g, F.cell.col, c), ctx.setField(g, F.cell.row, r), ctx.setField(g, F.cell.kind, lg.cell), ctx.setField(g, F.cell.sand, lg.sand === true);
        if (lg.thing) {
          const th = ctx.spawn(lg.thing, { pos: at });
          ctx.setField(th, F.thing.col, c), ctx.setField(th, F.thing.row, r);
          ctx.setField(th, F.thing.variant, ctx.rng.int(1, lg.looks ?? p.looks)), ctx.setField(th, F.thing.style, ctx.rng.int(0, p.houseStyles - 1));
          if (lg.thing === "keep") keep = at;
        } else if ((lg.cell === "grass" || lg.cell === "sand") && ctx.rng.next() < p.decor) {
          const d = ctx.spawn("decor", { pos: { x: at.x + ctx.rng.range(-p.decorJitter, p.decorJitter), y: at.y + ctx.rng.range(-p.decorJitter, p.decorJitter) } });
          ctx.setField(d, F.decor.col, c), ctx.setField(d, F.decor.row, r), ctx.setField(d, F.decor.variant, ctx.rng.int(1, p.decorLooks)), ctx.setField(d, F.decor.sand, lg.sand === true);
        }
      }
    });
    ctx.spawn(p.eye, { pos: keep });
    vars(ctx.game)[V.dirty] = true;
  },
);

const pickBanner = system(
  { names: arr(str(), "깃발 색 이름 (vars.banner 번째, dressTown colors 와 같은 순서)"), prev: ref("action"), next: ref("action") },
  "타이틀에서 prev·next 액션으로 깃발 색(vars.banner)을 돌려 고르고 이름을 bannerName 에 쓴다 (성 그림 색이 바뀐다)",
  (ctx, p) => {
    const v = vars(ctx.game), n = p.names.length;
    const step = (ctx.pressed.has(p.next) ? 1 : 0) - (ctx.pressed.has(p.prev) ? 1 : 0);
    if (step) (v[V.banner] = (v[V.banner] + step + n) % n), (v[V.dirty] = true);
    v[V.bannerName] = p.names[v[V.banner]];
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
    const step = (p.speed * ctx.dt) / 2;
    for (const t of ctx.tables(C.eye)) {
      const c = core(t);
      for (let r = 0; r < t.ids.length; r++) {
        c.x[r] = Math.max(0, Math.min(ctx.def.world.width, c.x[r] + (sx + sy * k) * step));
        c.y[r] = Math.max(0, Math.min(ctx.def.world.height, c.y[r] + (-sx + sy * k) * step));
      }
    }
    const v = vars(ctx.game);
    if (ctx.pressed.has(p.zoomIn)) v[V.camZoom] = Math.min(p.zoom[1], v[V.camZoom] + p.zoomStep);
    if (ctx.pressed.has(p.zoomOut)) v[V.camZoom] = Math.max(p.zoom[0], v[V.camZoom] - p.zoomStep);
  },
);

const toolShape = obj({
  name: str("도구 이름 (HUD)"),
  kind: str("road·house·field·mill·smithy·wall·harvest·demolish·keep"),
  wood: num(),
  stone: num(),
  ghost: str("놓을 자리에 비쳐 보일 그림"),
  ghostOn: opt(dict(str("바닥 종류 → 그 칸에서 대신 비칠 그림 (강 위 길 = 다리, 길 위 성벽 = 성문)"))),
});

/** 도구 하나를 그 칸에 쓸 수 있는가. 안 되면 그 까닭 (HUD 에 보인다) */
function why(ctx: Ctx, g: Grid, kind: string, c: number, r: number): string {
  const ground = kindAt(ctx, g, c, r), thing = thingAt(ctx, g, c, r);
  switch (kind) {
    case "road":
      return thing ? "물건이 있는 칸에는 길을 못 놓아요" : ground === "grass" || ground === "sand" || ground === "river" ? "" : "빈 땅이나 강에만 길을 놓아요";
    case "house":
    case "mill":
    case "smithy":
      return (ground === "grass" || ground === "sand") && !thing ? "" : "빈 땅에만 지어요";
    case "field":
      return ground === "sand" ? "모래에는 밭을 못 일궈요" : ground === "grass" && !thing ? "" : "빈 풀밭에만 일궈요";
    case "wall":
      return thing ? "물건이 있는 칸에는 못 쌓아요" : ground === "grass" || ground === "sand" || ground === "road" ? "" : "빈 땅이나 길(성문)에만 쌓아요";
    case "harvest":
      return NATURE.includes(thing) ? "" : "나무·선인장·바위를 골라요";
    case "demolish":
      return thing === "keep" ? "성은 허물 수 없어요" : thing && !NATURE.includes(thing) ? "" : ground === "road" || ground === "bridge" || ground === "field" ? "" : "허물 것이 없어요";
    default:
      return thing === "keep" ? "" : "성을 골라요";
  }
}

/** 화면 px 의 포인터가 HUD 도구 막대 위인가 */
function onBar(ctx: Ctx, bar: { x: number; y: number; w: number; h: number; count: number }, at: { x: number; y: number }): number {
  const i = Math.floor((at.x - bar.x) / bar.w);
  return at.y >= bar.y && at.y < bar.y + bar.h && i >= 0 && i < bar.count ? i : -1;
}

const useTools = system(
  {
    ...gridShape,
    tools: arr(toolShape, "도구 목록 (1번부터, 숫자 키 keys[i] 가 i+1 번)"),
    keys: arr(ref("action")),
    use: ref("action"),
    bar: obj({ x: num(), y: num(), w: num("칸 하나 너비"), h: num(), count: num() }, "HUD 도구 막대 (화면 px): 누르면 그 도구를 고른다"),
    bridge: obj({ wood: num(), stone: num() }, "강 위에 길(다리)을 놓는 값"),
    houseStyles: num("새 집·풍차·대장간 모양 가짓수 (thing.style 은 0 ~ houseStyles−1 중 무작위)"),
    msgTicks: num("까닭·알림 글을 보여 주는 틱"),
    ghostAlpha: num("놓을 자리에 비쳐 보이는 그림의 투명도"),
    keepLevels: arr(obj({ stone: num(), gold: num(), pop: num("올리려면 필요한 인구"), walls: num("올리려면 필요한 성벽 칸 수") }), "성 단계 (첫째가 처음 모습)"),
    picked: emits(),
    placed: emits(),
    marked: emits(),
    denied: emits(),
    upgraded: emits(),
  },
  "숫자 키나 HUD 도구 막대로 도구를 고르고 (거두기는 나무·바위에 거둘 표시를 붙였다 뗀다), 포인터가 가리키는 칸(포인터가 없으면 카메라 눈 칸)에 cursor·ghost 를 두며, use 를 누르면 그 칸에 도구를 쓴다 (값이 모자라거나 못 쓰는 칸이면 denied 와 까닭)",
  (ctx, p) => {
    const v = vars(ctx.game);
    const g = readGrid(ctx, p.cols, p.rows, p.size);
    // 포인터의 화면 자리: 도구 막대 위면 칸을 고르지 않는다
    const iso = ctx.def.camera?.iso, cam = ctx.game.camera;
    let target = ctx.pointer, barSlot = -1;
    if (ctx.pointer && iso) {
      const at = isoProject(iso, ctx.pointer.x, ctx.pointer.y);
      barSlot = onBar(ctx, p.bar, { x: (at.x - cam.x) * cam.zoom, y: (at.y - cam.y) * cam.zoom });
      if (barSlot >= 0) target = undefined;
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
    const lvl = v[V.keepLevel], next = p.keepLevels[lvl];
    v[V.toolName] = def.name;
    v[V.toolCost] =
      def.kind === "keep"
        ? next
          ? `돌 ${next.stone} · 금 ${next.gold} · 인구 ${next.pop}${next.walls ? ` · 성벽 ${next.walls}` : ""}`
          : "다 지었어요"
        : def.kind === "road"
          ? `목재 ${def.wood} (다리: 목재 ${p.bridge.wood} · 돌 ${p.bridge.stone})`
          : def.wood || def.stone
            ? [def.wood ? `목재 ${def.wood}` : "", def.stone ? `돌 ${def.stone}` : ""].filter(Boolean).join(" · ")
            : "무료";
    const marks = [V.mark1, V.mark2, V.mark3, V.mark4, V.mark5, V.mark6, V.mark7, V.mark8, V.mark9] as const;
    marks.forEach((m, i) => (v[m] = i + 1 === tool ? "▲" : ""));

    const c = target ? Math.floor(target.x / p.size) : -1, r = target ? Math.floor(target.y / p.size) : -1;
    const hover = inside(g, c, r);
    const reason = hover ? why(ctx, g, def.kind, c, r) : "";
    const ok = hover && !reason;
    // 가리키는 칸이 없으면 커서·그림자를 숨긴다 (자리는 그대로)
    const at = hover ? centerOf(g, c, r) : undefined;
    for (const t of ctx.tables(C.cursor)) {
      const cc = core(t), alpha = numCol(t, F.look.alpha);
      for (let i = 0; i < t.ids.length; i++) {
        if (at) (cc.x[i] = at.x), (cc.y[i] = at.y), (cc.sprite[i] = ok ? "cursor_ok" : "cursor_bad");
        if (alpha) alpha[i] = at ? 1 : 0;
      }
    }
    for (const t of ctx.tables(C.ghost)) {
      const cc = core(t), alpha = numCol(t, F.look.alpha);
      const ghost = def.ghostOn?.[kindAt(ctx, g, c, r)] ?? def.ghost;
      for (let i = 0; i < t.ids.length; i++) {
        if (at) (cc.x[i] = at.x), (cc.y[i] = at.y), (cc.sprite[i] = ghost);
        if (alpha) alpha[i] = ok && def.kind !== "harvest" && def.kind !== "demolish" && def.kind !== "keep" ? p.ghostAlpha : 0;
      }
    }
    if (!hover || !ctx.pressed.has(p.use) || barSlot >= 0) return;
    const deny = (msg: string) => {
      v[V.msg] = msg;
      v[V.msgTicks] = p.msgTicks;
      ctx.emit(p.denied);
    };
    if (reason) return deny(reason);
    const idx = r * g.cols + c, cellId = g.cell[idx], thingId = g.thing[idx], ground = kindAt(ctx, g, c, r);
    const pay = (wood: number, stone: number, gold = 0) => {
      if (v[V.wood] < wood || v[V.stone] < stone || v[V.gold] < gold) return false;
      (v[V.wood] -= wood), (v[V.stone] -= stone), (v[V.gold] -= gold);
      return true;
    };
    const clearDecor = () => {
      for (const t of ctx.tables(C.decor)) {
        const dc = numCol(t, F.decor.col), dr = numCol(t, F.decor.row);
        for (let i = 0; i < t.ids.length; i++) if (dc?.[i] === c && dr?.[i] === r) ctx.destroy(t.ids[i]);
      }
    };
    v[V.dirty] = true;
    switch (def.kind) {
      case "road": {
        const bridge = ground === "river";
        if (!(bridge ? pay(p.bridge.wood, p.bridge.stone) : pay(def.wood, def.stone))) return deny(bridge ? "다리를 놓을 목재·돌이 모자라요" : "목재가 모자라요");
        ctx.setField(cellId, F.cell.kind, bridge ? "bridge" : "road");
        clearDecor();
        return ctx.emit(p.placed, cellId);
      }
      case "field":
        if (!pay(def.wood, def.stone)) return deny("목재가 모자라요");
        ctx.setField(cellId, F.cell.kind, "field");
        clearDecor();
        return ctx.emit(p.placed, cellId);
      case "wall": {
        // 길 위에 쌓으면 성문: 길은 그대로 이어진다
        if (!pay(def.wood, def.stone)) return deny("돌이 모자라요");
        const th = ctx.spawn("wall", { pos: centerOf(g, c, r) });
        ctx.setField(th, F.thing.col, c), ctx.setField(th, F.thing.row, r);
        clearDecor();
        return ctx.emit(p.placed, th);
      }
      case "house":
      case "mill":
      case "smithy": {
        if (!pay(def.wood, def.stone)) return deny(def.stone ? "목재·돌이 모자라요" : "목재가 모자라요");
        const th = ctx.spawn(def.kind, { pos: centerOf(g, c, r) });
        ctx.setField(th, F.thing.col, c), ctx.setField(th, F.thing.row, r), ctx.setField(th, F.thing.style, ctx.rng.int(0, p.houseStyles - 1));
        clearDecor();
        if (!SIDES.some((s) => ["road", "bridge"].includes(kindAt(ctx, g, c + s.dc, r + s.dr)) || thingAt(ctx, g, c + s.dc, r + s.dr) === "keep")) {
          v[V.msg] = "길에 닿아야 사람이 들어와 일해요";
          v[V.msgTicks] = p.msgTicks;
        }
        return ctx.emit(p.placed, th);
      }
      case "harvest": {
        // 거둘 나무·선인장·바위에 표시만 한다. 하루마다 일 없는 사람이 하나씩 거둔다 (runTown)
        const marked = !boolField(ctx, thingId, F.thing.marked);
        ctx.setField(thingId, F.thing.marked, marked);
        return ctx.emit(p.marked, thingId);
      }
      case "demolish":
        if (thingId) ctx.destroy(thingId);
        else ctx.setField(cellId, F.cell.kind, ground === "bridge" ? "river" : boolField(ctx, cellId, F.cell.sand) ? "sand" : "grass");
        return ctx.emit(p.placed, cellId);
      default: {
        if (!next) return deny("성을 다 지었어요");
        if (v[V.pop] < next.pop) return deny(`인구가 ${next.pop} 명 있어야 해요`);
        if (v[V.walls] < next.walls) return deny(`성벽이 ${next.walls} 칸 있어야 해요`);
        if (!pay(0, next.stone, next.gold)) return deny("돌·금이 모자라요");
        v[V.keepLevel] = lvl + 1;
        v[V.msg] = `성이 ${lvl + 1} 단계가 되었어요!`;
        v[V.msgTicks] = p.msgTicks;
        return ctx.emit(p.upgraded, thingId);
      }
    }
  },
);

/** 성에서 길로 이어진 칸을 찾아 cell.linked·thing.linked 를 쓴다. 이어진 길·다리 옆의 건물과 밭, 이어진 밭 옆의 밭이 이어진 것이다 */
function link(ctx: Ctx, g: Grid): boolean[] {
  const n = g.cols * g.rows, linked = new Array<boolean>(n).fill(false), queue: number[] = [];
  for (let i = 0; i < n; i++) if (g.thing[i] && strField(ctx, g.thing[i], F.thing.kind) === "keep") (linked[i] = true), queue.push(i);
  const kind = (i: number) => strField(ctx, g.cell[i], F.cell.kind);
  while (queue.length) {
    const i = queue.shift()!, c = i % g.cols, r = (i - c) / g.cols;
    const from = kind(i);
    for (const s of SIDES) {
      const nc = c + s.dc, nr = r + s.dr;
      if (!inside(g, nc, nr)) continue;
      const j = nr * g.cols + nc;
      if (linked[j]) continue;
      const k = kind(j), thing = g.thing[j] ? strField(ctx, g.thing[j], F.thing.kind) : "";
      const fromWay = from === "road" || from === "bridge" || (g.thing[i] !== 0 && strField(ctx, g.thing[i], F.thing.kind) === "keep");
      // 길은 길에서 이어지고, 건물과 밭은 길(성 포함)에서 닿으면 이어진다. 밭은 이어진 밭에서 다시 이어진다
      if ((k === "road" || k === "bridge") && fromWay) (linked[j] = true), queue.push(j);
      else if (k === "field" && (fromWay || from === "field")) (linked[j] = true), queue.push(j);
      else if (thing && !NATURE.includes(thing) && fromWay) linked[j] = true;
    }
  }
  for (let i = 0; i < n; i++) {
    if (g.cell[i]) ctx.setField(g.cell[i], F.cell.linked, linked[i]);
    if (g.thing[i]) ctx.setField(g.thing[i], F.thing.linked, linked[i]);
  }
  return linked;
}

const runTown = system(
  {
    ...gridShape,
    dayTicks: num("하루 (생산·소비 한 번) 틱"),
    growTicks: num("농사철 (봄~가을) 틱"),
    winterTicks: num("겨울 틱"),
    years: num("이 해가 지나도록 성을 못 다 지으면 진다"),
    farm: obj({ food: num("이어지고 일꾼이 있는 밭 하나가 하루에 내는 식량 (농사철만)"), workers: num(), millBonus: num("풍차 옆 밭의 추가 식량") }),
    smithy: obj({ workers: num(), wood: num("대장간 하나가 하루에 쓰는 목재"), gold: num("하루에 쓴 목재로 버는 금"), reserve: num("목재가 이만큼 넘을 때만 쓴다 (짓기에 쓸 목재를 남긴다)") }),
    chop: obj({ workers: num("나무·선인장·바위 하나를 하루에 거두는 사람 수"), tree: num("나무 하나의 목재"), cactus: num("선인장 하나의 목재"), rock: num("바위 하나의 돌") }),
    sproutTicks: num("봄이 되어 갈아 둔 밭에 싹이 트는 틱 (cropStage 0 → 1, 농사철 반이면 2 익음)"),
    freezeTicks: num("겨울이 되어 강이 얼기까지 틱 (vars.frozen)"),
    keepStages: arr(num(), "성 단계마다 탑 그림 번호 (vars.keepStage 가 buildTicks 마다 하나씩 따라 올라간다)"),
    buildTicks: num("탑 그림 한 장을 짓는 틱"),
    countTicks: num("사람 수·일꾼 표시를 새로 세는 틱 (생산·소비는 하루에 한 번)"),
    msgTicks: num("알림 글을 보여 주는 틱"),
    regrowLooks: obj({ tree: num(), cactus: num() }, "새로 자란 나무·선인장의 그림 가짓수 (thing.variant)"),
    regrow: num("농사철 하루마다 나무(모래에는 선인장)가 하나 자랄 확률"),
    wildSeed: num("자랄 자리를 숲 옆 대신 지도 아무 데서 고를 확률 (숲이 다 베여도 다시 자란다)"),
    houseCap: num("이어진 집 하나가 늘리는 최대 인구"),
    keepCap: num("성 단계마다 늘어나는 최대 인구"),
    eat: num("이만큼의 사람이 하루에 식량 1"),
    tax: num("이만큼의 사람이 하루에 금 1"),
    maxLevel: num("이 성 단계가 되면 이긴다"),
    seasonturn: emits(),
    starved: emits(),
    harvested: emits(),
  },
  "계절을 돌리고 (농사철 → 겨울 → 다음 해, 밭 싹·강 얼음), 성 탑을 한 장씩 짓고, 하루마다 이어진 밭·거둘 표시(thing.marked)·대장간 순서로 일꾼을 나눠 식량·목재·돌·금을 만들고, 숲을 조금 키우고, 사람이 먹고 세금을 내고, 식량이 있으면 사람이 늘고 없으면 떠난다. 성 maxLevel 이면 이기고, 사람이 없거나 years 해가 지나면 진다",
  (ctx, p) => {
    const v = vars(ctx.game);
    const stage = p.keepStages[Math.min(v[V.keepLevel], p.keepStages.length) - 1];
    if (v[V.keepLevel] >= p.maxLevel && v[V.keepStage] >= stage && !v[V.dirty]) return void (ctx.game.status = "won"); // 다 지은 성을 한 틱 그린 뒤
    if (v[V.keepStage] < stage && ctx.game.sceneTick % p.buildTicks === 0) (v[V.keepStage] += 1), (v[V.dirty] = true);
    if (v[V.msgTicks] > 0 && --v[V.msgTicks] === 0) v[V.msg] = "";
    // 계절
    v[V.seasonTicks] += 1;
    const half = p.growTicks / 2;
    if (!v[V.winter] && v[V.seasonTicks] >= p.growTicks) {
      (v[V.winter] = true), (v[V.seasonTicks] = 0), (v[V.seasonName] = "겨울"), (v[V.dirty] = true);
      ctx.emit(p.seasonturn);
    } else if (v[V.winter] && v[V.seasonTicks] >= p.winterTicks) {
      (v[V.winter] = false), (v[V.seasonTicks] = 0), (v[V.seasonName] = "봄"), (v[V.dirty] = true);
      v[V.year] += 1;
      ctx.emit(p.seasonturn);
      if (v[V.year] > p.years) return void (ctx.game.status = "lost");
    }
    if (!v[V.winter]) v[V.seasonName] = v[V.seasonTicks] < half ? "봄" : "여름";
    const crop = v[V.winter] || v[V.seasonTicks] < p.sproutTicks ? 0 : v[V.seasonTicks] < half ? 1 : 2;
    const frozen = v[V.winter] && v[V.seasonTicks] >= p.freezeTicks;
    if (crop !== v[V.cropStage] || frozen !== v[V.frozen]) (v[V.cropStage] = crop), (v[V.frozen] = frozen), (v[V.dirty] = true);
    // 하루. 사람 수·일꾼 표시는 countTicks 마다 새로 센다 (생산·소비는 하루에 한 번)
    const day = ++v[V.dayTicks] >= p.dayTicks;
    if (!day && ctx.game.sceneTick % p.countTicks !== 0) return;
    const g = readGrid(ctx, p.cols, p.rows, p.size);
    let houses = 0, farms: number[] = [], smithies = 0, walls = 0;
    const n = g.cols * g.rows;
    const mills = new Set<number>();
    for (let i = 0; i < n; i++) {
      const th = g.thing[i];
      if (th && boolField(ctx, th, F.thing.linked)) {
        const k = strField(ctx, th, F.thing.kind);
        if (k === "house") houses += 1;
        else if (k === "smithy") smithies += 1;
        else if (k === "mill") mills.add(i);
      }
      if (th && strField(ctx, th, F.thing.kind) === "wall") walls += 1;
      if (g.cell[i] && strField(ctx, g.cell[i], F.cell.kind) === "field" && boolField(ctx, g.cell[i], F.cell.linked)) farms.push(i);
    }
    v[V.walls] = walls;
    v[V.popCap] = p.keepCap * v[V.keepLevel] + p.houseCap * houses;
    // 일꾼: 밭 먼저, 그다음 대장간
    let free = v[V.pop];
    const staffedFarms = farms.filter(() => (free >= p.farm.workers ? ((free -= p.farm.workers), true) : false));
    // 그다음 일 없는 사람이 표시된 나무·바위를 하루에 하나씩 거둔다
    const marked = g.thing.filter((id) => id && boolField(ctx, id, F.thing.marked));
    const choppers = Math.min(marked.length, Math.floor(free / p.chop.workers));
    free -= choppers * p.chop.workers;
    let staffedSmithies = 0;
    for (let i = 0; i < smithies; i++) if (free >= p.smithy.workers) (free -= p.smithy.workers), (staffedSmithies += 1);
    v[V.jobs] = v[V.pop] - free;
    v[V.queue] = marked.length;
    if (!day) return;
    v[V.dayTicks] = 0;
    if (!v[V.winter])
      for (const i of staffedFarms) {
        const c = i % g.cols, r = (i - c) / g.cols;
        let near = false;
        for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) if (inside(g, c + dc, r + dr) && mills.has((r + dr) * g.cols + c + dc)) near = true;
        v[V.food] += p.farm.food + (near ? p.farm.millBonus : 0);
      }
    for (let i = 0; i < staffedSmithies; i++) if (v[V.wood] > p.smithy.reserve) (v[V.wood] -= p.smithy.wood), (v[V.gold] += p.smithy.gold);
    // 숲이 자란다: 농사철에 나무 옆 빈 풀밭, 가끔은 (숲이 다 베여도) 아무 빈 땅에 새 나무 (모래에는 선인장). 길·밭 바로 옆에는 자라지 않는다
    const trees = g.thing.map((id, i) => (id && strField(ctx, id, F.thing.kind) === "tree" ? i : -1)).filter((i) => i >= 0);
    if (!v[V.winter] && ctx.rng.next() < p.regrow) {
      const nearTree = trees.length > 0 && ctx.rng.next() >= p.wildSeed;
      const i = nearTree ? trees[ctx.rng.int(0, trees.length - 1)] : ctx.rng.int(0, n - 1), s = SIDES[ctx.rng.int(0, 3)];
      const c = (i % g.cols) + (nearTree ? s.dc : 0), r = Math.floor(i / g.cols) + (nearTree ? s.dr : 0);
      const ground = kindAt(ctx, g, c, r), busy = SIDES.some((d) => ["road", "bridge", "field"].includes(kindAt(ctx, g, c + d.dc, r + d.dr)));
      if (inside(g, c, r) && !g.thing[r * g.cols + c] && (ground === "grass" || ground === "sand") && !busy) {
        const th = ctx.spawn(ground === "sand" ? "cactus" : "tree", { pos: centerOf(g, c, r) });
        ctx.setField(th, F.thing.col, c), ctx.setField(th, F.thing.row, r), ctx.setField(th, F.thing.variant, ctx.rng.int(1, ground === "sand" ? p.regrowLooks.cactus : p.regrowLooks.tree));
        v[V.dirty] = true;
      }
    }
    for (const id of marked.slice(0, choppers)) {
      const k = strField(ctx, id, F.thing.kind);
      if (k === "tree") v[V.wood] += p.chop.tree;
      else if (k === "cactus") v[V.wood] += p.chop.cactus;
      else v[V.stone] += p.chop.rock;
      ctx.emit(p.harvested, id);
      ctx.destroy(id);
      v[V.dirty] = true;
    }
    v[V.gold] += Math.floor(v[V.pop] / p.tax);
    const eat = Math.ceil(v[V.pop] / p.eat);
    if (v[V.food] >= eat) {
      v[V.food] -= eat;
      if (v[V.pop] < v[V.popCap]) v[V.pop] += 1;
      else if (v[V.pop] > v[V.popCap]) v[V.pop] -= 1; // 집을 허물면 떠난다
    } else {
      v[V.food] = 0;
      v[V.pop] -= 1;
      v[V.msg] = "식량이 모자라 사람이 떠나요!";
      v[V.msgTicks] = p.msgTicks;
      ctx.emit(p.starved);
      if (v[V.pop] <= 0) ctx.game.status = "lost";
    }
  },
);

const lookShape = obj({ spring: str("봄 그림 이름 앞부분"), winter: str("겨울 그림 이름 앞부분"), sand: str("사막 땅(cell.sand)의 그림 이름 앞부분 (겨울에도 같다)") });

const dressTown = system(
  {
    ...gridShape,
    ground: lookShape,
    road: lookShape,
    river: lookShape,
    thaw: str("얼기 전 겨울 강 그림 이름 앞부분 (vars.frozen 이면 river.winter)"),
    tree: lookShape,
    rock: lookShape,
    rockLooks: num("풀밭 바위 그림(rock.spring) 가짓수: thing.variant 가 이를 넘으면 pebbles 그림"),
    pebbles: str("풀밭 작은 돌무더기 그림 이름 앞부분 (번호는 variant − rockLooks)"),
    decor: lookShape,
    crops: arr(str(), "밭 곡식 그림 이름 앞부분 (칸마다 번갈아, vars.cropStage 1 자라는 중 · 2 익음)"),
    plowed: ref("picture", "갈아 둔 밭 (cropStage 0)"),
    fallow: ref("picture", "겨울 밭"),
    cactus: str("선인장 그림 이름 앞부분"),
    walls: str("성벽 그림 이름 앞부분"),
    wallJoins: arr(num(), "이웃 성벽 비트(−x 1, −y 2, +y 4, +x 8) → 성벽 그림 번호 (16칸)"),
    windows: pair(num(), "창이 난 곧은 벽 그림 번호 [y 로 곧은 벽 대신, x 로 곧은 벽 대신]"),
    windowEvery: num("곧은 벽 몇 칸마다 창을 낼까 (col + row 기준)"),
    gates: pair(num(), "성문 그림 번호 [길이 y 로 지날 때, x 로 지날 때]"),
    joins: arr(num(), "이웃 비트(−x 1, −y 2, +y 4, +x 8) → 길 그림 번호 (16칸)"),
    riverJoins: arr(num(), "같은 방식의 강 그림 번호 (곧은 강 두 장이 길과 번호가 바뀌어 있다)"),
    bridges: pair(num(), "다리 그림 번호 [x 방향 길, y 방향 길]"),
    houses: arr(str(), "집 모양 (thing.style 번째) 그림 이름 앞부분. 뒤에 _문 방향 번호"),
    doors: arr(num(), "길이 있는 쪽(SIDES 순서: −x, −y, +y, +x) → 집 그림 번호"),
    smithyDoors: arr(num(), "같은 방식의 대장간 그림 번호"),
    colors: arr(str(), "풍차·대장간 색 (thing.style 번째 % 개수)"),
    towers: str("성 그림 이름 앞부분: <towers>_<깃발 색>_<vars.keepStage>"),
    unlinkedAlpha: num("길로 이어지지 않은 건물의 투명도"),
    markedAlpha: num("거둘 표시가 붙은 나무·바위의 투명도"),
    smokeEvery: num("이어진 집이 연기를 피우는 평균 틱"),
    smokeCheck: num("연기를 피울지 정하는 틱 간격"),
    smokeAt: pair(num(), "집 pos 에서 연기가 나는 자리 [x, y] (바닥 px)"),
  },
  "그림 고르기: dirty 일 때 성에서 길로 이어진 칸(cell.linked·thing.linked)을 다시 찾고, 계절·땅(풀밭·사막)·이웃에 맞춰 바닥(풀밭·모래·길·강·다리·밭)·나무·선인장·바위·장식·집 방향·성벽·성문·깃발 색 성 그림을 바꾸고, 길로 이어지지 않은 건물은 흐리게. 이어진 집은 가끔 연기를 피운다",
  (ctx, p) => {
    const v = vars(ctx.game);
    const g = readGrid(ctx, p.cols, p.rows, p.size);
    // 연기 (계절과 무관하게 smokeCheck 틱마다)
    for (let i = 0; i < g.thing.length && ctx.game.sceneTick % p.smokeCheck === 0; i++) {
      const th = g.thing[i];
      if (!th || strField(ctx, th, F.thing.kind) !== "house" || !boolField(ctx, th, F.thing.linked)) continue;
      if (ctx.rng.next() * p.smokeEvery >= p.smokeCheck) continue;
      const l = ctx.locate(th);
      if (l) ctx.spawn("smoke", { pos: { x: core(l.t).x[l.row] + p.smokeAt[0], y: core(l.t).y[l.row] + p.smokeAt[1] } });
    }
    if (!v[V.dirty]) return;
    v[V.dirty] = false;
    const links = link(ctx, g);
    const w = v[V.winter];
    const name = (s: { spring: string; winter: string; sand: string }, sand = false) => (sand ? s.sand : w ? s.winter : s.spring);
    const kind = (c: number, r: number) => kindAt(ctx, g, c, r);
    const isWall = (c: number, r: number) => thingAt(ctx, g, c, r) === "wall";
    const isWay = (c: number, r: number) => kind(c, r) === "road" || kind(c, r) === "bridge";
    for (let r = 0; r < g.rows; r++)
      for (let c = 0; c < g.cols; c++) {
        const i = r * g.cols + c, id = g.cell[i], k = kind(c, r), sand = boolField(ctx, id, F.cell.sand);
        let mask = 0;
        if (k === "road" || k === "bridge") for (const s of SIDES) (kind(c + s.dc, r + s.dr) === "road" || kind(c + s.dc, r + s.dr) === "bridge") && (mask |= s.bit);
        // 강은 지도 밖(바닥 없는 칸)으로도 흘러 나간다
        if (k === "river") for (const s of SIDES) ["river", "bridge", ""].includes(kind(c + s.dc, r + s.dr)) && (mask |= s.bit);
        const along = ["river", ""].includes(kind(c, r - 1)) || ["river", ""].includes(kind(c, r + 1)) ? 0 : 1; // 강이 y 로 흐르면 다리는 x 방향
        const river = sand ? p.river.sand : !w ? p.river.spring : v[V.frozen] ? p.river.winter : p.thaw;
        const sprite =
          k === "road"
            ? `${name(p.road, sand)}_${p.joins[mask]}`
            : k === "river"
              ? `${river}_${p.riverJoins[mask]}`
              : k === "bridge"
                ? `${river}_${p.bridges[along]}`
                : k === "field"
                  ? w
                    ? p.fallow
                    : v[V.cropStage] === 0
                      ? p.plowed
                      : `${p.crops[(c + r) % p.crops.length]}_${v[V.cropStage]}`
                  : name(p.ground, sand);
        setSprite(ctx, id, sprite);
        const th = g.thing[i];
        if (!th) continue;
        const tk = strField(ctx, th, F.thing.kind), style = numField(ctx, th, F.thing.style), linked = links[i];
        // 문은 길이 있는 쪽으로 (없으면 지금 그대로)
        const door = SIDES.findIndex((s) => isWay(c + s.dc, r + s.dr));
        if (door >= 0) ctx.setField(th, F.thing.variant, door + 1);
        const dir = door >= 0 ? door : numField(ctx, th, F.thing.variant) - 1;
        const color = p.colors[style % p.colors.length], variant = numField(ctx, th, F.thing.variant);
        let wallMask = 0;
        if (tk === "wall") for (const s of SIDES) isWall(c + s.dc, r + s.dr) && (wallMask |= s.bit);
        // 곧은 벽: 이웃 성벽이 y 쪽(−y·+y)에만 있으면 0, x 쪽에만 있으면 1, 아니면 -1 (창을 낼 수 없다)
        const only = (bits: number) => wallMask !== 0 && (wallMask & ~bits) === 0;
        const wall = p.wallJoins[wallMask], straight = only(SIDES[1].bit | SIDES[2].bit) ? 0 : only(SIDES[0].bit | SIDES[3].bit) ? 1 : -1;
        const windowed = straight >= 0 && (c + r) % p.windowEvery === 0;
        const pic =
          tk === "tree"
            ? `${name(p.tree, sand)}_${variant}`
            : tk === "cactus"
              ? `${p.cactus}_${variant}`
              : tk === "rock"
                ? sand
                  ? `${p.rock.sand}_${variant}`
                  : variant > p.rockLooks
                    ? `${p.pebbles}_${variant - p.rockLooks}`
                    : `${p.rock.spring}_${variant}`
                : tk === "wall"
                  ? `${p.walls}_${k === "road" ? p.gates[isWay(c - 1, r) || isWay(c + 1, r) ? 1 : 0] : windowed ? p.windows[straight === 0 ? 0 : 1] : wall}`
                  : tk === "house"
                ? `${p.houses[style % p.houses.length]}_${p.doors[dir]}`
                    : tk === "smithy"
                      ? `smithy_${color}_${p.smithyDoors[dir]}`
                      : tk === "mill"
                        ? `mill_${color}`
                        : `${p.towers}_${p.colors[v[V.banner] % p.colors.length]}_${v[V.keepStage]}`;
        setSprite(ctx, th, pic);
        ctx.setField(th, F.look.alpha, NATURE.includes(tk) ? (boolField(ctx, th, F.thing.marked) ? p.markedAlpha : 1) : linked || tk === "wall" ? 1 : p.unlinkedAlpha);
      }
    for (const t of ctx.tables(C.decor)) {
      const variant = numCol(t, F.decor.variant), sand = fieldCol(t, F.decor.sand), cc = core(t);
      for (let i = 0; i < t.ids.length; i++) cc.sprite[i] = `${name(p.decor, sand?.[i] === true)}_${variant?.[i] ?? 1}`;
    }
  },
);

export const systems: SystemRegistry = { setupTown, pickBanner, panCamera, useTools, runTown, dressTown };
