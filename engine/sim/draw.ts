// 그리기 목록: State 를 읽어 "무엇을 어디에 그릴지"만 정한다 (백엔드 무관). WebGPU 렌더러가 그리고, 나중에 3D 백엔드도 같은 계약을 쓴다.
// DOM 을 모른다 (시뮬레이션과 같은 sim 층).
import { viewSize } from "./camera.ts";
import { core, fieldCol, numCol, type Table } from "./ecs.ts";
import { renderText } from "./locale.ts";
import { numVar } from "./vars.ts";
import { cosSin } from "./math.ts";
import { resolvePrefab } from "./prefabs.ts";
import { sceneDef } from "./world.ts";
import type { AnimDef, BackdropDef, Blend, GameDef, HudItem, ImageSpriteDef, PixelSpriteDef, SpriteDef, State, Vec } from "./types.ts";

/** 섞는 방식 이름들 (Blend, 검증기·렌더러가 쓴다) */
export const BLEND_MODES: readonly Blend[] = ["normal", "add", "multiply", "screen"];

/** 그리기 명령. 좌표는 화면 px (world 층은 카메라가 이미 빠진 값). alpha: 투명도 0..1 (없으면 1), angle: 상자 가운데를 기준으로 돌리는 각도 (도, 시계 방향, 없으면 0), blend: 섞는 방식 (없으면 normal) */
export type DrawCmd =
  | { k: "rect"; x: number; y: number; w: number; h: number; color: string; alpha?: number; angle?: number; blend?: Blend }
  | { k: "circle"; x: number; y: number; r: number; color: string; ring?: number; alpha?: number; blend?: Blend } // ring: 고리 굵기 (없으면 채움)
  | { k: "line"; x: number; y: number; x2: number; y2: number; width: number; color: string; alpha?: number; blend?: Blend }
  | { k: "sprite"; sprite: PixelSpriteDef | ImageSpriteDef; x: number; y: number; w: number; h: number; flip?: boolean; alpha?: number; angle?: number; blend?: Blend }
  /** 후처리 파문 (그리지 않고 post 가 화면을 일그러뜨린다). r: 지금 반지름 px, strength: 세기 px */
  | { k: "ripple"; x: number; y: number; r: number; strength: number }
  | { k: "vgradient"; x: number; y: number; w: number; h: number; colors: string[] }
  | { k: "text"; text: string; x: number; y: number; size: number; color: string; align: "left" | "center"; shadow: boolean; alpha?: number };

/** 한 프레임. 명령은 순서대로 그린다 (뒤가 위) */
export interface Frame {
  width: number;
  height: number;
  cmds: DrawCmd[];
}

/** 엔티티(코어 열 sprite·animStart)가 지금 그려야 할 스프라이트. sprite 가 애니메이션 이름이면 tick(그 씬의 sceneTick)으로 프레임을 고른다 (State 만 읽음) */
export function currentSprite(def: GameDef, sprite: string | null, animStart: number | null, tick: number): SpriteDef | undefined {
  if (!sprite) return undefined;
  const an = def.animations?.[sprite];
  if (!an) return def.sprites?.[sprite];
  return def.sprites?.[an.frames[animFrame(an, ((tick - (animStart ?? 0)) * 1000) / def.tickRate)]];
}

/** 애니메이션을 시작한 지 ms 가 지났을 때의 프레임 번호. loop 가 false 면 마지막 프레임에서 멈춘다 */
export function animFrame(an: AnimDef, ms: number): number {
  const n = an.frames.length, d = an.frameMs;
  if (typeof d === "number") {
    const f = Math.floor(ms / d);
    return an.loop === false ? Math.max(0, Math.min(f, n - 1)) : ((f % n) + n) % n;
  }
  let total = 0;
  for (let i = 0; i < n; i++) total += d[i];
  if (an.loop === false && ms >= total) return n - 1;
  let t = an.loop === false ? Math.max(0, ms) : ((ms % total) + total) % total;
  for (let i = 0; i < n - 1; i++) {
    if (t < d[i]) return i;
    t -= d[i];
  }
  return n - 1;
}

