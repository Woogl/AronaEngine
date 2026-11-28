import { sceneDef } from "./world.ts";
import type { Entity, GameDef, SpriteDef, State } from "./types.ts";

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
  const f = Math.floor(((tick - Number(e.data.animStart ?? 0)) * an.fps) / def.tickRate);
  const n = an.frames.length;
  const i = an.loop === false ? Math.min(f, n - 1) : ((f % n) + n) % n;
  return def.sprites?.[an.frames[i]];
}

export function viewSize(def: GameDef) {
  return def.view ?? { width: def.world.width, height: def.world.height };
}

/** 카메라 좌상단 월드 좌표. follow 대상 중심, 월드 경계로 클램프 (def 는 씬이 적용된 정의) */
export function cameraOffset(def: GameDef, s: State) {
  const v = viewSize(def);
  const t = def.camera && s.entities.find((e) => e.tags.includes(def.camera!.follow));
  if (!t) return { x: 0, y: 0 };
  const clamp = (n: number, max: number) => Math.max(0, Math.min(max, n));
  return {
    x: Math.round(clamp(t.pos.x - v.width / 2, def.world.width - v.width)),
    y: Math.round(clamp(t.pos.y - v.height / 2, def.world.height - v.height)),
  };
}

/** drawWorld: 카메라 좌표계 안에서 추가로 그릴 것 (파티클 등) */
export function render(ctx: CanvasRenderingContext2D, baseDef: GameDef, s: State, drawWorld?: (g: CanvasRenderingContext2D) => void) {
  const { width, height } = viewSize(baseDef);
  const def = sceneDef(baseDef, s.scene);
  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = def.world.background;
  ctx.fillRect(0, 0, Math.min(width, def.world.width), Math.min(height, def.world.height));
  const cam = cameraOffset({ ...def, view: { width, height } }, s);
  ctx.save();
  ctx.translate(-cam.x, -cam.y);

  const tm = def.tilemap;
  if (tm) {
    const ts = tm.tileSize;
    const x0 = Math.floor(cam.x / ts), x1 = Math.ceil((cam.x + width) / ts);
    const y0 = Math.floor(cam.y / ts), y1 = Math.ceil((cam.y + height) / ts);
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

  for (const e of s.entities) {
    const sp = currentSprite(def, e, s.tick);
    const x = e.pos.x - e.size.x / 2, y = e.pos.y - e.size.y / 2;
    if (sp) {
      const flip = e.data.facing !== undefined ? Number(e.data.facing) < 0 : e.vel.x < 0;
      if (flip) {
        ctx.save();
        ctx.translate(Math.round(x + e.size.x), Math.round(y));
        ctx.scale(-1, 1);
        ctx.drawImage(spriteCanvas(sp), 0, 0, e.size.x, e.size.y);
        ctx.restore();
      } else ctx.drawImage(spriteCanvas(sp), Math.round(x), Math.round(y), e.size.x, e.size.y);
      continue;
    }
    ctx.fillStyle = e.color;
    if (e.shape === "circle") {
      ctx.beginPath();
      ctx.arc(e.pos.x, e.pos.y, e.size.x / 2, 0, Math.PI * 2);
      ctx.fill();
    } else ctx.fillRect(x, y, e.size.x, e.size.y);
  }
  drawWorld?.(ctx);
  ctx.restore();

  for (const h of def.hud ?? []) {
    ctx.fillStyle = h.color ?? "#fff";
    ctx.font = `${h.size ?? 16}px system-ui, sans-serif`;
    ctx.textAlign = h.align ?? "left";
    ctx.fillText(h.text.replace(/\{(\w+)\}/g, (_, k) => String(Math.floor(s.vars[k] ?? 0))), h.x, h.y);
  }
  if (s.status !== "playing") {
    ctx.fillStyle = "rgba(0,0,0,0.6)";
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = "#fff";
    ctx.textAlign = "center";
    ctx.font = "bold 32px system-ui, sans-serif";
    ctx.fillText(s.status === "won" ? "YOU WIN" : "GAME OVER", width / 2, height / 2);
    ctx.font = "16px system-ui, sans-serif";
    ctx.fillText("R 키 또는 탭하여 재시작", width / 2, height / 2 + 32);
  }
}
