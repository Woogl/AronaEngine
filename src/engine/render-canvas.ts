import type { GameDef, State } from "./types.ts";

export function render(ctx: CanvasRenderingContext2D, def: GameDef, s: State) {
  const { width, height, background } = def.world;
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, width, height);
  for (const e of s.entities) {
    ctx.fillStyle = e.color;
    if (e.shape === "circle") {
      ctx.beginPath();
      ctx.arc(e.pos.x, e.pos.y, e.size.x / 2, 0, Math.PI * 2);
      ctx.fill();
    } else ctx.fillRect(e.pos.x - e.size.x / 2, e.pos.y - e.size.y / 2, e.size.x, e.size.y);
  }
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
    ctx.fillText("R 키로 재시작", width / 2, height / 2 + 32);
  }
}
