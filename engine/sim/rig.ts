// 뼈대(스켈레톤) 그림: 뼈대 애니메이션 키로 자세를 구하고, 뼈마다 조각 그림을 관절 둘레로 돌려 그리는 명령으로 펼친다. 검증도 여기.
import { cosSin } from "./math.ts";
import { pictureCmds, spriteSize, type Look } from "./picture.ts";
import { EASES, type Ease } from "./tween.ts";
import type { DrawCmd } from "./draw.ts";
import type { GameDef, RigAnimDef, RigKeys, RigSpriteDef, SpriteDef } from "./types.ts";

/** 뼈마다 쉬는 자세에 더할 값 */
export type Pose = Record<string, { angle: number; x: number; y: number }>;

const CHANNELS = ["angle", "x", "y"] as const;

/** 키 [시간, 값] 들에서 진행 t(0..1)의 값. 첫 키 전은 첫 값, 마지막 키 뒤는 마지막 값, 키 사이는 ease */
function keyAt(keys: number[][], t: number, ease: (t: number) => number): number {
  if (t <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    const [t1, v1] = keys[i];
    if (t > t1) continue;
    const [t0, v0] = keys[i - 1];
    return t1 === t0 ? v1 : v0 + (v1 - v0) * ease((t - t0) / (t1 - t0));
  }
  return keys[keys.length - 1][1];
}

/** 뼈대 애니메이션을 시작한 지 sec 초 뒤의 자세 */
export function rigPose(an: RigAnimDef, sec: number): Pose {
  const k = an.seconds > 0 ? Math.max(0, sec / an.seconds) : 1;
  const t = an.loop === false ? Math.min(k, 1) : k - Math.floor(k);
  const ease = EASES[(an.ease ?? "inOutSine") as Ease] ?? EASES.inOutSine;
  const pose: Pose = {};
  for (const [bone, keys] of Object.entries(an.bones)) {
    const p = { angle: 0, x: 0, y: 0 };
    for (const ch of CHANNELS) {
      const ks = keys[ch];
      if (ks && ks.length) p[ch] = keyAt(ks, t, ease);
    }
    pose[bone] = p;
  }
  return pose;
}

/** 뼈대 그림을 (x,y,w,h) 상자에 pose 자세로 그린다. 좌우 반전(flip)은 뼈대 전체를 거울에 비추고, look 은 뼈대 전체를 (look.px, look.py) 둘레로 돌리고 비친다 */
export function rigCmds(out: DrawCmd[], parts: Record<string, SpriteDef>, rig: RigSpriteDef, pose: Pose | undefined, x: number, y: number, w: number, h: number, flip = false, look?: Look) {
  const sx = w / rig.size.x, sy = h / rig.size.y;
  const world: Record<string, { x: number; y: number; a: number }> = {};
  for (const b of rig.bones) {
    const p = pose?.[b.name];
    const lx = b.x + (p?.x ?? 0), ly = b.y + (p?.y ?? 0), a = (b.angle ?? 0) + (p?.angle ?? 0);
    const up = b.parent !== undefined ? world[b.parent] : undefined;
    if (!up) {
      world[b.name] = { x: lx, y: ly, a };
      continue;
    }
    const [c, s] = cosSin(up.a);
    world[b.name] = { x: up.x + lx * c - ly * s, y: up.y + lx * s + ly * c, a: up.a + a };
  }
  const order = rig.bones.map((b, i) => ({ b, i })).sort((p, q) => (p.b.z ?? 0) - (q.b.z ?? 0) || p.i - q.i);
  const turn = look && look.angle !== 0 ? cosSin(look.angle) : undefined;
  for (const { b } of order) {
    const part = b.sprite !== undefined && Object.hasOwn(parts, b.sprite) ? parts[b.sprite] : undefined;
    if (!part || "bones" in part) continue;
    const jw = world[b.name], size = spriteSize(part);
    const pvx = b.pivot?.[0] ?? size.x / 2, pvy = b.pivot?.[1] ?? size.y / 2;
    // 관절의 화면 자리 (반전하면 상자 안에서 거울, 각도도 거꾸로)
    let jx = x + (flip ? rig.size.x - jw.x : jw.x) * sx, jy = y + jw.y * sy;
    if (look && turn) {
      const dx = jx - look.px, dy = jy - look.py;
      [jx, jy] = [look.px + dx * turn[0] - dy * turn[1], look.py + dx * turn[1] + dy * turn[0]];
    }
    const pw = size.x * sx, ph = size.y * sy;
    const bx = jx - (flip ? size.x - pvx : pvx) * sx, by = jy - pvy * sy; // 조각의 관절 점이 관절 자리에 오게
    const angle = (flip ? -jw.a : jw.a) + (look?.angle ?? 0);
    pictureCmds(out, part, bx, by, pw, ph, flip, { alpha: look?.alpha ?? 1, blend: look?.blend, angle, px: jx, py: jy, tint: look?.tint, mix: look?.mix });
  }
}

