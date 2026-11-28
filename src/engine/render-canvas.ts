import type { GameDef, SpriteDef, State } from "./types.ts";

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

export function viewSize(def: GameDef) {
  return def.view ?? { width: def.world.width, height: def.world.height };
}

/** 카메라 좌상단 월드 좌표. follow 대상 중심, 월드 경계로 클램프 */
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

export function render(ctx: CanvasRenderingContext2D, def: GameDef, s: State) {
  const { width, height } = viewSize(def);
  ctx.imageSmoothingEnabled = false;
  ctx.fillStyle = def.world.background;
  ctx.fillRect(0, 0, width, height);
  const cam = cameraOffset(def, s);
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
    const sp = e.sprite && def.sprites?.[e.sprite];
    const x = e.pos.x - e.size.x / 2, y = e.pos.y - e.size.y / 2;
    if (sp) {
      const flip = e.vel.x < 0;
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
  ctx.restore();

  ctx.fillStyle = "#fff";
  ctx.font = "16px system-ui, sans-serif";
  for (const h of def.hud ?? []) {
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
