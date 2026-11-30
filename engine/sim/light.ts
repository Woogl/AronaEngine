// 3D 빛의 지금 값: light 의 기본값을 채우고, light.cycle 이 있으면 시계 변수(0..1)로 이웃한 두 열쇠를 섞어 빛·안개·하늘을 낸다 (그리기 계산. State 에는 시계 변수만 있다).
import type { GameDef, LightDef, LightKey, Vars } from "./types.ts";
import { numVar } from "./vars.ts";

type V3 = [number, number, number];
type Fog = { color: string; start: number; end: number };
/** 지금의 빛 (기본값·낮밤이 다 풀린 값). sky: 낮밤이 정한 하늘 그라데이션 (없으면 backdrop 그대로) */
export interface LightNow {
  from: V3;
  color: string;
  ambient: number;
  fog?: Fog;
  shadow?: { range: number; strength: number };
  sky?: string[];
}

const LIGHT_FROM: V3 = [-0.4, 0.5, 0.8], AMBIENT_DEFAULT = 0.45, SHADOW_STRENGTH = 0.7, WHITE = "#fff";

/** #rgb·#rrggbb → [r, g, b] (0..255). 다른 꼴이면 undefined */
function rgbOf(hex: string): V3 | undefined {
  const h = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex)?.[1];
  if (!h) return undefined;
  const full = h.length === 3 ? [...h].map((c) => c + c).join("") : h;
  return [parseInt(full.slice(0, 2), 16), parseInt(full.slice(2, 4), 16), parseInt(full.slice(4, 6), 16)];
}
const mix = (a: number, b: number, f: number) => a + (b - a) * f;
/** 두 16진수 색을 f(0..1) 만큼 섞은 #rrggbb. 16진수가 아닌 색이 끼면 a 그대로 */
export function mixColor(a: string, b: string, f: number): string {
  const x = rgbOf(a), y = rgbOf(b);
  if (!x || !y) return a;
  const w = f >= 0 && f <= 1 ? f : f > 1 ? 1 : 0; // 0..1 밖·NaN 은 끝 값
  return "#" + x.map((v, i) => Math.round(mix(v, y[i], w)).toString(16).padStart(2, "0")).join("");
}

/** def(씬이 적용된 정의)의 빛을 vars 의 시계로 푼 값 */
export function lightNow(def: GameDef, vars: Vars): LightNow {
  const l: LightDef = def.light ?? {}, f = l.from;
  const base: LightNow = {
    from: f && f.length === 3 ? [f[0], f[1], f[2]] : LIGHT_FROM,
    color: l.color ?? WHITE,
    ambient: l.ambient ?? AMBIENT_DEFAULT,
    ...(l.fog ? { fog: l.fog } : {}),
    ...(l.shadow ? { shadow: { range: l.shadow.range, strength: l.shadow.strength ?? SHADOW_STRENGTH } } : {}),
  };
  const keys = l.cycle?.keys;
  if (!l.cycle || !keys?.length) return base;
  // 시계는 0..1 을 돈다 (넘치면 소수부만, 숫자가 아니면 0)
  const raw = numVar(vars, l.cycle.clock, 0), t = Number.isFinite(raw) ? raw - Math.floor(raw) : 0;
  // t 를 사이에 둔 두 열쇠: 마지막 열쇠 다음은 첫 열쇠다 (하루가 이어진다)
  let n = keys.findIndex((k) => k.at > t);
  if (n < 0) n = 0;
  const a = keys[(n + keys.length - 1) % keys.length], b = keys[n];
  const span = (b.at - a.at + 1) % 1 || 1, w = (((t - a.at + 1) % 1) / span);
  const sky = def.backdrop?.sky;
  const pick = (k: LightKey) => ({ from: k.from?.length === 3 ? k.from : base.from, color: k.color ?? base.color, ambient: k.ambient ?? base.ambient, fog: k.fog ?? base.fog, sky: k.sky ?? sky });
  const p = pick(a), q = pick(b);
  const fog = p.fog && q.fog ? { color: mixColor(p.fog.color, q.fog.color, w), start: mix(p.fog.start, q.fog.start, w), end: mix(p.fog.end, q.fog.end, w) } : (p.fog ?? q.fog);
  const mixed = p.sky && q.sky && p.sky.length === q.sky.length ? p.sky.map((c, i) => mixColor(c, (q.sky ?? [])[i], w)) : (p.sky ?? q.sky);
  return {
    ...base,
    from: [mix(p.from[0], q.from[0], w), mix(p.from[1], q.from[1], w), mix(p.from[2], q.from[2], w)],
    color: mixColor(p.color, q.color, w),
    ambient: mix(p.ambient, q.ambient, w),
    ...(fog ? { fog } : {}),
    ...(mixed ? { sky: mixed } : {}),
  };
}