/** 뼈대 그림·뼈대 애니메이션 검증 (오류 문장들) */
export function rigErrors(def: GameDef): string[] {
  const errs: string[] = [];
  const need = (ok: boolean, msg: string) => void (ok || errs.push(msg));
  const sprites = def.sprites ?? {};
  const num = (v: unknown) => typeof v === "number" && Number.isFinite(v);
  for (const [name, sp] of Object.entries(sprites)) {
    if (!("bones" in sp)) continue;
    need(!("shapes" in sp) && !("pixels" in sp) && !("image" in sp), `sprites.${name}: 뼈대 그림(bones)은 shapes·pixels·image 와 함께 못 씀`);
    need(sp.size?.x > 0 && sp.size?.y > 0 && Array.isArray(sp.bones) && sp.bones.length > 0, `sprites.${name}: 뼈대 그림은 size(양수)+bones(1개 이상)`);
    const seen = new Set<string>();
    (Array.isArray(sp.bones) ? sp.bones : []).forEach((b, i) => {
      const at = `sprites.${name}.bones[${i}]`;
      if (typeof b !== "object" || b === null) return void need(false, `${at}: 뼈 { name, x, y, ... }`);
      need(typeof b.name === "string" && b.name !== "" && !seen.has(b.name), `${at}.name: 비어 있지 않고 뼈마다 다른 이름`);
      need(b.parent === undefined || seen.has(b.parent), `${at}.parent: 앞에 나온 뼈 이름 ("${b.parent}")`);
      need(num(b.x) && num(b.y) && (b.angle === undefined || num(b.angle)) && (b.z === undefined || num(b.z)), `${at}: x·y(·angle·z) 는 숫자`);
      if (b.sprite !== undefined) {
        const part = Object.hasOwn(sprites, b.sprite) ? sprites[b.sprite] : undefined;
        need(!!part, `${at}.sprite: 없는 스프라이트 "${b.sprite}"`);
        need(!part || !("bones" in part || "solids" in part || "model" in part || ("slice" in part && part.slice !== undefined)), `${at}.sprite: 조각은 뼈대 그림이 아닌 그림, 입체·9분할 그림도 안 된다 ("${b.sprite}")`);
      }
      need(b.pivot === undefined || (Array.isArray(b.pivot) && b.pivot.length === 2 && b.pivot.every(num)), `${at}.pivot: [x, y]`);
      seen.add(b.name);
    });
  }
  for (const [name, an] of Object.entries(def.animations ?? {})) {
    if (!("rig" in an)) continue;
    const rig = Object.hasOwn(sprites, an.rig) ? sprites[an.rig] : undefined;
    need(!!rig, `animations.${name}.rig: 없는 스프라이트 "${an.rig}"`);
    need(!rig || "bones" in rig, `animations.${name}.rig: 뼈대 그림(bones)이 아님 "${an.rig}"`);
    need(!("frames" in an), `animations.${name}: rig 와 frames 는 함께 못 씀`);
    need(num(an.seconds) && an.seconds > 0, `animations.${name}.seconds: 양수`);
    need(an.ease === undefined || Object.hasOwn(EASES, an.ease), `animations.${name}.ease: ${Object.keys(EASES).join("·")} 중 하나`);
    const bones = rig && "bones" in rig && Array.isArray(rig.bones) ? new Set(rig.bones.map((b) => b?.name)) : undefined;
    for (const [bone, keys] of Object.entries(an.bones ?? {})) {
      need(!bones || bones.has(bone), `animations.${name}.bones.${bone}: 뼈대 "${an.rig}" 에 없는 뼈`);
      if (typeof keys !== "object" || keys === null) {
        need(false, `animations.${name}.bones.${bone}: { angle·x·y: 키 } 객체`);
        continue;
      }
      for (const ch of Object.keys(keys)) need((CHANNELS as readonly string[]).includes(ch), `animations.${name}.bones.${bone}.${ch}: angle·x·y 중 하나`);
      for (const ch of CHANNELS) {
        const ks = (keys as RigKeys)[ch];
        if (ks === undefined) continue;
        const ok = Array.isArray(ks) && ks.length > 0 && ks.every((k) => Array.isArray(k) && k.length === 2 && k.every(num) && k[0] >= 0 && k[0] <= 1);
        need(ok && ks.every((k, i) => i === 0 || k[0] >= ks[i - 1][0]), `animations.${name}.bones.${bone}.${ch}: [시간(0..1), 값] 쌍들, 시간 순`);
      }
    }
  }
  return errs;
}
