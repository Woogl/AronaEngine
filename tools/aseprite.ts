// Aseprite 내보내기 가져오기: Aseprite 의 "Export Sprite Sheet" 가 PNG 와 함께 쓰는 JSON(프레임·태그) → 스프라이트·애니메이션 (npm run assemble 이 game.gen.json 에 합친다).
//   games/<분류>/<id>/images/<이름>.png 옆에 <이름>.json 을 둔다. 그 파일이 원본이라 같은 프레임을 game.json 에 다시 적지 않는다.
//   프레임 n (0부터) = 스프라이트 "<이름>_<n>" ({ image, frame }), 태그 = 애니메이션 "<이름>_<태그>" (frameMs 는 프레임마다의 duration).
//   태그 direction: forward·reverse·pingpong·pingpong_reverse 를 프레임 순서로 펼친다 (Aseprite 가 재생하는 순서). repeat 가 1 이면 loop: false, 없으면 반복.
//   지원하지 않는 것(Trim·Extrude·회전으로 크기가 달라진 프레임, 1 이 아닌 repeat, pingpong 의 repeat, 규칙에 어긋난 태그 이름)은 오류로 알린다.
//   알아챌 수 없는 것: Split Layers·Split Tags 로 내보내면 frames 가 프레임 번호와 어긋난다. 반드시 끄고 내보낸다 (문서에 적어 둠).
import type { AnimDef, ImageSpriteDef } from "../engine/sim/types.ts";

type Loose = Record<string, unknown>;
const rec = (v: unknown): Loose => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Loose) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const TAG_NAME = /^[a-z0-9_]+$/;
const DIRECTIONS = ["forward", "reverse", "pingpong", "pingpong_reverse"];

/** Aseprite JSON 을 스프라이트·애니메이션으로 (image = images/ 의 이름). 오류가 하나라도 있으면 둘 다 비어 있다 */
export function asepriteToParts(image: string, raw: unknown): { sprites: Record<string, ImageSpriteDef>; animations: Record<string, AnimDef>; errors: string[] } {
  const errors: string[] = [];
  const sprites: Record<string, ImageSpriteDef> = {};
  const animations: Record<string, AnimDef> = {};
  const root = rec(raw);
  // frames 는 내보내기 옵션에 따라 배열(Array) 이거나 { 파일 이름: 프레임 } (Hash). 둘 다 적힌 순서가 프레임 순서다
  const frames = (Array.isArray(root.frames) ? root.frames : Object.values(rec(root.frames))).map(rec);
  if (!frames.length) errors.push("frames: 프레임이 없다 (Aseprite 의 Export Sprite Sheet 에서 JSON Data 를 켜고 내보낸다)");
  const durations: number[] = [];
  for (const [i, f] of frames.entries()) {
    const r = rec(f.frame), src = rec(f.sourceSize);
    const box = [r.x, r.y, r.w, r.h];
    if (!box.every((v) => typeof v === "number" && Number.isInteger(v) && v >= 0) || !(Number(r.w) > 0 && Number(r.h) > 0)) {
      errors.push(`frames[${i}].frame: { x, y, w, h } 정수 필요`);
      continue;
    }
    if (f.rotated === true) errors.push(`frames[${i}]: 회전된 프레임은 안 된다 (내보내기에서 회전 패킹을 끈다)`);
    if (f.trimmed === true || (f.sourceSize !== undefined && (src.w !== r.w || src.h !== r.h))) errors.push(`frames[${i}]: 잘린(Trim) 프레임은 안 된다 (내보내기에서 Trim Sprite·Trim Cels·Extrude·Inner Padding 을 끈다: 프레임 크기가 원본과 달라져 그림이 흔들린다)`);
    const ms = f.duration;
    if (!(typeof ms === "number" && Number.isFinite(ms) && ms > 0)) errors.push(`frames[${i}].duration: 양수 ms 필요`);
    durations.push(Number(ms));
    sprites[`${image}_${i}`] = { image, frame: [Number(r.x), Number(r.y), Number(r.w), Number(r.h)] };
  }
  for (const [i, t] of list(rec(root.meta).frameTags).map(rec).entries()) {
    const where = `meta.frameTags[${i}] "${String(t.name)}"`;
    const from = Number(t.from), to = Number(t.to);
    const direction = t.direction === undefined ? "forward" : String(t.direction);
    if (typeof t.name !== "string" || !TAG_NAME.test(t.name)) errors.push(`${where}: 태그 이름은 소문자·숫자·_ 만 (애니메이션 "${image}_<태그>" 가 된다. Aseprite 에서 태그 이름을 바꾼다, 예: "Run Fast" → run_fast)`);
    else if (Object.hasOwn(animations, `${image}_${t.name}`)) errors.push(`${where}: 같은 이름의 태그가 둘`);
    if (!(Number.isInteger(from) && Number.isInteger(to) && from >= 0 && from <= to && to < frames.length)) {
      errors.push(`${where}: from·to 가 프레임 범위(0..${frames.length - 1}) 밖`);
      continue;
    }
    if (!DIRECTIONS.includes(direction)) errors.push(`${where}: 모르는 direction "${direction}" (${DIRECTIONS.join("·")})`);
    if (t.repeat !== undefined && Number(t.repeat) !== 1) errors.push(`${where}: repeat ${String(t.repeat)} 는 안 된다 (비우면 반복, 1 이면 한 번만)`);
    if (t.repeat !== undefined && direction.startsWith("pingpong")) errors.push(`${where}: pingpong 태그의 repeat 는 안 된다 (한 번만 재생하려면 forward·reverse 로 프레임을 펼친다)`);
    let order = Array.from({ length: to - from + 1 }, (_, k) => from + k);
    if (direction.endsWith("reverse")) order.reverse(); // 끝 프레임에서 시작
    if (direction.startsWith("pingpong")) order = order.concat(order.slice(1, -1).reverse()); // 되돌아온다, 양 끝은 한 번씩
    animations[`${image}_${String(t.name)}`] = { frames: order.map((n) => `${image}_${n}`), frameMs: order.map((n) => durations[n]), ...(t.repeat !== undefined ? { loop: false } : {}) };
  }
  return errors.length ? { sprites: {}, animations: {}, errors } : { sprites, animations, errors };
}
