// 그림 하나(픽셀아트·PNG 조각·벡터)를 상자에 그리는 명령으로 펼친다: 좌우 반전, look 의 돌리기·투명도·섞는 방식, 채운 다각형의 삼각형 나누기.
import { cosSin } from "./math.ts";
import type { DrawCmd } from "./draw.ts";
import type { Blend, SpriteDef, Vec } from "./types.ts";

/** 그림의 원본 크기 (px): 픽셀아트는 격자, 벡터는 size, PNG 조각은 frame */
export function spriteSize(sp: SpriteDef): Vec {
  if ("image" in sp) return { x: sp.frame[2], y: sp.frame[3] };
  if ("solids" in sp || "model" in sp) return { x: 0, y: 0 }; // 3D 그림은 2D 상자에 그려지지 않는다
  return "shapes" in sp || "bones" in sp ? sp.size : { x: sp.pixels[0].length, y: sp.pixels.length };
}

/** 엔티티의 look 을 그리기에 쓰는 꼴로: (px, py) 를 중심으로 angle 도 돌리고 alpha 로 비친다 */
export interface Look {
  alpha: number;
  blend?: Blend;
  angle: number;
  px: number;
  py: number;
  /** 색 바꾸기: mix(0~1) 만큼 tint 색으로 (없으면 그대로) */
  tint?: string;
  mix?: number;
}

/** 점 (x, y) 를 look 의 중심 둘레로 돌린 자리 */
function turned(look: Look, cs: [number, number], x: number, y: number): [number, number] {
  const dx = x - look.px, dy = y - look.py;
  return [look.px + dx * cs[0] - dy * cs[1], look.py + dx * cs[1] + dy * cs[0]];
}

/** 다각형 점 번호를 차례로, 이어서 겹친 점(처음·끝 포함)은 하나로 친다 */
export function polyRing(p: number[]): number[] {
  const same = (a: number, b: number) => p[a * 2] === p[b * 2] && p[a * 2 + 1] === p[b * 2 + 1];
  const ring: number[] = [];
  for (let i = 0; i < p.length / 2; i++) if (ring.length === 0 || !same(ring[ring.length - 1], i)) ring.push(i);
  while (ring.length > 1 && same(ring[0], ring[ring.length - 1])) ring.pop();
  return ring;
}

/** 다각형 [x1,y1,...] 을 삼각형으로 나눈다 (귀 자르기, 변이 엇갈리지 않는 다각형). [i, j, k, edges] 묶음 (edges 는 DrawCmd tri 와 같은 비트). 모양마다 한 번만 계산한다 */
const triCache = new WeakMap<number[], number[]>();
export function triangulate(p: number[]): number[] {
  const hit = triCache.get(p);
  if (hit) return hit;
  const n = p.length / 2, out: number[] = [];
  const ring = polyRing(p);
  const m = ring.length, pos: number[] = Array(n).fill(-1);
  ring.forEach((v, i) => (pos[v] = i));
  const cross = (a: number, b: number, c: number) => (p[b * 2] - p[a * 2]) * (p[c * 2 + 1] - p[a * 2 + 1]) - (p[b * 2 + 1] - p[a * 2 + 1]) * (p[c * 2] - p[a * 2]);
  let area = 0;
  for (let i = 0; i < m; i++) area += p[ring[i] * 2] * p[ring[(i + 1) % m] * 2 + 1] - p[ring[(i + 1) % m] * 2] * p[ring[i] * 2 + 1];
  const sign = area < 0 ? -1 : 1;
  const outer = (a: number, b: number) => (pos[b] === (pos[a] + 1) % m || pos[a] === (pos[b] + 1) % m ? 1 : 0);
  const idx = [...ring];
  let guard = m * m; // 엇갈린 다각형에서 멈추지 않는 일이 없게
  while (idx.length > 3 && guard-- > 0) {
    let cut = false;
    for (let i = 0; i < idx.length; i++) {
      const a = idx[(i + idx.length - 1) % idx.length], b = idx[i], c = idx[(i + 1) % idx.length];
      if (cross(a, b, c) * sign <= 0) continue; // 오목한 꼭짓점
      // 다른 꼭짓점이 삼각형 안(변 위 포함)에 있으면 귀가 아니다
      if (idx.some((q) => q !== a && q !== b && q !== c && cross(a, b, q) * sign >= 0 && cross(b, c, q) * sign >= 0 && cross(c, a, q) * sign >= 0)) continue;
      out.push(a, b, c, outer(a, b) | (outer(b, c) << 1) | (outer(c, a) << 2));
      idx.splice(i, 1);
      cut = true;
      break;
    }
    if (!cut) break;
  }
  if (idx.length === 3 && cross(idx[0], idx[1], idx[2]) !== 0) out.push(idx[0], idx[1], idx[2], outer(idx[0], idx[1]) | (outer(idx[1], idx[2]) << 1) | (outer(idx[2], idx[0]) << 2));
  triCache.set(p, out);
  return out;
}