/** 그림의 원본 크기 (px): 픽셀아트는 격자, 벡터는 size, PNG 조각은 frame */
export function spriteSize(sp: SpriteDef): Vec {
  if ("image" in sp) return { x: sp.frame[2], y: sp.frame[3] };
  return "shapes" in sp ? sp.size : { x: sp.pixels[0].length, y: sp.pixels.length };
}

/** 엔티티의 look 을 그리기에 쓰는 꼴로: (px, py) 를 중심으로 angle 도 돌리고 alpha 로 비친다 */
export interface Look {
  alpha: number;
  blend?: Blend;
  angle: number;
  px: number;
  py: number;
}

/** 점 (x, y) 를 look 의 중심 둘레로 돌린 자리 */
function turned(look: Look, cs: [number, number], x: number, y: number): [number, number] {
  const dx = x - look.px, dy = y - look.py;
  return [look.px + dx * cs[0] - dy * cs[1], look.py + dx * cs[1] + dy * cs[0]];
}

/** 그림을 (x,y,w,h) 상자에 그리는 명령. 픽셀아트·PNG 조각은 sprite 하나, 벡터는 선·원으로 펼친다 (flip: 좌우 반전, look: 돌리기·투명도, 반전한 뒤 돌린다) */
export function pictureCmds(out: DrawCmd[], sp: SpriteDef, x: number, y: number, w: number, h: number, flip = false, look?: Look) {
  const fade = { ...(look && look.alpha !== 1 ? { alpha: look.alpha } : {}), ...(look?.blend ? { blend: look.blend } : {}) };
  const cs = look && look.angle !== 0 ? cosSin(look.angle) : undefined;
  const at = (px: number, py: number): [number, number] => (look && cs ? turned(look, cs, px, py) : [px, py]);
  if (!("shapes" in sp)) {
    if (!look || !cs) return void out.push({ k: "sprite", sprite: sp, x, y, w, h, flip, ...fade });
    const [mx, my] = at(x + w / 2, y + h / 2); // 상자 가운데를 옮기고, 상자는 그 자리에서 돈다
    return void out.push({ k: "sprite", sprite: sp, x: mx - w / 2, y: my - h / 2, w, h, flip, ...fade, angle: look.angle });
  }
  const sx = w / sp.size.x, sy = h / sp.size.y, sw = (sx + sy) / 2;
  const px = (v: number) => x + (flip ? sp.size.x - v : v) * sx;
  for (const s of sp.shapes) {
    if (s.circle) {
      const [cx, cy, r] = s.circle;
      const [ax, ay] = at(px(cx), y + cy * sy);
      out.push({ k: "circle", x: ax, y: ay, r: r * sw, color: s.color, ...(s.width ? { ring: s.width * sw } : {}), ...fade });
      continue;
    }
    const p = s.line ?? [];
    const n = p.length / 2;
    for (let i = 0; i < (s.closed ? n : n - 1); i++) {
      const j = (i + 1) % n;
      const [ax, ay] = at(px(p[i * 2]), y + p[i * 2 + 1] * sy), [bx, by] = at(px(p[j * 2]), y + p[j * 2 + 1] * sy);
      out.push({ k: "line", x: ax, y: ay, x2: bx, y2: by, width: (s.width ?? 1) * sw, color: s.color, ...fade });
    }
  }
}

