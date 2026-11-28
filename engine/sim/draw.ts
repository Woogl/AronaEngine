// 그리기 목록: State 를 읽어 "무엇을 어디에 그릴지"만 정한다 (백엔드 무관). WebGPU 렌더러가 그리고, 나중에 3D 백엔드도 같은 계약을 쓴다.
// DOM 을 모른다 (시뮬레이션과 같은 sim 층).
import { viewSize } from "./camera.ts";
import { entities } from "./ecs.ts";
import { resolvePrefab } from "./prefabs.ts";
import { sceneDef } from "./world.ts";
import type { BackdropDef, Entity, GameDef, HudItem, PixelSpriteDef, SpriteDef, State, Vec } from "./types.ts";

/** 그리기 명령. 좌표는 화면 px (world 층은 카메라가 이미 빠진 값) */
export type DrawCmd =
  | { k: "rect"; x: number; y: number; w: number; h: number; color: string; alpha?: number }
  | { k: "circle"; x: number; y: number; r: number; color: string; ring?: number } // ring: 고리 굵기 (없으면 채움)
  | { k: "line"; x: number; y: number; x2: number; y2: number; width: number; color: string }
  | { k: "sprite"; sprite: PixelSpriteDef; x: number; y: number; w: number; h: number; flip?: boolean }
  /** 후처리 파문 (그리지 않고 post 가 화면을 일그러뜨린다). r: 지금 반지름 px, strength: 세기 px */
  | { k: "ripple"; x: number; y: number; r: number; strength: number }
  | { k: "vgradient"; x: number; y: number; w: number; h: number; colors: string[] }
  | { k: "text"; text: string; x: number; y: number; size: number; color: string; align: "left" | "center"; shadow: boolean };

/** 한 프레임. 명령은 순서대로 그린다 (뒤가 위) */
export interface Frame {
  width: number;
  height: number;
  cmds: DrawCmd[];
}

/** 엔티티가 지금 그려야 할 스프라이트. sprite 가 애니메이션 이름이면 틱으로 프레임을 고른다 (State 만 읽음) */
export function currentSprite(def: GameDef, e: Entity, tick: number): SpriteDef | undefined {
  if (!e.sprite) return undefined;
  const an = def.animations?.[e.sprite];
  if (!an) return def.sprites?.[e.sprite];
  const f = Math.floor(((tick - (e.animStart ?? 0)) * an.fps) / def.tickRate);
  const n = an.frames.length;
  const i = an.loop === false ? Math.min(f, n - 1) : ((f % n) + n) % n;
  return def.sprites?.[an.frames[i]];
}

/** 그림의 원본 크기 (px): 픽셀아트는 격자, 벡터는 size */
export function spriteSize(sp: SpriteDef): Vec {
  return "shapes" in sp ? sp.size : { x: sp.pixels[0].length, y: sp.pixels.length };
}

/** 그림을 (x,y,w,h) 상자에 그리는 명령. 픽셀아트는 sprite 하나, 벡터는 선·원으로 펼친다 (flip: 좌우 반전) */
export function pictureCmds(out: DrawCmd[], sp: SpriteDef, x: number, y: number, w: number, h: number, flip = false) {
  if (!("shapes" in sp)) return void out.push({ k: "sprite", sprite: sp, x, y, w, h, flip });
  const sx = w / sp.size.x, sy = h / sp.size.y, sw = (sx + sy) / 2;
  const px = (v: number) => x + (flip ? sp.size.x - v : v) * sx;
  for (const s of sp.shapes) {
    if (s.circle) {
      const [cx, cy, r] = s.circle;
      out.push({ k: "circle", x: px(cx), y: y + cy * sy, r: r * sw, color: s.color, ...(s.width ? { ring: s.width * sw } : {}) });
      continue;
    }
    const p = s.line ?? [];
    const n = p.length / 2;
    for (let i = 0; i < (s.closed ? n : n - 1); i++) {
      const j = (i + 1) % n;
      out.push({ k: "line", x: px(p[i * 2]), y: y + p[i * 2 + 1] * sy, x2: px(p[j * 2]), y2: y + p[j * 2 + 1] * sy, width: (s.width ?? 1) * sw, color: s.color });
    }
  }
}

