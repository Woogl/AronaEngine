// Canvas2D 렌더러: State 를 읽기만 해서 스프라이트·타일맵·배경·HUD 를 그린다 (시뮬레이션에 영향 없음).
import { sceneDef } from "./world.ts";
import { has } from "./components.ts";
import { entities } from "./ecs.ts";
import type { BackdropDef, Entity, GameDef, HudItem, SpriteDef, State, Vec } from "./types.ts";

const spriteCache = new WeakMap<SpriteDef, HTMLCanvasElement>();

/** 문자열 픽셀아트 → 오프스크린 캔버스 (1문자 = 1픽셀, 그릴 때 엔티티 크기로 확대) */
function spriteCanvas(sp: SpriteDef): HTMLCanvasElement {
  let c = spriteCache.get(sp);
  if (c) return c;
  c = document.createElement("canvas");
  c.width = sp.pixels[0].length;
  c.height = sp.pixels.length;
  const g = c.getContext("2d")!;
  sp.pixels.forEach((row, y) =>
    [...row].forEach((ch, x) => {
      if (ch === ".") return;
      g.fillStyle = sp.palette[ch];
      g.fillRect(x, y, 1, 1);
    }),
  );
  spriteCache.set(sp, c);
  return c;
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

export function viewSize(def: GameDef) {
  return def.view ?? { width: def.world.width, height: def.world.height };
}

/** 카메라 좌상단 월드 좌표(목표값). follow 대상 중심 + lookahead, 월드 경계로 클램프. def 는 씬이 적용된 정의, view 는 화면 크기 */
export function cameraOffset(def: GameDef, s: State, view = viewSize(def)): Vec {
  const t = def.camera && entities(s).find((e) => has(e, def.camera!.follow));
  if (!t) return { x: 0, y: 0 };
  const clamp = (n: number, max: number) => Math.max(0, Math.min(max, n));
  const look = (def.camera!.lookahead ?? 0) * (t.facing ?? 0);
  return {
    x: clamp(t.pos.x + look - view.width / 2, def.world.width - view.width),
    y: clamp(t.pos.y - view.height / 2, def.world.height - view.height),
  };
}

/** 0..1 결정론적 해시 (별 위치 등) */
const hash01 = (n: number) => {
  let h = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

function drawBackdrop(ctx: CanvasRenderingContext2D, def: GameDef, bd: BackdropDef, cam: Vec, t: number, w: number, h: number) {
  const sky = bd.sky ?? [def.world.background];
  if (sky.length > 1) {
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    sky.forEach((c, i) => grad.addColorStop(i / (sky.length - 1), c));
    ctx.fillStyle = grad;
  } else ctx.fillStyle = sky[0];
  ctx.fillRect(0, 0, w, h);
  if (bd.stars) {
    const { count, colors, speed = 0, size = 2 } = bd.stars;
    for (let i = 0; i < count; i++) {
      const depth = 0.3 + hash01(i * 3 + 2) * 0.7; // 가까운 별일수록 빠르고 크게
      const x = hash01(i * 3) * w;
      const y = (((hash01(i * 3 + 1) * h + t * speed * depth) % h) + h) % h;
      ctx.fillStyle = colors[i % colors.length];
      const s = Math.max(1, Math.round(size * depth));
      ctx.fillRect(Math.round(x), Math.round(y), s, s);
    }
  }
  for (const l of bd.layers ?? []) {
    const sp = def.sprites?.[l.sprite];
    if (!sp) continue;
    const scale = l.scale ?? 1;
    const sw = sp.pixels[0].length * scale, sh = sp.pixels.length * scale;
    const period = sw + (l.gap ?? 0);
    const off = cam.x * (l.parallax ?? 0.5) - t * (l.drift ?? 0) - (l.x ?? 0);
    const start = -(((off % period) + period) % period);
    const y = Math.round(l.y - cam.y * (l.parallax ?? 0.5));
    for (let x = start; x < w; x += period) ctx.drawImage(spriteCanvas(sp), Math.round(x), y, sw, sh);
    if (l.fillBelow) {
      ctx.fillStyle = l.fillBelow;
      ctx.fillRect(0, y + sh, w, h - y - sh);
    }
  }
}

function drawText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, color: string, size: number) {
  ctx.fillStyle = "rgba(0,0,0,0.55)"; // 그림자: 어떤 배경에서도 읽히게
  ctx.fillText(text, x + Math.max(1, size / 10), y + Math.max(1, size / 10));
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

function drawHud(ctx: CanvasRenderingContext2D, def: GameDef, s: State, h: HudItem) {
  const size = h.size ?? 16;
  ctx.font = `bold ${size}px system-ui, sans-serif`;
  ctx.textAlign = "left";
  const icon = h.icon && def.sprites?.[h.icon];
  const iconW = icon ? size * 1.25 : 0;
  if (h.repeat && icon) {
    const n = Math.max(0, Math.floor(s.vars[h.repeat] ?? 0));
    const total = n * (iconW + 2);
    let x = h.align === "right" ? h.x - total : h.align === "center" ? h.x - total / 2 : h.x;
    for (let i = 0; i < n; i++, x += iconW + 2) ctx.drawImage(spriteCanvas(icon), Math.round(x), Math.round(h.y - size), iconW, iconW);
    return;
  }
  const text = h.text.replace(/\{(\w+)\}/g, (_, k) => String(Math.floor(s.vars[k] ?? 0)));
  const tw = ctx.measureText(text).width + (icon ? iconW + 4 : 0);
  let x = h.align === "right" ? h.x - tw : h.align === "center" ? h.x - tw / 2 : h.x;
  if (icon) {
    ctx.drawImage(spriteCanvas(icon), Math.round(x), Math.round(h.y - size), iconW, iconW);
    x += iconW + 4;
  }
  drawText(ctx, text, x, h.y, h.color ?? "#fff", size);
}

/**
 * 상태를 그린다 (읽기 전용). opts.cam: 브라우저가 부드럽게 따라가는 카메라 (없으면 목표 위치),
 * opts.shake: 화면 흔들림 오프셋, opts.drawWorld: 월드 좌표계에서 추가로 그릴 것 (파티클)
 */
export function render(
  ctx: CanvasRenderingContext2D,
  baseDef: GameDef,
  s: State,
  opts: { cam?: Vec; shake?: Vec; drawWorld?: (g: CanvasRenderingContext2D) => void } = {},
) {
  const view = viewSize(baseDef);
  const { width, height } = view;
  const def = sceneDef(baseDef, s.scene);
  const t = s.tick / def.tickRate;
  ctx.imageSmoothingEnabled = false;
  const cam = opts.cam ?? cameraOffset(def, s, view);
  const cx = Math.round(cam.x + (opts.shake?.x ?? 0)), cy = Math.round(cam.y + (opts.shake?.y ?? 0));
  if (def.backdrop) drawBackdrop(ctx, def, def.backdrop, { x: cx, y: cy }, t, width, height);
  else {
    ctx.fillStyle = def.world.background;
    ctx.fillRect(0, 0, width, height);
  }
  ctx.save();
  ctx.translate(-cx, -cy);

  const tm = def.tilemap;
  if (tm) {
    const ts = tm.tileSize;
    const x0 = Math.floor(cx / ts), x1 = Math.ceil((cx + width) / ts);
    const y0 = Math.floor(cy / ts), y1 = Math.ceil((cy + height) / ts);
    for (let ty = y0; ty < y1; ty++)
      for (let tx = x0; tx < x1; tx++) {
        const t = tm.legend[tm.rows[ty]?.[tx] ?? " "];
        if (!t || t.prefab) continue;
        const sp = t.sprite && def.sprites?.[t.sprite];
        if (sp) ctx.drawImage(spriteCanvas(sp), tx * ts, ty * ts, ts, ts);
        else if (t.color) {
          ctx.fillStyle = t.color;
          ctx.fillRect(tx * ts, ty * ts, ts, ts);
        }
      }
  }

  for (const e of entities(s)) {
    if (Number(e.components.blink?.ticks ?? 0) > 0 && Math.floor(s.tick / 4) % 2 === 0) continue; // 무적 시간 깜빡임
    const sp = currentSprite(def, e, s.tick);
    let x = e.pos.x - e.size.x / 2, y = e.pos.y - e.size.y / 2;
    if (sp) {
      const d = e.drawSize ?? e.size; // 가로 가운데, 발(아래) 맞춤
      x = e.pos.x - d.x / 2;
      y = e.pos.y + e.size.y / 2 - d.y;
      const flip = e.facing !== undefined ? e.facing < 0 : e.vel.x < 0;
      if (flip) {
        ctx.save();
        ctx.translate(Math.round(x + d.x), Math.round(y));
        ctx.scale(-1, 1);
        ctx.drawImage(spriteCanvas(sp), 0, 0, d.x, d.y);
        ctx.restore();
      } else ctx.drawImage(spriteCanvas(sp), Math.round(x), Math.round(y), d.x, d.y);
      continue;
    }
    ctx.fillStyle = e.color;
    if (e.shape === "circle") {
      ctx.beginPath();
      ctx.arc(e.pos.x, e.pos.y, e.size.x / 2, 0, Math.PI * 2);
      ctx.fill();
    } else ctx.fillRect(x, y, e.size.x, e.size.y);
  }
  opts.drawWorld?.(ctx);
  ctx.restore();

  for (const h of def.hud ?? []) drawHud(ctx, def, s, h);
  if (s.status !== "playing") {
    ctx.fillStyle = "rgba(0,0,0,0.6)";
    ctx.fillRect(0, 0, width, height);
    ctx.textAlign = "center";
    ctx.font = "bold 32px system-ui, sans-serif";
    drawText(ctx, s.status === "won" ? "YOU WIN" : "GAME OVER", width / 2, height / 2, "#fff", 32);
    ctx.font = "bold 16px system-ui, sans-serif";
    drawText(ctx, "R 키 또는 탭하여 재시작", width / 2, height / 2 + 32, "#fff", 16);
  }
}