/** 0..1 결정론적 해시 (별 위치 등) */
const hash01 = (n: number) => {
  let h = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

/** cam: 배율 1 이었다면의 카메라 좌상단 (같은 곳을 가운데에 둔). 레이어는 화면 가운데를 기준으로 1 + (zoom − 1) × parallax 배 (먼 레이어일수록 덜 커진다) */
function backdrop(out: DrawCmd[], def: GameDef, bd: BackdropDef, cam: Vec, zoom: number, t: number, w: number, h: number) {
  const sky = bd.sky ?? [def.world.background];
  out.push(sky.length > 1 ? { k: "vgradient", x: 0, y: 0, w, h, colors: sky } : { k: "rect", x: 0, y: 0, w, h, color: sky[0] });
  if (bd.stars) {
    const { count, colors, speed = 0, size = 2 } = bd.stars;
    for (let i = 0; i < count; i++) {
      const depth = 0.3 + hash01(i * 3 + 2) * 0.7; // 가까운 별일수록 빠르고 크게
      const x = hash01(i * 3) * w;
      const y = (((hash01(i * 3 + 1) * h + t * speed * depth) % h) + h) % h;
      const s = Math.max(1, Math.round(size * depth));
      out.push({ k: "rect", x: Math.round(x), y: Math.round(y), w: s, h: s, color: colors[i % colors.length] });
    }
  }
  for (const l of bd.layers ?? []) {
    const sp = def.sprites?.[l.sprite];
    if (!sp) continue;
    const par = l.parallax ?? 0.5, ze = Math.max(0.1, 1 + (zoom - 1) * par); // 하한: parallax 가 1 보다 큰 앞 레이어도 줌 아웃에서 크기가 0·음수가 되지 않게
    const scale = (l.scale ?? 1) * ze;
    const sz = spriteSize(sp);
    const sw = sz.x * scale, sh = sz.y * scale;
    const period = sw + (l.gap ?? 0) * ze;
    const off = (cam.x * par - t * (l.drift ?? 0) - (l.x ?? 0) + w / 2) * ze - w / 2;
    const start = -(((off % period) + period) % period);
    const y = Math.round((l.y - cam.y * par - h / 2) * ze + h / 2);
    // 양 끝을 따로 반올림한다: 줌으로 크기가 소수가 되어도 이어 붙인 그림 사이·그림과 아래 채움 사이에 틈(뒤 레이어가 비치는 줄)이 없다
    const bottom = Math.round(y + sh);
    for (let x = start; x < w; x += period) pictureCmds(out, sp, Math.round(x), y, Math.round(x + sw) - Math.round(x), bottom - y);
    if (l.fillBelow) out.push({ k: "rect", x: 0, y: bottom, w, h: h - bottom, color: l.fillBelow });
  }
}

/** HUD 글자 너비 측정기 (브라우저가 준다. 없으면 대략값) */
export type MeasureText = (text: string, size: number) => number;
const roughMeasure: MeasureText = (text, size) => text.length * size * 0.6;

function hud(out: DrawCmd[], def: GameDef, s: State, h: HudItem, measure: MeasureText) {
  const size = h.size ?? 16;
  const icon = h.icon && def.sprites?.[h.icon];
  const iconW = icon ? size * 1.25 : 0;
  if (h.repeat && icon) {
    const n = Math.max(0, Math.floor(numVar(s.vars, h.repeat)));
    const total = n * (iconW + 2);
    let x = h.align === "right" ? h.x - total : h.align === "center" ? h.x - total / 2 : h.x;
    for (let i = 0; i < n; i++, x += iconW + 2) pictureCmds(out, icon, Math.round(x), Math.round(h.y - size), iconW, iconW);
    return;
  }
  if (h.bar) {
    const b = h.bar, max = numVar(s.vars, b.max);
    const f = max > 0 ? Math.min(1, Math.max(0, numVar(s.vars, b.value) / max)) : 0;
    if (b.back) out.push({ k: "rect", x: h.x, y: h.y, w: b.w, h: b.h, color: b.back });
    if (f > 0) out.push({ k: "rect", x: h.x, y: h.y, w: b.w * f, h: b.h, color: h.color ?? "#fff" });
    return;
  }
  const text = renderText(def, s.vars, h.text ?? "");
  const tw = measure(text, size) + (icon ? iconW + 4 : 0);
  let x = h.align === "right" ? h.x - tw : h.align === "center" ? h.x - tw / 2 : h.x;
  if (icon) {
    pictureCmds(out, icon, Math.round(x), Math.round(h.y - size), iconW, iconW);
    x += iconW + 4;
  }
  out.push({ k: "text", text, x, y: h.y, size, color: h.color ?? "#fff", align: "left", shadow: true });
}

/**
 * 상태 → 그리기 목록 (읽기 전용). 카메라는 s.camera, opts.shake: 화면 흔들림 오프셋, opts.world: 현재 씬의 월드 좌표로 추가할 명령 (파티클), opts.measure: 글자 너비.
 * 아래에 깔린 씬(s.below)부터 차례로 그리고 현재 씬을 맨 위에 덧그린다. 씬마다 자기 카메라와 자기 시계(sceneTick)를 쓰므로 멈춘 씬의 애니메이션은 멈춘 프레임에 서 있다
 */
export function buildFrame(baseDef: GameDef, s: State, opts: { shake?: Vec; world?: DrawCmd[]; measure?: MeasureText } = {}): Frame {
  const { width, height } = viewSize(baseDef);
  const out: DrawCmd[] = [];
  const measure = opts.measure ?? roughMeasure;
  const layers = [...s.below, s];
  layers.forEach((l, i) => {
    const top = i === layers.length - 1;
    // 맨 아래 씬은 씬이 적용된 정의대로 전부, 올린 씬은 바탕을 칠하지 않고 backdrop·tilemap·hud 를 이 씬에 직접 적은 것만 (게임에서 물려받은 것으로 아래 씬을 덮지 않게)
    const def = sceneDef(baseDef, l.scene), own = i === 0 ? def : (baseDef.scenes?.[l.scene] ?? {});
    const cam = l.camera, zoom = cam.zoom;
    // 화면 px = (월드 − 카메라) × zoom. 흔들림은 화면 px 이다. 배율 1 이면 카메라를 정수로 맞춰 픽셀아트가 번지지 않는다
    const sx = opts.shake?.x ?? 0, sy = opts.shake?.y ?? 0;
    const cx = zoom === 1 ? Math.round(cam.x + sx) : cam.x + sx / zoom, cy = zoom === 1 ? Math.round(cam.y + sy) : cam.y + sy / zoom;
    // 배경은 판 전체 시계(s.tick)로 흐른다: 씬을 다시 시작해도 구름·별이 튀지 않고, 멈춘 씬 뒤에서도 흐른다. 엔티티 애니메이션은 씬의 시계
    if (own.backdrop) backdrop(out, def, own.backdrop, { x: cx + (width / zoom - width) / 2, y: cy + (height / zoom - height) / 2 }, zoom, s.tick / def.tickRate, width, height);
    else if (i === 0) out.push({ k: "rect", x: 0, y: 0, w: width, h: height, color: def.world.background });

    // 월드 층: 화면 좌표로 바로 넣는다 (명령을 다시 복사하지 않는다)
    const tm = own.tilemap;
    if (tm) {
      const ts = tm.tileSize;
      const x0 = Math.floor(cx / ts), x1 = Math.ceil((cx + width / zoom) / ts);
      const y0 = Math.floor(cy / ts), y1 = Math.ceil((cy + height / zoom) / ts);
      for (let ty = y0; ty < y1; ty++)
        for (let tx = x0; tx < x1; tx++) {
          const tile = tm.legend[tm.rows[ty]?.[tx] ?? " "];
          if (!tile) continue; // 프리팹 마커 칸도 sprite·color 가 있으면 바닥으로 그린다
          const sp = tile.sprite && def.sprites?.[tile.sprite];
          // 칸의 두 끝을 따로 반올림한다: 배율이 정수가 아니어도 이웃 칸과 틈·겹침이 없다
          const x = Math.round((tx * ts - cx) * zoom), y = Math.round((ty * ts - cy) * zoom);
          const w = Math.round(((tx + 1) * ts - cx) * zoom) - x, h = Math.round(((ty + 1) * ts - cy) * zoom) - y;
          if (sp) pictureCmds(out, sp, x, y, w, h);
          else if (tile.color) out.push({ k: "rect", x, y, w, h, color: tile.color });
        }
    }
    entityCmds(out, def, l.ecs, l.sceneTick, s.vars, measure, cx, cy, zoom, width, height);
    if (top) for (const c of opts.world ?? []) out.push(toScreen(c, cx, cy, zoom)); // 펼치기(...)는 수만 개에서 스택 한계를 넘는다

    // 화면 층: HUD (값은 지금의 vars)
    for (const h of own.hud ?? []) hud(out, def, s, h, measure);
  });
  // 결과 문구
  if (s.status !== "playing") {
    out.push({ k: "rect", x: 0, y: 0, w: width, h: height, color: "#000", alpha: 0.6 });
    out.push({ k: "text", text: s.status === "won" ? "YOU WIN" : "GAME OVER", x: width / 2, y: height / 2, size: 32, color: "#fff", align: "center", shadow: true });
    out.push({ k: "text", text: "R 키 또는 탭하여 재시작", x: width / 2, y: height / 2 + 32, size: 16, color: "#fff", align: "center", shadow: true });
  }
  return { width, height, cmds: out };
}

/** 엔티티 → 그리기 명령 (화면 좌표). 열을 바로 읽고(엔티티 객체를 만들지 않는다), 프리팹 z 순(같으면 번호 순)으로, 화면 밖은 건너뛴다. tick: 애니메이션·깜빡임 프레임을 고르는 그 씬의 sceneTick */
function entityCmds(out: DrawCmd[], def: GameDef, ecs: State["ecs"], tick: number, vars: State["vars"], measure: MeasureText, cx: number, cy: number, zoom: number, width: number, height: number) {
  const look = new Map<string, { z: number }>(); // 프리팹 → 그리기 전용 값 (이 프레임 동안)
  const lookOf = (prefab: string) => {
    let v = look.get(prefab);
    if (!v) look.set(prefab, (v = { z: resolvePrefab(def, prefab)?.z ?? 0 }));
    return v;
  };
  // 행마다 (테이블, 행, z, 번호)를 나란한 배열에 모으고 순서 색인만 정렬한다. 이미 순서대로면(테이블 하나·z 하나) 정렬하지 않는다
  const tabs: Table[] = [], rows: number[] = [], zs: number[] = [], ids: number[] = [];
  let sorted = true;
  for (const t of ecs.tables) {
    const prefab = core(t).prefab;
    for (let r = 0; r < t.ids.length; r++) {
      const z = lookOf(prefab[r]).z, id = t.ids[r], n = ids.length;
      if (n && (zs[n - 1] > z || (zs[n - 1] === z && ids[n - 1] > id))) sorted = false;
      tabs.push(t), rows.push(r), zs.push(z), ids.push(id);
    }
  }
  const order = ids.map((_, i) => i);
  if (!sorted) order.sort((a, b) => zs[a] - zs[b] || ids[a] - ids[b]);
  const blinkOff = Math.floor(tick / 4) % 2 === 0; // blink 깜빡임 (보이기만, 피격 무적은 hurt 모듈)
  const ui = new Map<Table, boolean>(); // 테이블 → button·label 이 있는가 (엔티티마다 다시 찾지 않게)
  const hasUi = (t: Table) => {
    let v = ui.get(t);
    if (v === undefined) ui.set(t, (v = fieldCol(t, "button.focused") !== undefined || fieldCol(t, "label.text") !== undefined));
    return v;
  };
  for (const i of order) {
    const t = tabs[i], r = rows[i], c = core(t);
    if (blinkOff && (numCol(t, "blink.ticks")?.[r] ?? 0) > 0) continue;
    // look: 그리는 모습 (돌리기·배율·투명도). 중심은 그림 상자의 가운데 (그림이 없으면 pos, drawBody 가 정한다)
    const scale = numCol(t, "look.scale")?.[r] ?? 1, alpha = Math.min(1, numCol(t, "look.alpha")?.[r] ?? 1);
    if (alpha <= 0 || scale <= 0) continue;
    const b = fieldCol(t, "look.blend")?.[r], blend = b !== "normal" && BLEND_MODES.includes(b as Blend) ? (b as Blend) : undefined;
    const look: Look = { alpha, blend, angle: numCol(t, "look.angle")?.[r] ?? 0, px: (c.x[r] - cx) * zoom, py: (c.y[r] - cy) * zoom };
    if (drawBody(out, def, c, r, tick, cx, cy, zoom, width, height, scale, look) && hasUi(t)) uiCmds(out, def, t, r, vars, measure, cx, cy, zoom, scale, alpha);
  }
}

/** 엔티티의 몸(그림, 없으면 collider 모양)을 그린다. scale·look 은 그림 상자의 가운데(그림이 없으면 pos)를 중심으로 키우고 돌린다. 화면 밖이라 건너뛰었으면 false */
function drawBody(out: DrawCmd[], def: GameDef, c: ReturnType<typeof core>, r: number, tick: number, cx: number, cy: number, zoom: number, width: number, height: number, scale: number, look: Look): boolean {
  const sp = currentSprite(def, c.sprite[r], c.animStart[r], tick);
  const plain = look.alpha === 1 && look.angle === 0 && !look.blend;
  if (sp) {
    const { x: wd, y: hd } = spriteSize(sp); // 그림은 원래 크기 (월드 px). collider 의 가로 가운데, 발(아래) 맞춤
    const dw = wd * zoom * scale, dh = hd * zoom * scale;
    const mid = c.y[r] + c.h[r] / 2 - hd / 2; // 그림 상자 가운데의 월드 y: 키워도 돌려도 이 점은 그대로
    const x = (c.x[r] - (wd / 2) * scale - cx) * zoom, y = Math.round((scale === 1 ? c.y[r] + c.h[r] / 2 - hd - cy : mid - (hd / 2) * scale - cy) * zoom);
    const m = look.angle !== 0 ? (dw + dh) / 2 : "shapes" in sp ? Math.max(dw, dh) / 2 : 1; // 벡터 그림은 선 굵기만큼, 돌린 그림은 돌아간 만큼(대각선의 절반보다 넉넉히) 상자 밖으로 나간다
    if (x + dw < -m || x > width + m || y + dh < -m || y > height + m) return false;
    look.py = (mid - cy) * zoom;
    const facing = c.facing[r];
    const flip = facing !== null ? facing < 0 : c.vx[r] < 0;
    pictureCmds(out, sp, flip ? Math.round(x + dw) - dw : Math.round(x), y, dw, dh, flip, plain ? undefined : look);
    return true;
  }
  const circle = c.shape[r] === "circle";
  const hw = (c.w[r] / 2) * zoom * scale, hh = circle ? hw : (c.h[r] / 2) * zoom * scale, x = look.px, y = look.py; // 원은 반지름 w/2 로 그린다
  const m = look.angle !== 0 ? Math.max(hw, hh) : 0;
  if (x + hw < -m || x - hw > width + m || y + hh < -m || y - hh > height + m) return false;
  const fade = { ...(look.alpha !== 1 ? { alpha: look.alpha } : {}), ...(look.blend ? { blend: look.blend } : {}) };
  if (circle) out.push({ k: "circle", x, y, r: hw, color: c.color[r], ...fade });
  else out.push({ k: "rect", x: x - hw, y: y - hh, w: hw * 2, h: hh * 2, color: c.color[r], ...fade, ...(look.angle !== 0 ? { angle: look.angle } : {}) });
  return true;
}

/** 포커스 테두리 굵기 (월드 px) */
const OUTLINE = 3;

/** UI 컴포넌트: 포커스된 버튼(button.focused)의 테두리와 글자(label). 몸 위에 그린다. look 의 배율(scale)·투명도(alpha)는 따르고, 돌리지는 않는다 */
function uiCmds(out: DrawCmd[], def: GameDef, t: Table, r: number, vars: State["vars"], measure: MeasureText, cx: number, cy: number, zoom: number, scale: number, alpha: number) {
  const c = core(t), k = zoom * scale;
  const x = (c.x[r] - cx) * zoom, y = (c.y[r] - cy) * zoom, hw = (c.w[r] / 2) * k, hh = (c.h[r] / 2) * k;
  const fade = alpha !== 1 ? { alpha } : {};
  if (fieldCol(t, "button.focused")?.[r] === true) {
    const color = String(fieldCol(t, "button.outline")?.[r]), o = OUTLINE * k;
    out.push({ k: "rect", x: x - hw - o, y: y - hh - o, w: hw * 2 + o * 2, h: o, color, ...fade }, { k: "rect", x: x - hw - o, y: y + hh, w: hw * 2 + o * 2, h: o, color, ...fade });
    out.push({ k: "rect", x: x - hw - o, y: y - hh, w: o, h: hh * 2, color, ...fade }, { k: "rect", x: x + hw, y: y - hh, w: o, h: hh * 2, color, ...fade });
  }
  const text = fieldCol(t, "label.text")?.[r];
  if (typeof text !== "string" || text === "") return;
  const shown = renderText(def, vars, text);
  const size = Number(fieldCol(t, "label.size")?.[r]) * k, align = fieldCol(t, "label.align")?.[r], wrap = fieldCol(t, "label.wrap")?.[r] === true;
  const pad = wrap ? size * LABEL_PAD : 0, gap = size * LINE_HEIGHT;
  const lines = shown.split("\n").flatMap((l) => (wrap ? wrapLine(l, size, hw * 2 - pad * 2, measure) : [l]));
  // 글자 y 는 기준선(아래쪽)이다. wrap 이면 상자 위에서부터, 아니면 줄 묶음을 상자 가운데에 (한 줄이면 대문자 높이의 절반쯤 내려 가운데)
  const top = wrap ? y - hh + pad + size * 0.85 : y + size * 0.35 - ((lines.length - 1) * gap) / 2;
  const color = String(fieldCol(t, "label.color")?.[r]);
  for (const [i, l] of lines.entries()) {
    const tx = align === "left" ? x - hw + pad : align === "right" ? x + hw - pad - measure(l, size) : x;
    out.push({ k: "text", text: l, x: tx, y: top + i * gap, size, color, align: align === "left" || align === "right" ? "left" : "center", shadow: true, ...fade });
  }
}

/** label 의 줄 간격·wrap 안쪽 여백 (글자 크기의 배수) */
const LINE_HEIGHT = 1.4, LABEL_PAD = 0.6;

/** 한 줄을 폭 w 에 맞게 나눈다: 넘치면 마지막 띄어쓰기에서, 띄어쓰기가 없으면 글자에서 끊는다 */
function wrapLine(text: string, size: number, w: number, measure: MeasureText): string[] {
  const out: string[] = [];
  let line = "";
  for (const ch of text) {
    if (line !== "" && measure(line + ch, size) > w) {
      const sp = ch === " " ? line.length : line.lastIndexOf(" ");
      out.push(sp > 0 ? line.slice(0, sp) : line);
      line = sp > 0 ? line.slice(sp + 1) : "";
      if (ch === " ") continue;
    }
    line += ch;
  }
  if (line !== "" || !out.length) out.push(line); // 넘친 끝의 띄어쓰기는 빈 줄을 만들지 않는다
  return out;
}

/** 월드 좌표 명령(파티클·인스펙터)을 화면 좌표로: (월드 − 카메라) × zoom, 크기도 zoom 배 */
function toScreen(c: DrawCmd, cx: number, cy: number, zoom: number): DrawCmd {
  const x = (c.x - cx) * zoom, y = (c.y - cy) * zoom;
  switch (c.k) {
    case "line":
      return { ...c, x, y, x2: (c.x2 - cx) * zoom, y2: (c.y2 - cy) * zoom, width: c.width * zoom };
    case "circle":
      return { ...c, x, y, r: c.r * zoom, ...(c.ring ? { ring: c.ring * zoom } : {}) };
    case "ripple":
      return { ...c, x, y, r: c.r * zoom };
    case "text":
      return { ...c, x, y, size: c.size * zoom };
    default:
      return { ...c, x, y, w: c.w * zoom, h: c.h * zoom };
  }
}