/** 0..1 결정론적 해시 (별 위치 등) */
const hash01 = (n: number) => {
  let h = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

function backdrop(out: DrawCmd[], def: GameDef, bd: BackdropDef, cam: Vec, t: number, w: number, h: number) {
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
    const scale = l.scale ?? 1;
    const sz = spriteSize(sp);
    const sw = sz.x * scale, sh = sz.y * scale;
    const period = sw + (l.gap ?? 0);
    const off = cam.x * (l.parallax ?? 0.5) - t * (l.drift ?? 0) - (l.x ?? 0);
    const start = -(((off % period) + period) % period);
    const y = Math.round(l.y - cam.y * (l.parallax ?? 0.5));
    for (let x = start; x < w; x += period) pictureCmds(out, sp, Math.round(x), y, sw, sh);
    if (l.fillBelow) out.push({ k: "rect", x: 0, y: y + sh, w, h: h - y - sh, color: l.fillBelow });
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
    const n = Math.max(0, Math.floor(s.vars[h.repeat] ?? 0));
    const total = n * (iconW + 2);
    let x = h.align === "right" ? h.x - total : h.align === "center" ? h.x - total / 2 : h.x;
    for (let i = 0; i < n; i++, x += iconW + 2) pictureCmds(out, icon, Math.round(x), Math.round(h.y - size), iconW, iconW);
    return;
  }
  if (h.bar) {
    const b = h.bar, max = s.vars[b.max] ?? 0;
    const f = max > 0 ? Math.min(1, Math.max(0, (s.vars[b.value] ?? 0) / max)) : 0;
    if (b.back) out.push({ k: "rect", x: h.x, y: h.y, w: b.w, h: b.h, color: b.back });
    if (f > 0) out.push({ k: "rect", x: h.x, y: h.y, w: b.w * f, h: b.h, color: h.color ?? "#fff" });
    return;
  }
  const text = (h.text ?? "").replace(/\{(\w+)\}/g, (_, k) => String(Math.floor(s.vars[k] ?? 0)));
  const tw = measure(text, size) + (icon ? iconW + 4 : 0);
  let x = h.align === "right" ? h.x - tw : h.align === "center" ? h.x - tw / 2 : h.x;
  if (icon) {
    pictureCmds(out, icon, Math.round(x), Math.round(h.y - size), iconW, iconW);
    x += iconW + 4;
  }
  out.push({ k: "text", text, x, y: h.y, size, color: h.color ?? "#fff", align: "left", shadow: true });
}

/**
 * 상태 → 그리기 목록 (읽기 전용). 카메라는 s.camera, opts.shake: 화면 흔들림 오프셋, opts.world: 월드 좌표로 추가할 명령 (파티클), opts.measure: 글자 너비
 */