/** 그림을 (x,y,w,h) 상자에 그리는 명령. 픽셀아트·PNG 조각은 sprite 하나, 벡터는 선·원·삼각형으로 펼친다 (flip: 좌우 반전, look: 돌리기·투명도, 반전한 뒤 돌린다).
 *  뼈대 그림은 조각 그림이 필요해 rig.ts 의 rigCmds 로 그린다 (여기서는 그리지 않는다, 검증기가 엔티티 sprite 로만 쓰게 한다) */
export function pictureCmds(out: DrawCmd[], sp: SpriteDef, x: number, y: number, w: number, h: number, flip = false, look?: Look, unit = 1) {
  if ("bones" in sp || "solids" in sp || "model" in sp) return;
  const fade = { ...(look && look.alpha !== 1 ? { alpha: look.alpha } : {}), ...(look?.blend ? { blend: look.blend } : {}), ...(look?.tint && look.mix ? { tint: look.tint, mix: look.mix } : {}) };
  const cs = look && look.angle !== 0 ? cosSin(look.angle) : undefined;
  const at = (px: number, py: number): [number, number] => (look && cs ? turned(look, cs, px, py) : [px, py]);
  if (!("shapes" in sp)) {
    // 조각 하나 (part 가 없으면 그림 전체). 돌릴 때는 상자 가운데를 옮기고, 상자는 그 자리에서 돈다
    const piece = (bx: number, by: number, bw: number, bh: number, part?: number[]) => {
      const cut = part ? { part } : {};
      if (!look || !cs) return void out.push({ k: "sprite", sprite: sp, x: bx, y: by, w: bw, h: bh, ...cut, flip, ...fade });
      const [mx, my] = at(bx + bw / 2, by + bh / 2);
      out.push({ k: "sprite", sprite: sp, x: mx - bw / 2, y: my - bh / 2, w: bw, h: bh, ...cut, flip, ...fade, angle: look.angle });
    };
    if (!sp.slice) return piece(x, y, w, h);
    // 9분할: 테두리는 unit 배(그림 1px 이 화면에서 차지하는 px)로, 가운데만 상자에 맞게 늘린다. 상자가 테두리보다 작으면 테두리를 같은 비율로 줄인다
    const { x: sw, y: sh } = spriteSize(sp), [l, t, r, b] = sp.slice;
    const kx = Math.min(unit, l + r > 0 ? w / (l + r) : unit), ky = Math.min(unit, t + b > 0 ? h / (t + b) : unit);
    // 조각 경계는 정수 px 로: 이웃 조각 사이에 틈·겹침이 없다
    // (테두리가 0 인 쪽은 상자 끝 그대로: 가운데 조각이 상자 끝까지 닿는다)
    const xs = [x, l ? Math.round(x + l * kx) : x, r ? Math.round(x + w - r * kx) : x + w, x + w], srcX = [0, l, sw - r, sw];
    const ys = [y, t ? Math.round(y + t * ky) : y, b ? Math.round(y + h - b * ky) : y + h, y + h], srcY = [0, t, sh - b, sh];
    for (let j = 0; j < 3; j++)
      for (let i = 0; i < 3; i++) {
        const bw = xs[i + 1] - xs[i], bh = ys[j + 1] - ys[j], pw = srcX[i + 1] - srcX[i], ph = srcY[j + 1] - srcY[j];
        if (bw <= 0 || bh <= 0 || pw <= 0 || ph <= 0) continue;
        piece(flip ? x + x + w - xs[i + 1] : xs[i], ys[j], bw, bh, [srcX[i], srcY[j], pw, ph]);
      }
    return;
  }
  const sx = w / sp.size.x, sy = h / sp.size.y, sw = (sx + sy) / 2;
  const px = (v: number) => x + (flip ? sp.size.x - v : v) * sx;
  for (const s of sp.shapes) {
    if (s.poly) {
      const p = s.poly, tri = triangulate(p), ys = sp.size.y;
      for (let i = 0; i < tri.length; i += 4) {
        const [a, b, c] = [tri[i], tri[i + 1], tri[i + 2]].map((k) => at(px(p[k * 2]), y + p[k * 2 + 1] * sy));
        const grad = s.color2 ? { color2: s.color2, t: [p[tri[i] * 2 + 1] / ys, p[tri[i + 1] * 2 + 1] / ys, p[tri[i + 2] * 2 + 1] / ys] as [number, number, number] } : {};
        out.push({ k: "tri", x: a[0], y: a[1], x2: b[0], y2: b[1], x3: c[0], y3: c[1], color: s.color, ...grad, edges: tri[i + 3], ...fade });
      }
      continue;
    }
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