export function buildFrame(baseDef: GameDef, s: State, opts: { shake?: Vec; world?: DrawCmd[]; measure?: MeasureText } = {}): Frame {
  const { width, height } = viewSize(baseDef);
  const def = sceneDef(baseDef, s.scene);
  const t = s.tick / def.tickRate;
  const cam = s.camera;
  const cx = Math.round(cam.x + (opts.shake?.x ?? 0)), cy = Math.round(cam.y + (opts.shake?.y ?? 0));
  const out: DrawCmd[] = [];
  if (def.backdrop) backdrop(out, def, def.backdrop, { x: cx, y: cy }, t, width, height);
  else out.push({ k: "rect", x: 0, y: 0, w: width, h: height, color: def.world.background });

  // 월드 층: 카메라를 뺀 화면 좌표로
  const world: DrawCmd[] = [];
  const tm = def.tilemap;
  if (tm) {
    const ts = tm.tileSize;
    const x0 = Math.floor(cx / ts), x1 = Math.ceil((cx + width) / ts);
    const y0 = Math.floor(cy / ts), y1 = Math.ceil((cy + height) / ts);
    for (let ty = y0; ty < y1; ty++)
      for (let tx = x0; tx < x1; tx++) {
        const tile = tm.legend[tm.rows[ty]?.[tx] ?? " "];
        if (!tile || tile.prefab) continue;
        const sp = tile.sprite && def.sprites?.[tile.sprite];
        if (sp) pictureCmds(world, sp, tx * ts, ty * ts, ts, ts);
        else if (tile.color) world.push({ k: "rect", x: tx * ts, y: ty * ts, w: ts, h: ts, color: tile.color });
      }
  }
  const look = new Map<string, { z: number; scale: number }>(); // 프리팹 → 그리기 전용 값 (이 프레임 동안)
  const lookOf = (e: Entity) => {
    let v = look.get(e.prefab);
    if (!v) {
      const p = resolvePrefab(def, e.prefab);
      look.set(e.prefab, (v = { z: p?.z ?? 0, scale: p?.spriteScale ?? 1 }));
    }
    return v;
  };
  const z = (e: Entity) => lookOf(e).z;
  for (const e of entities(s).sort((a, b) => z(a) - z(b))) {
    if (Number(e.components.blink?.ticks ?? 0) > 0 && Math.floor(s.tick / 4) % 2 === 0) continue; // blink 깜빡임 (보이기만, 피격 무적은 hurt 모듈)
    const sp = currentSprite(def, e, s.tick);
    if (sp) {
      const n = spriteSize(sp), k = lookOf(e).scale;
      const d = { x: Math.round(n.x * k), y: Math.round(n.y * k) }; // 원래 크기 × spriteScale. collider 의 가로 가운데, 발(아래) 맞춤
      const x = e.pos.x - d.x / 2, y = e.pos.y + e.collider.h / 2 - d.y;
      const flip = e.facing !== undefined ? e.facing < 0 : e.vel.x < 0;
      pictureCmds(world, sp, flip ? Math.round(x + d.x) - d.x : Math.round(x), Math.round(y), d.x, d.y, flip);
      continue;
    }
    const c = e.collider;
    if (c.shape === "circle") world.push({ k: "circle", x: e.pos.x, y: e.pos.y, r: c.w / 2, color: e.color });
    else world.push({ k: "rect", x: e.pos.x - c.w / 2, y: e.pos.y - c.h / 2, w: c.w, h: c.h, color: e.color });
  }
  for (const c of opts.world ?? []) world.push(c); // 펼치기(...)는 수만 개에서 스택 한계를 넘는다
  for (const c of world) out.push(shift(c, -cx, -cy));

  // 화면 층: HUD, 결과 문구
  const measure = opts.measure ?? roughMeasure;
  for (const h of def.hud ?? []) hud(out, def, s, h, measure);
  if (s.status !== "playing") {
    out.push({ k: "rect", x: 0, y: 0, w: width, h: height, color: "#000", alpha: 0.6 });
    out.push({ k: "text", text: s.status === "won" ? "YOU WIN" : "GAME OVER", x: width / 2, y: height / 2, size: 32, color: "#fff", align: "center", shadow: true });
    out.push({ k: "text", text: "R 키 또는 탭하여 재시작", x: width / 2, y: height / 2 + 32, size: 16, color: "#fff", align: "center", shadow: true });
  }
  return { width, height, cmds: out };
}

function shift(c: DrawCmd, dx: number, dy: number): DrawCmd {
  return c.k === "line" ? { ...c, x: c.x + dx, y: c.y + dy, x2: c.x2 + dx, y2: c.y2 + dy } : { ...c, x: c.x + dx, y: c.y + dy };
}
