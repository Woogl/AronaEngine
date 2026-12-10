// game.json 정적 검증기: 이름 참조·컴포넌트·시스템 파라미터 오류를 실행 전에 문자열 목록으로 돌려준다.
import { parseNotes } from "./music.ts";
import { SCHEMA_VERSION } from "./migrate.ts";
import { gameTagErrors } from "./game-tags.ts";
import { DEVICES, isDeviceText, playerRef, STRING_REF, VAR_REF } from "./locale.ts";
import { MAX_SAVE_SLOTS } from "./save.ts";
import { sceneDef } from "./world.ts";
import { DEFAULT_COLLIDER, extendsChain, MAX_CHILD_DEPTH, resolvePrefab } from "./prefabs.ts";
import { tileSpawns } from "./tilemap.ts";
import { BLEND_MODES, TRANSITION_KINDS, WHITE } from "./draw.ts";
import { polyRing, spriteSize } from "./picture.ts";
import { rigErrors } from "./rig.ts";
import { is3d, isSolidPicture, solidErrors } from "./solid.ts";
import { navErrors } from "./nav.ts";
import { streamErrors } from "./stream.ts";
import { terrainErrors } from "./terrain.ts";
import { BUILTIN_COMPONENTS, componentFields, splitField, usedSystems } from "./components.ts";
import { CHILDREN_TAG, dataDecls, STAGES, type RefKind, type Ref, type Report, type Stage } from "./params.ts";
import { KIT_PREFABS, widgetSpawns } from "./kit.ts";
import { checkSchema, cursorSchema, touchSchema, uiSchema, widgetsSchema } from "./schema.ts";
import type { Blend, GameDef, InputDevice, SystemRegistry, TouchDef, WidgetButton } from "./types.ts";
import { DIR_ACTIONS } from "./types.ts";

const PAD_BUTTONS = new Set(
  "A B X Y LB RB LT RT Back Start LS RS Up Down Left Right LStickLeft LStickRight LStickUp LStickDown".split(" "),
);

/** 플레이어 수 상한 (입력 토큰의 플레이어 번호는 한 자리다) */
export const MAX_PLAYERS = 4;

/** 엔진이 파라미터 없이 고정 이름으로 내는 이벤트 (씬 전환의 scene, 상태 머신의 fsm, 진행 저장의 save·load·loaded) */
export const FIXED_EVENTS = ["scene", "fsm", "save", "load", "loaded"] as const;
/** 그중 게임이 직접 낼 수 없는 것 (ctx.emit 이 막는다: 이 이벤트가 저장소를 움직인다) */
const SAVE_EVENTS: readonly string[] = ["save", "load", "loaded"];

/** 빛·어둠의 색: 투명도 없는 16진 색 (빛 지도에 그대로 더하고 곱한다) */
const HEX_COLOR = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

/** 게임 제목·설명 최대 글자 수 (게임 목록 카드·링크 미리보기) */
const MAX_TITLE = 40;
const MAX_DESCRIPTION = 120;

/** 게임 정의(JSON) 정적 검증. AI가 JSON을 고친 뒤 가장 먼저 돌리는 피드백 루프. 에러 문자열 배열을 반환. */
export function validateDef(def: GameDef, systems: SystemRegistry): string[] {
  return checkDef(def, systems).errors;
}

/** 실패는 아니지만 한 번 볼 만한 것 (화면 글에 박은 키 이름 등). 계약 테스트가 경고로 남긴다 (engine/test/warnings.ts) */
export function defWarnings(def: GameDef, systems: SystemRegistry): string[] {
  return checkDef(def, systems).warnings;
}

function checkDef(def: GameDef, systems: SystemRegistry): { errors: string[]; warnings: string[] } {
  const errs: string[] = nameErrors(def, systems);
  const warns: string[] = [];
  const hint = (cond: unknown, msg: string) => void (!cond && warns.push(msg));
  const need = (cond: unknown, msg: string) => void (!cond && errs.push(msg));
  need(def.id && typeof def.id === "string", "id: 문자열 필요");
  need(def.schemaVersion === undefined || def.schemaVersion === SCHEMA_VERSION, `schemaVersion ${def.schemaVersion}: 지금 버전은 ${SCHEMA_VERSION} (조립을 거치면 올라간다: npm run assemble)`);
  need(def.tickRate > 0, "tickRate: 양수 필요");
  for (const name of [undefined, ...Object.keys(def.scenes ?? {})]) {
    const d = name === undefined ? def : sceneDef(def, name);
    need(!(d.mouseLook && d.pointer), `${name === undefined ? "" : `scenes.${name}: `}mouseLook 과 pointer 는 한 씬에서 함께 켜지 않는다 (마우스를 잠그면 포인터 위치가 멈춘다. 메뉴 씬은 "mouseLook": false, "pointer": true)`);
  }
  // 기본 데이터: 게임 목록·링크 미리보기에 쓰인다 (thumbnail 은 선택이고 검사는 봇이 필요해 gameContract 에서)
  need(typeof def.title === "string" && def.title.trim(), "title: 비어 있지 않은 문자열 필요");
  need(typeof def.description === "string" && def.description.trim(), "description: 비어 있지 않은 문자열 필요");
  // 카드가 넘치지 않게 길이를 묶는다 (글자 = 코드 포인트, 한글·이모지도 한 글자)
  if (typeof def.title === "string") need([...def.title].length <= MAX_TITLE && !/[\r\n]/.test(def.title), `title: 한 줄 ${MAX_TITLE}자 이하 (지금 ${[...def.title].length}자)`);
  if (typeof def.description === "string") need([...def.description].length <= MAX_DESCRIPTION && !/[\r\n]/.test(def.description), `description: 한 줄 ${MAX_DESCRIPTION}자 이하 (지금 ${[...def.description].length}자)`);
  if (def.author !== undefined) need(typeof def.author === "string" && def.author.trim() && def.author.length <= 60, "author: 1~60자 문자열 필요");
  errs.push(...gameTagErrors(def.tags));
  for (const k of KIT_PREFABS) need(!Object.hasOwn(def.prefabs ?? {}, k), `prefabs.${k}: 키트 프리팹 이름이다 (엔진이 ui 스타일로 만든다. 다른 이름으로 만들고 extends 로 이어받는다)`);
  const prefabs = new Set([...Object.keys(def.prefabs ?? {}), ...KIT_PREFABS]);
  const sprites = new Set(Object.keys(def.sprites ?? {}));
  const anims = new Set(Object.keys(def.animations ?? {}));
  const scenes = new Set(Object.keys(def.scenes ?? {}));
  const music = new Set(Object.keys(def.music ?? {}));
  const componentNames = new Set([...Object.keys(BUILTIN_COMPONENTS), ...Object.keys(def.components ?? {})]);
  const isPicture = (n: string) => sprites.has(n) || anims.has(n);
  const isRig = (n: string) => Object.hasOwn(def.sprites ?? {}, n) && "bones" in (def.sprites ?? {})[n];
  const isSliced = (n: string) => {
    const sp = Object.hasOwn(def.sprites ?? {}, n) ? (def.sprites ?? {})[n] : undefined;
    return !!sp && "slice" in sp && sp.slice !== undefined;
  };
  /** 엔티티 sprite 로만 쓰는 그림 (뼈대 그림·입체 그림·9분할 그림): 타일·HUD 아이콘·배경 층으로는 그릴 수 없다 */
  const entityOnly = (n: string) => isRig(n) || isSolidPicture(def, n) || isSliced(n);
  const onlyEntity = (n: string) => (isSolidPicture(def, n) ? "입체" : isSliced(n) ? "9분할" : "뼈대");

  // 입력
  for (const [name, a] of Object.entries(def.actions ?? {})) {
    need(!/^[@~^]/.test(name), `actions.${name}: "@"·"~"·"^" 로 시작하는 이름은 포인터·스틱·마우스 시점 입력용으로 예약됨`);
    for (const m of a.mouse ?? []) need(["left", "middle", "right", "wheelUp", "wheelDown"].includes(m), `actions.${name}.mouse: left|middle|right|wheelUp|wheelDown 중 하나 ("${m}")`);
    for (const b of a.pad ?? []) need(PAD_BUTTONS.has(b), `actions.${name}.pad: 없는 버튼 "${b}" (가능: ${[...PAD_BUTTONS].join(" ")})`);
    need(a.label === undefined || (typeof a.label === "string" && a.label !== ""), `actions.${name}.label: 비어 있지 않은 글`);
  }
  // 여러 플레이어: 수, 플레이어별 값, 2번부터의 키, 씬이 덮어쓰는 값, 프리팹의 pawn 번호
  const players = def.players;
  const playerCount = players?.count ?? 1;
  /** 보는 플레이어가 있는 게임 (어느 씬이든 camera.perPlayer): 화면 글에 플레이어별 값 이름만 써도 된다 */
  const perPlayer = !!def.camera?.perPlayer || Object.values(def.scenes ?? {}).some((sc) => !!sc?.camera?.perPlayer);
  if (players) {
    need(Number.isInteger(players.count) && players.count >= 1 && players.count <= MAX_PLAYERS, `players.count: 1~${MAX_PLAYERS} 정수 (${players.count})`);
    need((players.keys ?? []).length < Math.max(players.count, 1), `players.keys: 2번 플레이어부터 한 칸씩이라 ${players.count - 1}칸까지 (${players.keys?.length}칸)`);
    for (const [k, v] of Object.entries(players.vars ?? {})) {
      need(["number", "string", "boolean"].includes(typeof v), `players.vars.${k}: 숫자·글·참거짓 값 (${JSON.stringify(v)})`);
    }
    const taken = new Map<string, string>(Object.entries(def.actions ?? {}).flatMap(([name, a]) => (a.keys ?? []).map((k): [string, string] => [k.toLowerCase(), `actions.${name}`])));
    (players.keys ?? []).forEach((map, i) => {
      for (const [action, keys] of Object.entries(map ?? {})) {
        const at = `players.keys[${i}].${action}`;
        need(Object.hasOwn(def.actions ?? {}, action), `${at}: 없는 액션 "${action}"`);
        const list = Array.isArray(keys) && keys.every((k) => typeof k === "string" && k !== "") ? keys : [];
        need(list.length > 0, `${at}: 키 이름 배열 (예: ["a"])`);
        for (const k of list) {
          need(!taken.has(k.toLowerCase()), `${at}: 키 "${k}" 는 ${taken.get(k.toLowerCase())} 가 이미 쓴다 (한 키는 한 플레이어의 한 액션에만)`);
          taken.set(k.toLowerCase(), at);
        }
      }
    });
  }
  for (const [name, sc] of Object.entries(def.scenes ?? {}))
    for (const [k, v] of Object.entries(sc?.players?.vars ?? {})) need(typeof players?.vars?.[k] === typeof v && Object.hasOwn(players?.vars ?? {}, k), `scenes.${name}.players.vars.${k}: players.vars 에 있는 값을 같은 타입으로만 덮어쓴다`);
  /** 화면이 읽는 이름 ({변수}·HUD repeat·bar): 전역 값이거나 "p1.score" 꼴의 플레이어별 값이거나 보는 플레이어의 값(플레이어별 값 이름만)인가 (number 면 숫자여야 한다) */
  const shown = (n: string, vars: GameDef["vars"], number = false) => {
    const p = playerRef(n);
    if (!p && !(n in vars) && perPlayer && Object.hasOwn(players?.vars ?? {}, n)) return !number || typeof players?.vars?.[n] === "number";
    if (!p) return n in vars && (!number || isNumberVar(n));
    const v = Object.hasOwn(players?.vars ?? {}, p.name) ? players?.vars?.[p.name] : undefined;
    return p.player >= 1 && p.player <= playerCount && v !== undefined && (!number || typeof v === "number");
  };
  // 스프라이트 / 애니메이션
  const whole = (n: unknown) => typeof n === "number" && Number.isInteger(n);
  for (const [name, im] of Object.entries(def.images ?? {}))
    need(whole(im.width) && whole(im.height) && im.width > 0 && im.height > 0 && typeof im.src === "string" && im.src.startsWith("data:image/png;base64,"), `images.${name}: 조립이 images/${name}.png 에서 만드는 값이다 (직접 쓰지 않는다)`);
  for (const [name, sp] of Object.entries(def.sprites ?? {})) {
    if ("anchor" in sp && sp.anchor !== undefined) need(Array.isArray(sp.anchor) && sp.anchor.length === 2 && sp.anchor.every((n) => typeof n === "number" && Number.isFinite(n)), `sprites.${name}.anchor: [x, y] 숫자 둘 (그림 안의 점)`);
    if ("slice" in sp && sp.slice !== undefined) {
      const sl = sp.slice, flat = "image" in sp || "pixels" in sp;
      const ok = flat && Array.isArray(sl) && sl.length === 4 && sl.every((n) => whole(n) && n >= 0);
      need(ok, `sprites.${name}.slice: PNG 조각·픽셀아트에만, [왼, 위, 오른, 아래] 0 이상 정수`);
      const size = ok && ("image" in sp ? Array.isArray(sp.frame) && sp.frame.length === 4 : Array.isArray(sp.pixels) && sp.pixels.length > 0) ? spriteSize(sp) : undefined;
      if (size) need(sl[0] + sl[2] < size.x && sl[1] + sl[3] < size.y, `sprites.${name}.slice: 테두리가 그림(${size.x}×${size.y})을 다 덮는다 (늘릴 가운데가 1px 이상 남아야 한다)`);
    }
    if ("image" in sp) {
      const im = Object.hasOwn(def.images ?? {}, sp.image) ? def.images?.[sp.image] : undefined;
      need(!("pixels" in sp) && !("shapes" in sp), `sprites.${name}: image 는 pixels·shapes 와 함께 못 씀`);
      need(!!im, `sprites.${name}.image: 없는 이미지 "${sp.image}" (images/${sp.image}.png)`);
      need(sp.smooth === undefined || typeof sp.smooth === "boolean", `sprites.${name}.smooth: true·false`);
      const f = sp.frame;
      const ok = Array.isArray(f) && f.length === 4 && f.every(whole) && f[0] >= 0 && f[1] >= 0 && f[2] > 0 && f[3] > 0;
      need(ok, `sprites.${name}.frame: [x, y, w, h] 정수 (w·h 양수)`);
      if (ok && im) need(f[0] + f[2] <= im.width && f[1] + f[3] <= im.height, `sprites.${name}.frame: 이미지 "${sp.image}" (${im.width}×${im.height}) 밖으로 나간다`);
      continue;
    }
    need(!("frame" in sp), `sprites.${name}.frame: image 와 함께만 쓴다`);
    need(!("scale" in sp) || "model" in sp, `sprites.${name}.scale: model 과 함께만 쓴다 (다른 그림은 원래 크기로 그린다)`);
    if ("bones" in sp) continue; // 뼈대 그림은 rigErrors
    if ("solids" in sp || "model" in sp) continue; // 3D 그림은 solidErrors
    need(!("smooth" in sp), `sprites.${name}.smooth: image 와 함께만 쓴다 (픽셀아트는 늘 선명하게, 벡터는 늘 매끈하게 그린다)`);
    if ("shapes" in sp) {
      need(!("pixels" in sp) && sp.size?.x > 0 && sp.size?.y > 0 && sp.shapes.length > 0, `sprites.${name}: 벡터 그림은 size(양수)+shapes(1개 이상), pixels 와 함께 못 씀`);
      sp.shapes.forEach((s, i) => {
        const at = `sprites.${name}.shapes[${i}]`;
        need([s.line, s.circle, s.poly].filter((v) => v !== undefined).length === 1, `${at}: line·circle·poly 중 하나만`);
        if (s.poly) need(s.poly.length >= 6 && s.poly.length % 2 === 0 && s.width === undefined && s.closed === undefined, `${at}.poly: [x1,y1,x2,y2,...] 점 3개 이상 (채우기라 width·closed 없음)`);
        if (s.poly) need(!touches(s.poly), `${at}.poly: 이어지지 않은 두 점이 같은 자리 (한 점에서 맞닿은 모양은 다각형 두 개로 나눈다)`);
        need(s.color2 === undefined || s.poly !== undefined, `${at}.color2: poly 와 함께만 (그라데이션 아래 색)`);
        if (s.line) need(s.line.length >= (s.closed ? 6 : 4) && s.line.length % 2 === 0, `${at}.line: [x1,y1,x2,y2,...] 점 2개 이상 (closed 는 3개 이상)`);
        if (s.circle) need(s.circle.length === 3 && s.circle[2] > 0, `${at}.circle: [cx,cy,r] (r 양수)`);
        need(s.width === undefined || s.width > 0, `${at}.width: 양수`);
      });
      continue;
    }
    need(sp.pixels?.length > 0, `sprites.${name}: pixels 비어 있음`);
    sp.pixels?.forEach((row, y) => {
      need(row.length === sp.pixels[0].length, `sprites.${name}.pixels[${y}]: 너비 ${row.length} ≠ 첫 줄 ${sp.pixels[0].length}`);
      for (const ch of row) if (ch !== "." && !(ch in sp.palette)) need(false, `sprites.${name}.pixels[${y}]: palette 에 없는 문자 "${ch}"`);
    });
  }
  for (const [name, an] of Object.entries(def.animations ?? {})) {
    need(!sprites.has(name), `animations.${name}: 같은 이름의 스프라이트가 있음`);
    if ("rig" in an || "clip" in an) continue; // 뼈대 애니메이션은 rigErrors, 모델 애니메이션은 solidErrors
    need(an.frames?.length > 0, `animations.${name}: frames 비어 있음`);
    const ms = an.frameMs;
    const positive = (m: unknown) => typeof m === "number" && Number.isFinite(m) && m > 0;
    need(Array.isArray(ms) ? ms.length === an.frames?.length && ms.every(positive) : positive(ms),
      `animations.${name}: frameMs 는 양수 하나(모든 프레임) 또는 frames 와 같은 길이의 양수 배열 (프레임당 ms)`);
    for (const f of an.frames ?? []) need(sprites.has(f) && !isRig(f), `animations.${name}: 없는 스프라이트 "${f}" (뼈대 그림은 뼈대 애니메이션 rig 로)`);
    const solid = (an.frames ?? []).filter((f) => sprites.has(f) && is3d((def.sprites ?? {})[f])).length;
    need(solid === 0 || solid === an.frames?.length, `animations.${name}: 3D 그림(solids)과 2D 그림을 한 애니메이션에 섞지 않는다`);
    const sliced = (an.frames ?? []).filter(isSliced).length;
    need(sliced === 0 || sliced === an.frames?.length, `animations.${name}: 9분할 그림(slice)과 다른 그림을 한 애니메이션에 섞지 않는다 (collider 를 채우는 그림과 원래 크기 그림이 번갈아 나온다)`);
  }
  for (const e of rigErrors(def)) need(false, e);
  for (const e of solidErrors(def, (n) => sceneDef(def, n))) need(false, e);
  for (const e of terrainErrors(def, (n) => sceneDef(def, n))) need(false, e);
  for (const e of navErrors(def, (n) => sceneDef(def, n))) need(false, e);
  for (const e of streamErrors(def, (n) => sceneDef(def, n))) need(false, e);
  // 컴포넌트: 선언은 { 필드: 기본값 }, 프리팹은 선언된 컴포넌트·필드만, 값 타입은 기본값과 같아야 함
  const scalarType = (v: unknown) => (["number", "string", "boolean"].includes(typeof v) ? typeof v : undefined);
  const isPlain = (v: unknown) => typeof v === "object" && v !== null && !Array.isArray(v);
  // Object.prototype 의 이름(constructor, __proto__ 등)은 컴포넌트·필드 이름으로 쓸 수 없다
  const badName = (n: string) => n === "__proto__" || n in Object.prototype || n.includes(".");
  for (const [name, fields] of Object.entries(def.components ?? {})) {
    need(!Object.hasOwn(BUILTIN_COMPONENTS, name), `components.${name}: 빌트인 컴포넌트 이름과 겹침 (${Object.keys(BUILTIN_COMPONENTS).join(", ")})`);
    need(!badName(name), `components.${name}: 쓸 수 없는 이름 ("." 포함 또는 constructor 같은 예약어)`);
    if (!isPlain(fields)) {
      need(false, `components.${name}: { 필드: 기본값 } 객체여야 함 (태그는 {})`);
      continue;
    }
    for (const [f, v] of Object.entries(fields)) {
      need(!badName(f), `components.${name}.${f}: 쓸 수 없는 필드 이름`);
      need(scalarType(v), `components.${name}.${f}: 기본값은 number|string|boolean`);
    }
  }
  const usedComponents = new Set<string>();
  // 시스템 전용 컴포넌트의 프리팹 목록 필드 (예: spawner.prefab = "bat bat bat_big")
  const prefabFields = new Map<string, string[]>();
  for (const use of usedSystems(def))
    for (const [c, decl] of Object.entries((Object.hasOwn(systems, use) ? systems[use].components : undefined) ?? {})) if (decl.prefabFields) prefabFields.set(c, decl.prefabFields);
  /** 프리팹(extends 를 푼 값)의 프리팹 목록 필드 → [경로, 이름들] */
  const prefabLists = (name: string): [string, string[]][] => {
    if (extendsChain(def, name).cycle) return []; // 순환은 아래에서 따로 거부한다
    const comps = resolvePrefab(def, name)?.components ?? {};
    return [...prefabFields].flatMap(([c, fs]) =>
      Object.hasOwn(comps, c) ? fs.map((f): [string, string[]] => [`prefabs.${name}.components.${c}.${f}`, String(comps[c]?.[f] ?? componentFields(def, c)?.[f] ?? "").split(/\s+/).filter(Boolean)]) : [],
    );
  };
  for (const [name, p] of Object.entries(def.prefabs ?? {})) {
    for (const [path, names] of prefabLists(name)) {
      need(names.length > 0, `${path}: 프리팹 이름이 하나 이상 필요 (공백으로 나눈 목록)`);
      for (const n of names) need(prefabs.has(n), `${path}: 없는 프리팹 "${n}"`);
    }
    if (p.sprite) need(isPicture(p.sprite), `prefabs.${name}.sprite: 없는 스프라이트/애니메이션 "${p.sprite}"`);
    const own = !extendsChain(def, name).cycle ? resolvePrefab(def, name)?.components : undefined;
    if (own?.screen) need(!own.button, `prefabs.${name}: screen 엔티티는 아직 button 과 함께 못 쓴다 (포인터는 월드 좌표다)`);
    for (const [c, values] of Object.entries(p.components ?? {})) {
      usedComponents.add(c);
      const fields = componentFields(def, c);
      if (!isPlain(values)) {
        need(false, `prefabs.${name}.components.${c}: 객체여야 함 (기본값 그대로면 {})`);
        continue;
      }
      if (!fields) {
        need(false, `prefabs.${name}.components.${c}: 선언되지 않은 컴포넌트 (game.json components 에 추가. 가능: ${[...componentNames].join(", ")})`);
        continue;
      }
      for (const [f, v] of Object.entries(values ?? {})) {
        if (!Object.hasOwn(fields, f)) need(false, `prefabs.${name}.components.${c}.${f}: 없는 필드 (가능: ${Object.keys(fields).join(", ") || "없음"})`);
        else need(scalarType(v) === typeof fields[f], `prefabs.${name}.components.${c}.${f}: ${typeof fields[f]} 이어야 함 (실제 ${JSON.stringify(v)})`);
      }
    }
    if (p.facing !== undefined) need(p.facing === 1 || p.facing === -1, `prefabs.${name}.facing: 1 또는 -1`);
    const col = { ...DEFAULT_COLLIDER, ...(extendsChain(def, name).cycle ? p : resolvePrefab(def, name))?.collider };
    if (col.shape === "circle") need(col.w === col.h, `prefabs.${name}.collider: circle 은 w = h = 지름 (실제 w ${col.w}, h ${col.h})`);
    if (p.extends !== undefined) {
      if (!prefabs.has(p.extends)) need(false, `prefabs.${name}.extends: 없는 프리팹 "${p.extends}"`);
      else {
        const { chain, cycle } = extendsChain(def, name);
        need(!cycle, `prefabs.${name}.extends: 순환 (${chain.join(" → ")} → ${chain[0]} …)`);
      }
    }
    if (p.children !== undefined) {
      if (!Array.isArray(p.children)) need(false, `prefabs.${name}.children: 배열이어야 함`);
      else
        p.children.forEach((ch: unknown, i) => {
          const c = ch as { prefab?: unknown } | null;
          if (!isPlain(c) || typeof c?.prefab !== "string") need(false, `prefabs.${name}.children[${i}]: { prefab, offset?, flip? } 객체여야 함`);
          else need(prefabs.has(c.prefab), `prefabs.${name}.children[${i}].prefab: 없는 프리팹 "${c.prefab}"`);
        });
    }
  }
  // 자식 그래프: 순환(A 의 자식이 다시 A 를 낳음)과 너무 깊은 트리를 막는다 (한 번의 DFS, 3색 표시)
  const childrenOf = (n: string): string[] => {
    try {
      const ch: unknown = resolvePrefab(def, n)?.children;
      return Array.isArray(ch) ? ch.flatMap((c: { prefab?: unknown } | null) => (typeof c?.prefab === "string" && prefabs.has(c.prefab) ? [c.prefab] : [])) : [];
    } catch {
      return []; // extends 순환은 위에서 보고
    }
  };
  const color = new Map<string, "grey" | "black">();
  const depthOf = new Map<string, number>();
  const visit = (n: string, path: string[]): number => {
    if (color.get(n) === "black") return depthOf.get(n)!;
    if (color.get(n) === "grey") {
      need(false, `prefabs.${n}.children: 순환 (${[...path.slice(path.indexOf(n)), n].join(" → ")})`);
      return 0;
    }
    color.set(n, "grey");
    let d = 0;
    for (const c of childrenOf(n)) d = Math.max(d, 1 + visit(c, [...path, n]));
    color.set(n, "black");
    depthOf.set(n, d);
    return d;
  };
  for (const n of prefabs) if (visit(n, []) > MAX_CHILD_DEPTH) need(false, `prefabs.${n}.children: 자식 깊이 ${depthOf.get(n)} 이 한도 ${MAX_CHILD_DEPTH} 를 넘음`);
  // 시스템이 고르는 컴포넌트는 선언되어 있고, 게임 컴포넌트라면 어떤 프리팹이 가지고 있어야 한다
  const hasComponent = (n: string) => Object.hasOwn(BUILTIN_COMPONENTS, n) || usedComponents.has(n);
  const fieldType = (path: string) => {
    const [c, f] = splitField(path);
    const fields = componentFields(def, c);
    return fields && Object.hasOwn(fields, f) ? typeof fields[f] : undefined;
  };
  // 사운드 / 음악 / 파티클
  for (const [ev, snd] of Object.entries(def.sfx ?? {})) need(def.sounds?.[snd], `sfx.${ev}: 없는 사운드 "${snd}"`);
  const unit = (v: number | undefined) => v === undefined || (v >= 0 && v <= 1);
  for (const [name, snd] of Object.entries(def.sounds ?? {})) need(unit(snd.volume), `sounds.${name}.volume: 0~1 (${snd.volume})`);
  for (const [name, m] of Object.entries(def.music ?? {})) {
    if ("file" in m) {
      need(unit(m.volume), `music.${name}.volume: 0~1 (${m.volume})`);
      need(m.bpm === undefined || m.bpm > 0, `music.${name}.bpm: 양수 필요`);
      const start = m.loopStart ?? 0;
      need(start >= 0 && (m.offset ?? 0) >= 0, `music.${name}: loopStart·offset 은 0 이상 (초)`);
      need(m.loopEnd === undefined || m.loopEnd > start, `music.${name}.loopEnd: loopStart(${start}) 보다 커야 한다 (${m.loopEnd})`);
      continue;
    }
    need(m.bpm > 0, `music.${name}.bpm: 양수 필요`);
    need(m.voices?.length > 0, `music.${name}.voices: 비어 있음`);
    m.voices?.forEach((v, i) => {
      const r = parseNotes(v.notes ?? "");
      if ("error" in r) need(false, `music.${name}.voices[${i}].notes: ${r.error}`);
    });
  }
  if (def.bgm) need(music.has(def.bgm), `bgm: 없는 음악 "${def.bgm}"`);
  for (const [name, p] of Object.entries(def.particles ?? {})) {
    need((p.count === undefined || p.count > 0) && p.lifespan > 0, `particles.${name}: count/lifespan 양수 필요`);
    need(p.colors?.length > 0, `particles.${name}.colors: 비어 있음`);
    need(p.speed?.length === 2 && p.speed[0] <= p.speed[1], `particles.${name}.speed: [min, max] 필요`);
    need(p.blend === undefined || BLEND_MODES.includes(p.blend), `particles.${name}.blend: ${BLEND_MODES.join("·")} 중 하나 ("${p.blend}")`);
    need(p.stretch === undefined || p.stretch >= 1, `particles.${name}.stretch: 1 이상 필요`);
    need(p.bounce === undefined || (p.bounce >= 0 && p.bounce <= 1), `particles.${name}.bounce: 0~1 필요`);
    need(p.bounce === undefined || p.solid === true, `particles.${name}.bounce: solid 조각에만 쓴다 (solid: true)`);
  }
  for (const [ev, pt] of Object.entries(def.fx ?? {})) {
    need(def.particles?.[pt], `fx.${ev}: 없는 파티클 "${pt}"`);
    need(!def.particles?.[pt] || def.particles[pt].count !== undefined, `fx.${ev}: 파티클 "${pt}" 에 count 필요 (한 번에 터지는 수)`);
  }
  // 다국어 글
  const strings = new Set<string>();
  if (def.locale) {
    const { langs, strings: table } = def.locale;
    const lv = def.locale.var;
    need((langs === undefined) === (lv === undefined), "locale: langs 와 var 는 함께 적거나 함께 뺀다 (빼면 언어가 하나)");
    need(typeof table === "object" && table !== null && !Array.isArray(table), "locale.strings: 키 → 글 묶음이 필요");
    if (langs !== undefined) {
      need(Array.isArray(langs) && langs.length > 0 && new Set(langs).size === langs.length && langs.every((l) => typeof l === "string" && l.trim() !== ""), "locale.langs: 서로 다른 언어 코드가 하나 이상 필요");
      need(typeof lv === "string" && Object.hasOwn(def.vars, lv), `locale.var: vars 에 없는 변수 "${lv}"`);
      if (typeof lv === "string" && Object.hasOwn(def.vars, lv)) need(typeof def.vars[lv] === "string" && langs?.includes(String(def.vars[lv])), `locale.var: vars.${lv} 의 값은 langs 의 언어 코드 (${langs?.join("·")}) ("${def.vars[lv]}")`);
      for (const [name, sc] of Object.entries(def.scenes ?? {})) need(!(typeof lv === "string" && sc?.vars && Object.hasOwn(sc.vars, lv)), `scenes.${name}.vars: 언어 변수 "${lv}" 는 씬이 덮어쓰지 않는다 (고른 언어가 사라진다)`);
    }
    /** 언어별 글 하나: langs 가 있으면 언어마다 하나씩인 배열, 없으면 문자열 하나. keyboard = 키보드 장치 글(keys)이라 키 이름을 써도 된다 */
    const texts = (where: string, t: unknown, keyboard = false) => {
      const list = langs ? (Array.isArray(t) ? t : []) : [t];
      const full = (x: unknown) => typeof x === "string" && x !== "";
      need(langs ? Array.isArray(t) && t.length === langs.length && t.every(full) : full(t), langs ? `${where}: 언어마다 글 하나씩 필요 (langs ${langs.length}개)` : `${where}: 언어가 하나(langs 없음)면 글은 빈 글이 아닌 문자열 하나`);
      for (const x of list) {
        need(typeof x !== "string" || !x.includes("{@"), `${where}: 문자열 안에서 다른 문자열({@키})을 쓰지 않는다`);
        if (!keyboard && typeof x === "string") keyNameCheck(hint, where, x);
        for (const m of typeof x === "string" ? x.matchAll(VAR_REF) : []) need(shown(m[1], def.vars), `${where}: 없는 변수 {${m[1]}}`);
      }
    };
    for (const [k, t] of Object.entries(table ?? {})) {
      strings.add(k);
      if (!isDeviceText(t)) {
        texts(`locale.strings.${k}`, t);
        continue;
      }
      need(t.keys !== undefined, `locale.strings.${k}: 장치별 글은 keys(키보드·마우스)의 글이 꼭 있다`);
      for (const [d, dt] of Object.entries(t)) {
        need(DEVICES.includes(d as InputDevice), `locale.strings.${k}.${d}: 입력 장치는 ${DEVICES.join("·")}`);
        texts(`locale.strings.${k}.${d}`, dt, d === "keys");
      }
    }
  }
  /** 글(HUD text·label.text)의 {변수}·{@문자열 키} 가 있는 이름인지 */
  const textRefs = (ok: (cond: unknown, msg: string) => void, where: string, text: string, vars: GameDef["vars"]) => {
    for (const m of text.matchAll(VAR_REF)) ok(shown(m[1], vars), `${where}: 없는 변수 {${m[1]}}`);
    for (const m of text.matchAll(STRING_REF)) ok(strings.has(m[1]), `${where}: locale.strings 에 없는 문자열 {@${m[1]}}`);
    ok(text.replace(STRING_REF, "").indexOf("{@") < 0, `${where}: 잘못 쓴 문자열 참조 "${text}" ({@키} 꼴로)`);
    keyNameCheck(hint, where, text.replace(STRING_REF, ""));
  };
  /** 버튼의 할 일(goto·push·pop·emit): 있는 씬·이벤트 이름 규칙, 씬으로 가는 일은 하나만 */
  const buttonRefs = (ok: (cond: unknown, msg: string) => void, where: string, b: { goto?: unknown; push?: unknown; pop?: unknown; emit?: unknown }) => {
    for (const k of ["goto", "push"] as const) if (typeof b[k] === "string" && b[k] !== "") ok(scenes.has(b[k]), `${where}.${k}: 없는 씬 "${b[k]}"`);
    ok([b.goto, b.push, b.pop].filter((v) => v !== undefined && v !== "" && v !== false).length <= 1, `${where}: goto·push·pop 은 하나만`);
    if (typeof b.emit === "string" && b.emit !== "") ok(NAME_RULES.word.re.test(b.emit), `${where}.emit: 이벤트 이름 "${b.emit}" 은 ${NAME_RULES.word.doc}`);
  };
  /** 슬라이더(var·min·max·step): game.json vars 의 숫자 변수, min < max, step 양수 (안 적은 값은 slider 컴포넌트 기본값) */
  const sliderRefs = (ok: (cond: unknown, msg: string) => void, where: string, s: { var?: unknown; min?: unknown; max?: unknown; step?: unknown }) => {
    const base = BUILTIN_COMPONENTS.slider.fields, n = (x: unknown, d: unknown) => Number(x ?? d);
    ok(typeof s.var === "string" && Object.hasOwn(def.vars ?? {}, s.var) && typeof def.vars[s.var] === "number", `${where}.var: game.json vars 의 숫자 변수가 필요 ("${String(s.var ?? "")}")`);
    const min = n(s.min, base.min), max = n(s.max, base.max), step = n(s.step, base.step);
    ok(min < max, `${where}: min < max 필요`);
    ok(step > 0, `${where}.step: 양수 필요`);
    if (!(min < max && step > 0)) return;
    ok([min, max, step].every(Number.isInteger) && (max - min) % step === 0, `${where}: min·max·step 은 정수, max - min 은 step 의 배수 (${min}~${max}, ${step} 씩)`);
    const v = typeof s.var === "string" ? def.vars?.[s.var] : undefined;
    if (typeof v === "number") ok(v >= min && v <= max, `${where}.var: vars.${String(s.var)} 의 처음 값 ${v} 이 ${min}~${max} 밖이다`);
  };
  // 터치 조작: 게임과 씬마다 (모양 → 버튼 액션 → 누를 방향 액션)
  const dirAction = DIR_ACTIONS.some((d) => Object.hasOwn(def.actions ?? {}, d));
  const touchDefs: [string, TouchDef | undefined][] = [["touch", def.touch], ...Object.entries(def.scenes ?? {}).map(([n, sc]): [string, TouchDef | undefined] => [`scenes.${n}.touch`, sc.touch])];
  for (const [where, t] of touchDefs) {
    if (t === undefined) continue;
    const bad = checkSchema(touchSchema, t, where);
    for (const e of bad) need(false, e);
    if (bad.length) continue;
    for (const key of ["buttons", "leftButtons"] as const) {
      const bs = t[key] ?? [];
      for (const b of bs) need(Object.hasOwn(def.actions ?? {}, b), `${where}.${key}: 없는 액션 "${b}"`);
      for (const b of bs) need(!DIR_ACTIONS.includes(b), `${where}.${key}: 방향 액션 "${b}" 은 touch.move 가 누른다`);
    }
    const all = [...(t.buttons ?? []), ...(t.leftButtons ?? [])];
    need(new Set(all).size === all.length, `${where}.buttons·leftButtons: 같은 액션을 두 번 적었다`);
    need(!t.leftButtons?.length || t.move === "none", `${where}.leftButtons: 왼쪽 아래는 이동 조작 자리라 move 가 "none" 일 때만 쓴다 (지금 "${t.move ?? "자동"}")`);
    need(!t.move || t.move === "none" || dirAction, `${where}.move: "${t.move}" 가 누를 방향 액션(left/right/up/down)이 없다`);
    need(t.move !== "sides" || ["left", "right"].every((d) => Object.hasOwn(def.actions ?? {}, d)), `${where}.move: "sides" 는 left·right 액션이 둘 다 있어야 한다`);
    need(t.stick === undefined || t.move === undefined || t.move === "stick", `${where}.stick: 조이스틱 모양은 move 가 "stick" 일 때만 쓴다 (지금 "${t.move}")`);
  }
  // 스타일: 꼴(없는 키·타입)은 스키마로, 크기는 양수
  const uiErrs = def.ui === undefined ? [] : checkSchema(uiSchema, def.ui, "ui");
  for (const e of uiErrs) need(false, e);
  for (const [k, part] of Object.entries(uiErrs.length ? {} : (def.ui ?? {})))
    for (const [f, v] of Object.entries(part ?? {})) {
      if (typeof v === "number") need(v > 0 || ((f === "gap" || f === "pad") && v === 0), `ui.${k}.${f}: 양수 필요 (${v})`);
      if (f === "sprite" && typeof v === "string") {
        const sp = Object.hasOwn(def.sprites ?? {}, v) ? def.sprites?.[v] : undefined;
        need(!!sp && "slice" in sp && sp.slice !== undefined, `ui.${k}.sprite: "${v}" 는 slice 가 있는 스프라이트여야 한다 (크기가 다른 버튼·패널을 채운다)`);
      }
    }
  for (const [name, act] of Object.entries(def.actions ?? {})) if (typeof act.label === "string") textRefs(need, `actions.${name}.label`, act.label, def.vars);
  // 시스템 데이터 (dataMap, 기능 모듈·게임 시스템): 그 시스템을 쓰는 게임만 갖고, 항목마다 꼴(item)·글({변수}·{@키})·항목 이름·모듈의 check 를 본다
  const used = new Set(usedSystems(def));
  const raw = def as unknown as Record<string, unknown>;
  const entryOk = (key: string, name: string) => isPlain(raw[key]) && Object.hasOwn(raw[key] as object, name);
  for (const decl of dataDecls(systems)) {
    const data = raw[decl.key];
    if (data === undefined) continue;
    const owners = Object.entries(systems).filter(([, sys]) => sys.data?.includes(decl)).map(([n]) => n);
    need(owners.some((n) => used.has(n)), `${decl.key}: ${owners.join("·")} 시스템의 데이터다 (systems 에 { "use": "${owners[0]}" } 가 있어야 쓴다)`);
    if (!isPlain(data)) {
      need(false, `${decl.key}: { 이름: 값 } 객체여야 함`);
      continue;
    }
    for (const [name, value] of Object.entries(data as Record<string, unknown>)) {
      const r: Report = { errors: [], refs: [] };
      decl.item.check(value, `${decl.key}.${name}`, r);
      for (const e of r.errors) need(false, e);
      for (const ref of r.refs) {
        if (ref.kind === "text") textRefs(need, ref.path, ref.name, def.vars);
        else if (ref.kind === "entry" && ref.of !== undefined) need(entryOk(ref.of, ref.name), `${ref.path}: ${ref.of} 에 없는 항목 "${ref.name}"`);
        else need(false, `${ref.path}: 모듈 데이터에서는 text()·entry() 말고 다른 이름 참조를 쓸 수 없다 (모듈의 check 로 본다)`);
      }
      const problem = r.errors.length ? undefined : decl.check?.(name, value, def);
      need(!problem, `${decl.key}.${name}: ${problem}`);
    }
  }
  for (const name of prefabs) {
    const comps = extendsChain(def, name).cycle ? undefined : resolvePrefab(def, name)?.components;
    const label = comps?.label;
    if (comps?.button) buttonRefs(need, `prefabs.${name}.components.button`, comps.button);
    if (comps?.slider && !(KIT_PREFABS as readonly string[]).includes(name)) {
      need(comps.button, `prefabs.${name}: slider 컴포넌트에는 button 이 함께 필요하다 (focus 가 포커스를 둔다)`);
      sliderRefs(need, `prefabs.${name}.components.slider`, comps.slider);
      const b = comps.button ?? {};
      need(![b.goto, b.push, b.pop].some((v) => v !== undefined && v !== "" && v !== false), `prefabs.${name}: 슬라이더는 고르지 않으므로 button 의 goto·push·pop 을 쓸 수 없다 (값이 바뀔 때의 일은 emit)`);
    }
    const pawn = comps?.pawn?.player;
    need(pawn === undefined || (typeof pawn === "number" && Number.isInteger(pawn) && pawn >= 1 && pawn <= playerCount), `prefabs.${name}.components.pawn.player: 1~${playerCount} (game.json players.count) 의 플레이어 번호 (${pawn})`);
    if (comps?.emitter) {
      const { particles, rate, w, h } = comps.emitter;
      need(typeof particles === "string" && Object.hasOwn(def.particles ?? {}, particles), `prefabs.${name}.components.emitter.particles: particles 에 없는 이름 "${String(particles)}"`);
      need(rate === undefined || (typeof rate === "number" && rate >= 0), `prefabs.${name}.components.emitter.rate: 0 이상 필요 (${String(rate)})`);
      for (const [k, v] of [["w", w], ["h", h]] as const) need(v === undefined || (typeof v === "number" && v >= 0), `prefabs.${name}.components.emitter.${k}: 0 이상 필요 (${String(v)})`);
      for (const k of ["x", "y"] as const) need(comps.emitter[k] === undefined || typeof comps.emitter[k] === "number", `prefabs.${name}.components.emitter.${k}: 숫자 필요 (${String(comps.emitter[k])})`);
    }
    if (comps?.glow) {
      const { r, color } = comps.glow;
      need(r === undefined || (typeof r === "number" && r > 0), `prefabs.${name}.components.glow.r: 양수 필요 (${String(r)})`);
      need(color === undefined || (typeof color === "string" && HEX_COLOR.test(color)), `prefabs.${name}.components.glow.color: #rgb·#rrggbb 색 필요 ("${String(color)}")`);
    }
    for (const [comp, field] of [["look", "tint"], ["flash", "color"]] as const) {
      const v = comps?.[comp]?.[field];
      need(v === undefined || (typeof v === "string" && HEX_COLOR.test(v)), `prefabs.${name}.components.${comp}.${field}: #rgb·#rrggbb 색 필요 ("${String(v)}")`);
    }
    const mix = comps?.look?.mix;
    need(mix === undefined || (typeof mix === "number" && mix >= 0 && mix <= 1), `prefabs.${name}.components.look.mix: 0~1 (${String(mix)})`);
    const blend = comps?.look?.blend;
    need(blend === undefined || BLEND_MODES.includes(blend as Blend), `prefabs.${name}.components.look.blend: ${BLEND_MODES.join("·")} 중 하나 ("${blend}")`);
    if (!label) continue;
    if (typeof label.text === "string") textRefs(need, `prefabs.${name}.components.label.text`, label.text, def.vars);
    need(label.align === undefined || ["center", "left", "right"].includes(String(label.align)), `prefabs.${name}.components.label.align: center·left·right 중 하나 ("${label.align}")`);
  }
  if (def.lookSpeed !== undefined) {
    const v = def.vars[def.lookSpeed];
    need(typeof v === "number" && v >= 10 && v <= 400, `lookSpeed: vars.${def.lookSpeed} 는 10~400 숫자여야 한다 (시점 감도 %, 100 = 기본) (${v})`);
    need(!!def.mouseLook || Object.values(def.scenes ?? {}).some((sc) => sc?.mouseLook), "lookSpeed: mouseLook 을 쓰는 게임에만 둔다");
    for (const [name, sc] of Object.entries(def.scenes ?? {})) need(!(sc?.vars && Object.hasOwn(sc.vars, def.lookSpeed)), `scenes.${name}.vars: 시점 감도 변수 "${def.lookSpeed}" 는 씬이 덮어쓰지 않는다`);
  }
  for (const key of ["volume", "musicVolume", "sfxVolume"] as const) {
    const vol = def[key];
    if (vol === undefined) continue;
    const own = typeof vol === "string" && Object.hasOwn(def.vars, vol);
    need(own, `${key}: vars 에 없는 변수 "${vol}" (소리 크기 0~100 을 담은 변수 이름을 적는다)`);
    if (own) need(typeof def.vars[vol] === "number" && def.vars[vol] >= 0 && def.vars[vol] <= 100, `${key}: vars.${vol} 의 값은 0~100 숫자 (${def.vars[vol]})`);
    for (const [name, sc] of Object.entries(def.scenes ?? {})) need(!(own && sc?.vars && Object.hasOwn(sc.vars, vol)), `scenes.${name}.vars: 소리 크기 변수 "${vol}" 는 씬이 덮어쓰지 않는다 (설정이 씬을 넘어 남게)`);
  }
  // 변수의 타입: 처음 값(game.json vars, 씬에만 있는 변수는 처음 나온 씬)의 타입. 씬이 덮어쓰는 값도 같은 타입이어야 한다
  const varTypes = new Map<string, string>(Object.entries(def.vars ?? {}).map(([k, v]) => [k, typeof v]));
  for (const [name, sc] of Object.entries(def.scenes ?? {}))
    for (const [k, v] of Object.entries(sc?.vars ?? {})) {
      const t = varTypes.get(k);
      if (t === undefined) varTypes.set(k, typeof v);
      else need(t === typeof v, `scenes.${name}.vars.${k}: 변수의 타입은 처음 값과 같아야 한다 (${t}, 받은 값 ${JSON.stringify(v)})`);
    }
  const isNumberVar = (n: string) => varTypes.get(n) === "number";
  // 저장
  for (const v of def.save?.vars ?? []) need(v in def.vars, `save.vars: vars 에 없는 변수 "${v}"`);
  const slots = def.save?.slots, saveVersion = def.save?.version;
  need(slots === undefined || (Number.isInteger(slots) && slots >= 1 && slots <= MAX_SAVE_SLOTS), `save.slots: 1~${MAX_SAVE_SLOTS} 정수 (${slots})`);
  need(saveVersion === undefined || (Number.isInteger(saveVersion) && saveVersion >= 1), `save.version: 1 이상 정수 (${saveVersion})`);
  for (const old of def.save?.from ?? []) need(old !== def.id && /^[a-z0-9-]+$/.test(old), `save.from: 옛 게임 id 는 이 게임 id 와 다른 소문자·숫자·- 이름 ("${old}")`);
  // 씬
  if (def.scenes) {
    need(def.startScene && scenes.has(def.startScene), `startScene: scenes 에 있는 이름 필요 ("${def.startScene ?? ""}")`);
    for (const [name, sc] of Object.entries(def.scenes)) {
      for (const k of ["onWin", "onLose"] as const) if (sc[k]) need(scenes.has(sc[k]!), `scenes.${name}.${k}: 없는 씬 "${sc[k]}"`);
      if (sc.bgm) need(music.has(sc.bgm), `scenes.${name}.bgm: 없는 음악 "${sc.bgm}"`);
      need(sc.readyTicks === undefined || (Number.isInteger(sc.readyTicks) && sc.readyTicks >= 0), `scenes.${name}.readyTicks: 0 이상 정수 (${sc.readyTicks})`);
    }
  } else need(!def.startScene, "startScene: scenes 가 없음");

  const badEvents = new Set<string>();
  const allEvents = new Set<string>(); // 어느 씬에서든 나는 이벤트
  for (const name of def.scenes ? Object.keys(def.scenes) : [""]) {
    const d = sceneDef(def, name);
    const at = name ? `scenes.${name}: ` : "";
    const nd = (cond: unknown, msg: string) => need(cond, at + msg);
    nd(d.world?.width > 0 && d.world?.height > 0, "world.width/height: 양수 필요");
    nd(Array.isArray(d.initial) && Array.isArray(d.systems), "initial/systems: 배열 필요");
    if (d.dark !== undefined) {
      nd(typeof d.dark === "string" && HEX_COLOR.test(d.dark), `dark: #rgb·#rrggbb 색 필요 ("${String(d.dark)}")`);
      nd(!d.camera?.orbit || WHITE.test(String(d.dark)), "dark: 2D 어둠은 3D 씬(camera.orbit)에 쓸 수 없다 (3D 는 light. 게임의 dark 를 3D 씬에서 끄려면 #fff)");
    }
    d.initial?.forEach((i, n) => nd(prefabs.has(i.prefab), `initial[${n}].prefab: 없는 프리팹 "${i.prefab}"`));
    const events = new Set<string>(FIXED_EVENTS);
    const listens: Ref[] = [];
    const scenePrefabs = new Set<string>([...(d.initial ?? []), ...tileSpawns(d)].map((i) => i.prefab).filter((n) => prefabs.has(n)));
    // 이 씬의 엔티티가 가진 프리팹 목록 필드(스포너가 만드는 것)도 이 씬에서 생길 수 있다
    for (const n of [...scenePrefabs]) for (const [, names] of prefabLists(n)) for (const m of names) if (prefabs.has(m)) scenePrefabs.add(m);
    // 위젯: 키트 프리팹으로 만들어진다. 꼴(타입·없는 키)은 스키마로 먼저 보고, 맞을 때만 내용을 본다
    const widgetButtons: WidgetButton[] = [];
    const widgetErrs = d.widgets === undefined ? [] : checkSchema(widgetsSchema, d.widgets, "widgets");
    for (const e of widgetErrs) nd(false, e);
    const widgets = widgetErrs.length ? [] : (d.widgets ?? []);
    widgets.forEach((w, n) => {
      const at2 = `widgets[${n}]`;
      nd([w.panel, w.button, w.menu, w.slider, w.list].filter((x) => x !== undefined).length === 1, `${at2}: panel·button·menu·slider·list 중 하나만`);
      if (w.slider) {
        sliderRefs(nd, `${at2}.slider`, w.slider);
        textRefs(nd, `${at2}.slider.text`, w.slider.text ?? "", d.vars);
        if (w.slider.tip !== undefined) textRefs(nd, `${at2}.slider.tip`, w.slider.tip, d.vars);
        nd(w.slider.w === undefined || w.slider.w > 0, `${at2}.slider.w: 양수 필요`);
        buttonRefs(nd, `${at2}.slider`, w.slider);
        if (w.slider.emit !== undefined) widgetButtons.push({ text: "", emit: w.slider.emit });
      }
      if (w.panel) nd(w.panel.w > 0 && w.panel.h > 0, `${at2}.panel: w·h 양수 필요`);
      if (w.list) nd(w.list.w > 0 && w.list.h > 0 && (w.list.cols ?? 1) >= 1 && Number.isInteger(w.list.cols ?? 1), `${at2}.list: w·h 양수, cols 1 이상 정수 필요`);
      if (w.menu) nd(w.menu.length > 0, `${at2}.menu: 버튼이 하나 이상 필요`);
      for (const [i, b] of [...(w.button ? [w.button] : []), ...(w.menu ?? [])].entries()) {
        const where = w.button ? `${at2}.button` : `${at2}.menu[${i}]`;
        widgetButtons.push(b);
        nd(b.text !== "", `${where}.text: 글이 필요`);
        textRefs(nd, `${where}.text`, b.text, d.vars);
        if (b.tip !== undefined) textRefs(nd, `${where}.tip`, b.tip, d.vars);
        nd(b.w === undefined || b.w > 0, `${where}.w: 양수 필요`);
        nd(b.goto !== undefined || b.push !== undefined || b.pop === true || b.emit !== undefined, `${where}: 고르면 할 일이 없다 (goto·push·pop·emit 중 하나)`);
        buttonRefs(nd, where, b);
      }
    });
    nd(widgets.filter((w) => w.menu || w.button?.focused || w.slider?.focused).length <= 1, "widgets: 처음 포커스는 하나만 (menu 의 첫 버튼 또는 focused: true 인 버튼·슬라이더 하나)");
    nd(!scenePrefabs.has("ui_slider"), "ui_slider 는 바꿀 변수가 필요하다: widgets 의 slider 로 놓거나 extends 한 프리팹에 slider.var 를 적는다");
    for (const w of widgets.length ? widgetSpawns(d) : []) scenePrefabs.add(w.prefab);
    if (widgets.some((w) => w.list)) nd(d.systems?.some((x) => x.use === "list"), "widgets: 목록 상자가 있으므로 systems 에 list 가 필요");
    // 버튼이 고르면 내는 이벤트 (위젯·이 씬에서 생길 수 있는 프리팹의 button.emit)
    for (const b of widgetButtons) if (typeof b.emit === "string" && b.emit !== "") nd(!SAVE_EVENTS.includes(b.emit), `widgets: 버튼의 emit "${b.emit}" 는 진행 저장이 쓰는 이벤트라 낼 수 없음`), events.add(b.emit);
    // vars 는 씬을 넘어 이어지므로 기본 vars + 모든 씬의 vars 를 받는다
    const allVars = new Set([...Object.keys(def.vars ?? {}), ...Object.values(def.scenes ?? {}).flatMap((sc) => Object.keys(sc.vars ?? {}))]);
    // 이름 참조 종류 → 있는지 확인. 시스템 파라미터 정의(params.ts 의 ref)가 무엇을 가리키는지 정한다.
    const known: Record<Exclude<RefKind, "event">, [(n: string) => boolean, string]> = {
      component: [hasComponent, "어떤 프리팹에도 없는 컴포넌트"],
      field: [(n) => fieldType(n) !== undefined, "없는 컴포넌트 필드 (\"컴포넌트.필드\" 형식)"],
      numberField: [(n) => fieldType(n) === "number", "숫자 컴포넌트 필드가 아님 (\"컴포넌트.필드\", 기본값이 number)"],
      prefab: [(n) => prefabs.has(n), "없는 프리팹"],
      scene: [(n) => scenes.has(n), "없는 씬"],
      action: [(n) => Object.hasOwn(def.actions, n), "없는 액션"],
      picture: [isPicture, "없는 스프라이트/애니메이션"],
      var: [(n) => allVars.has(n), "vars 에 없는 변수"],
      numberVar: [isNumberVar, "숫자 vars 가 아님 (없는 변수이거나 처음 값이 number 가 아님)"],
    };
    d.systems?.forEach((s, n) => {
      const sys = Object.hasOwn(systems, s.use) ? systems[s.use] : undefined;
      nd(sys, `systems[${n}].use: 없는 시스템 "${s.use}" (가능: ${Object.keys(systems).join(", ")})`);
      if (!sys) return;
      const r: Report = { errors: [], refs: [] };
      sys.params.check(s.with ?? {}, `systems[${n}].with`, r);
      for (const e of r.errors) nd(false, `${e} (${s.use})`);
      for (const ref of r.refs) {
        if ((ref.kind === "emits" || ref.kind === "event") && !NAME_RULES.word.re.test(ref.name) && !badEvents.has(ref.name)) {
          badEvents.add(ref.name); // 씬·사용처마다 반복하지 않고 이름당 한 번
          nd(false, `${ref.path}: 이벤트 이름 "${ref.name}" 은 ${NAME_RULES.word.doc}`);
        }
        if (ref.kind === "emits") nd(!SAVE_EVENTS.includes(ref.name), `${ref.path}: "${ref.name}" 는 진행 저장이 쓰는 이벤트라 낼 수 없음 (저장·불러오기는 ctx.save·ctx.load)`), events.add(ref.name);
        else if (ref.kind === "event") listens.push(ref);
        else if (ref.kind === "text") textRefs(nd, ref.path, ref.name, d.vars);
        else if (ref.kind === "entry" && ref.of !== undefined) nd(entryOk(ref.of, ref.name), `${ref.path}: ${ref.of} 에 없는 항목 "${ref.name}"`);
        else if (ref.kind === "entry") nd(false, `${ref.path}: entry 에 데이터 키가 없다`);
        else {
          if (ref.kind === "prefab") scenePrefabs.add(ref.name);
          const mine = !!sys.playerVars && (ref.kind === "var" || ref.kind === "numberVar") && Object.hasOwn(players?.vars ?? {}, ref.name) && (ref.kind === "var" || typeof players?.vars?.[ref.name] === "number");
          nd(mine || known[ref.kind][0](ref.name), `${ref.path}: ${known[ref.kind][1]} "${ref.name}"`);
        }
      }
      for (const [c, decl] of Object.entries(sys.components ?? {})) {
        const have = def.components && Object.hasOwn(def.components, c) ? def.components[c] : undefined;
        nd(have && JSON.stringify(have) === JSON.stringify(decl.fields), `systems[${n}]: ${s.use} 의 전용 컴포넌트 components.${c} 가 없거나 다르다 (빌트인·모듈 시스템의 전용 컴포넌트는 npm run assemble 이 넣는다. 손으로 만든 정의는 withSystemComponents)`);
      }
      if (sys.pointer) nd(d.pointer, `systems[${n}]: ${s.use} 는 game.json(또는 이 씬)에 "pointer": true 필요`);
      const problem = r.errors.length ? undefined : sys.check?.(s.with ?? {}, d);
      nd(!problem, `systems[${n}]: ${s.use} 의 ${problem}`);
    });
    // 이 씬에서 생길 수 있는 프리팹 중 자식이 있으면 이 씬의 systems 에 followParent 가 있어야 한다
    const withKids = [...scenePrefabs].filter((n) => childrenOf(n).length);
    if (withKids.length) nd(d.systems?.some((x) => x.use === "followParent"), `systems: 자식이 있는 프리팹(${withKids.join(", ")})이 생기므로 followParent 가 필요 (이동·충돌 뒤에)`);
    // move 와 moveAndCollide 가 같은 엔티티를 두 번 움직이지 않게 (tag 가 없는 move 는 모든 엔티티)
    const tagList = (v: unknown): string[] => (typeof v === "string" ? [v] : Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
    for (const mover of ["moveAndCollide", "move3d"]) {
      const solidTags = (d.systems ?? []).filter((x) => x.use === mover).flatMap((x) => tagList(x.with?.tag));
      if (solidTags.length)
        (d.systems ?? []).forEach((x, n) => {
          if (x.use !== "move" && !(mover === "move3d" && x.use === "moveAndCollide")) return;
          const moveTags = tagList(x.with?.tag);
          if (!moveTags.length) return void nd(false, `systems[${n}]: tag 없는 move 는 모든 엔티티를 움직이는데 ${mover}(${solidTags.join(", ")})도 있다. move 에 tag 를 준다`);
          for (const pf of scenePrefabs) {
            const comps = Object.keys(resolvePrefab(def, pf)?.components ?? {});
            if (comps.some((c) => moveTags.includes(c)) && comps.some((c) => solidTags.includes(c)))
              nd(false, `systems[${n}]: 프리팹 ${pf} 를 ${x.use} 와 ${mover} 가 둘 다 움직인다 (한 엔티티는 둘 중 하나로만)`);
          }
        });
    }
    // 실행 단계: 같은 엔티티(프리팹)를 다루는 시스템은 조종 → 이동 → 자리 잡기 → 감지 순서로 (params.ts STAGES)
    const order = Object.keys(STAGES) as Stage[];
    // 프리팹 children 으로 생기는 엔티티는 엔진이 parent 컴포넌트를 붙인다 (world.ts). 자식이 있는 프리팹은 CHILDREN_TAG 로 고른다
    const kids = new Set<string>();
    const addKids = (n: string) => childrenOf(n).forEach((k) => !kids.has(k) && (kids.add(k), addKids(k)));
    scenePrefabs.forEach(addKids);
    const staging = [...new Set([...scenePrefabs, ...kids])];
    const prefabComps = new Map(staging.map((pf) => [pf, [...Object.keys(resolvePrefab(def, pf)?.components ?? {}), ...(kids.has(pf) ? ["parent"] : []), ...(childrenOf(pf).length ? [CHILDREN_TAG] : [])]]));
    const touches = (tag: unknown) => (tag === undefined ? staging : staging.filter((pf) => prefabComps.get(pf)!.some((c) => tagList(tag).includes(c))));
    const staged = (d.systems ?? []).flatMap((x, n) => {
      const sys = Object.hasOwn(systems, x.use) ? systems[x.use] : undefined;
      return (sys?.stages?.(x.with ?? {}) ?? []).map((u) => ({ n, use: x.use, stage: u.stage, prefabs: touches(u.tag) }));
    });
    // 늦게 적힌 시스템마다 첫 어긋남 하나만 알린다
    const reported = new Set<number>();
    for (const late of staged)
      for (const early of staged) {
        if (early.n >= late.n || order.indexOf(early.stage) <= order.indexOf(late.stage) || reported.has(late.n)) continue;
        const both = late.prefabs.find((pf) => early.prefabs.includes(pf));
        if (both === undefined) continue;
        reported.add(late.n);
        nd(false, `systems[${late.n}]: ${late.use} 는 systems[${early.n}] ${early.use} 앞에 둔다. 프리팹 ${both} 를 ${late.use} 는 ${late.stage}(${STAGES[late.stage]}), ${early.use} 는 ${early.stage}(${STAGES[early.stage]}) 단계에서 다룬다 (순서 ${order.join(" → ")})`);
      }
    // overlap 은 event·enterEvent·exitEvent 중 하나 이상
    (d.systems ?? []).forEach((x, n) => {
      if (x.use === "overlap") nd(["event", "enterEvent", "exitEvent"].some((k) => x.with?.[k] !== undefined), `systems[${n}]: overlap 에는 event·enterEvent·exitEvent 중 하나 이상이 필요`);
    });
    // countdown 이 같은 필드를 두 번 줄이지 않게 (tag 로 나눈 것끼리만 같은 필드를 함께 쓸 수 있다)
    const counted = new Map<string, boolean>(); // 필드 → tag 없이 쓰였나
    (d.systems ?? []).forEach((x, n) => {
      if (x.use !== "countdown") return;
      const untagged = x.with?.tag === undefined;
      for (const f of tagList(x.with?.field)) {
        if (counted.has(f) && (untagged || counted.get(f))) nd(false, `systems[${n}]: countdown 이 ${f} 를 두 번 줄인다 (한 번만, 엔티티마다 다르게 끝내려면 둘 다 tag 로 나눈다)`);
        counted.set(f, untagged || (counted.get(f) ?? false));
      }
    });
    // 이 씬에 생길 수 있는 버튼들의 할 일 (위젯 + 프리팹의 button)
    const acts: { goto?: unknown; push?: unknown; pop?: unknown; emit?: unknown }[] = [...widgetButtons];
    for (const pf of scenePrefabs) {
      const button = extendsChain(def, pf).cycle ? undefined : resolvePrefab(def, pf)?.components?.button;
      if (button) acts.push(button);
      if (typeof button?.emit === "string" && button.emit !== "") nd(!SAVE_EVENTS.includes(button.emit), `button.emit "${button.emit}" 는 진행 저장이 쓰는 이벤트라 낼 수 없음`), events.add(button.emit);
    }
    const does = (v: unknown) => v !== undefined && v !== "" && v !== false;
    const sliders = widgets.some((w) => w.slider) || [...scenePrefabs].some((pf) => !extendsChain(def, pf).cycle && resolvePrefab(def, pf)?.components?.slider);
    if (sliders) nd(d.systems?.some((x) => x.use === "focus"), "systems: 슬라이더가 생기므로 focus 가 필요");
    if (acts.some((b) => does(b.goto) || does(b.push) || does(b.pop) || does(b.emit))) nd(d.systems?.some((x) => x.use === "focus"), "systems: 할 일(goto·push·pop·emit)이 있는 버튼이 생기므로 focus 가 필요");
    if (name) nd(!acts.some((b) => b.push === name), `버튼의 push: 지금 씬 "${name}" 을 다시 올릴 수 없다`);
    if (!def.scenes || name === def.startScene) nd(!acts.some((b) => b.pop === true), `버튼의 pop: 시작 씬 "${name}" 아래에는 깔린 씬이 없다 (pop 은 올린 씬에서만)`);
    for (const l of listens) nd(events.has(l.name), `${l.path}: "${l.name}" 를 발생시키는 시스템이 없음 (게임 전용 시스템이 emit 한다면 emits() 로 선언)`);
    for (const e of events) allEvents.add(e);
    const tm = d.tilemap;
    // 타일 그림: 스프라이트나 프레임 애니메이션 이름 (뼈대·입체 그림은 엔티티로만)
    const tilePicture = (n: string, where: string) =>
      nd((sprites.has(n) && !entityOnly(n)) || (anims.has(n) && "frames" in (def.animations ?? {})[n] && !isSolidPicture(def, n)), `${where}: 없는 스프라이트 "${n}" (${onlyEntity(n)} 그림은 엔티티 sprite 로만)`);
    if (tm) {
      nd(tm.tileSize > 0, "tilemap.tileSize: 양수 필요");
      const w = tm.rows[0]?.length ?? 0;
      tm.rows.forEach((row, y) => {
        nd(row.length === w, `tilemap.rows[${y}]: 너비 ${row.length} ≠ 첫 줄 ${w}`);
        for (const ch of row) if (ch !== " " && ch !== "." && !(ch in tm.legend)) nd(false, `tilemap.rows[${y}]: legend 에 없는 문자 "${ch}"`);
      });
      for (const [i, layer] of (tm.layers ?? []).entries()) {
        const at = `tilemap.layers[${i}]`;
        nd(Number.isFinite(layer.z), `${at}.z: 숫자 필요 (0 보다 작으면 본 층 뒤, 0 이상이면 앞)`);
        nd(layer.parallax === undefined || layer.parallax >= 0, `${at}.parallax: 0 이상 (0 고정 ~ 1 월드와 같이)`);
        const used = new Set<string>();
        layer.rows.forEach((row, y) => {
          nd(row.length === (layer.rows[0]?.length ?? 0), `${at}.rows[${y}]: 너비 ${row.length} ≠ 첫 줄 ${layer.rows[0]?.length ?? 0}`);
          for (const ch of row) if (ch !== " " && ch !== ".") used.add(ch);
        });
        for (const ch of used) {
          const t = tm.legend[ch];
          if (!t) nd(false, `${at}.rows: legend 에 없는 문자 "${ch}"`);
          else nd(!t.solid && !t.slope && !t.platform && !t.hazard && !t.prefab && !t.tags, `${at}.rows: "${ch}" 는 solid·slope·platform·hazard·prefab·tags 가 있는 타일 (그리기 전용 층에는 그림만, 그런 칸은 본 층 rows 에)`);
        }
      }
      nd(w * tm.tileSize === d.world.width && tm.rows.length * tm.tileSize === d.world.height,
        `tilemap: 크기 ${w * tm.tileSize}x${tm.rows.length * tm.tileSize} ≠ world ${d.world.width}x${d.world.height}`);
      for (const [ch, t] of Object.entries(tm.legend)) {
        if (t.prefab) nd(prefabs.has(t.prefab), `tilemap.legend["${ch}"].prefab: 없는 프리팹 "${t.prefab}"`);
        if (t.sprite) tilePicture(t.sprite, `tilemap.legend["${ch}"].sprite`);
        for (const [i, r] of (t.autotile?.rules ?? []).entries()) {
          nd(/^[01*]{4}$|^[01*]{8}$/.test(r.if), `tilemap.legend["${ch}"].autotile.rules[${i}].if: 1·0·* 로 이웃 4칸(위·오른쪽·아래·왼쪽) 또는 8칸(위부터 시계 방향) ("${r.if}")`);
          tilePicture(r.sprite, `tilemap.legend["${ch}"].autotile.rules[${i}].sprite`);
        }
        for (const c of t.autotile?.join ?? "") nd(c in tm.legend && c !== ch, `tilemap.legend["${ch}"].autotile.join: legend 에 없는 문자이거나 자기 자신 "${c}"`);
        if (t.prefab) nd(!t.solid && !t.hazard && !t.tags, `tilemap.legend["${ch}"]: 프리팹 마커 칸은 solid·hazard·tags 를 갖지 않는다 (sprite·color 로 바닥만 그린다)`);
        if (t.platform !== undefined) nd(!t.solid && !t.slope && !t.prefab, `tilemap.legend["${ch}"].platform: solid·slope·prefab 과 함께 쓰지 않는다`);
        if (t.slope !== undefined) nd((t.slope === "up" || t.slope === "down") && !t.solid && !t.prefab, `tilemap.legend["${ch}"].slope: "up" 또는 "down" 이고 solid·prefab 과 함께 쓰지 않는다`);
      }
    }
    // 마우스 커서: 그림은 2D 그림, 컴포넌트는 있는 것 (게임 것을 물려받은 씬도 이 씬의 컴포넌트로 본다)
    const cursorErrs = d.cursor === undefined ? [] : checkSchema(cursorSchema, d.cursor, "cursor");
    for (const e of cursorErrs) nd(false, e);
    if (d.cursor && !cursorErrs.length) {
      const cur = d.cursor;
      for (const [where, name] of [["cursor.sprite", cur.sprite], ...Object.entries(cur.over ?? {}).map(([c, n]) => [`cursor.over.${c}`, n])]) {
        const sp = Object.hasOwn(d.sprites ?? {}, name) ? d.sprites?.[name] : undefined;
        nd(!!sp && !("bones" in sp || "solids" in sp || "model" in sp), `${where}: 없는 2D 그림 "${name}"`);
      }
      for (const c of Object.keys(cur.over ?? {})) nd(hasComponent(c), `cursor.over: 어떤 프리팹에도 없는 컴포넌트 "${c}"`);
    }
    if (d.camera) nd(hasComponent(d.camera.follow), `camera.follow: 어떤 프리팹에도 없는 컴포넌트 "${d.camera.follow}"`);
    const avoid = d.camera?.orbit?.avoid;
    if (avoid !== undefined) nd(hasComponent(avoid), `camera.orbit.avoid: 어떤 프리팹에도 없는 컴포넌트 "${avoid}"`);
    for (const [where, t] of [["transition", d.transition], ...Object.entries(d.transitionOn ?? {}).map(([ev, t]) => [`transitionOn.${ev}`, t] as const)] as const) {
      if (!t) continue;
      nd(TRANSITION_KINDS.includes(t.kind), `${where}.kind: ${TRANSITION_KINDS.map((k) => `"${k}"`).join("·")} 중 하나 ("${t.kind}")`);
      nd(t.seconds === undefined || t.seconds > 0, `${where}.seconds: 0 보다 커야 한다 (${t.seconds})`);
    }
    if (d.post) {
      const p = d.post, unit = (n: number | undefined) => n === undefined || (n >= 0 && n <= 1);
      for (const k of ["vignette", "scanlines", "curve"] as const) nd(unit(p[k]), `post.${k}: 0..1 (${p[k]})`);
      nd(p.pixelate === undefined || p.pixelate >= 1, `post.pixelate: 1 이상 (게임 px, ${p.pixelate})`);
      for (const k of ["saturation", "contrast", "brightness"] as const) nd(p.grade?.[k] === undefined || p.grade[k] >= 0, `post.grade.${k}: 0 이상 (1 = 그대로, ${p.grade?.[k]})`);
      nd(p.grade?.tint === undefined || HEX_COLOR.test(p.grade.tint), `post.grade.tint: #rgb·#rrggbb ("${p.grade?.tint}")`);
      for (const [ev, f] of Object.entries(p.flash ?? {})) {
        nd(f.color === undefined || HEX_COLOR.test(f.color), `post.flash.${ev}.color: #rgb·#rrggbb ("${f.color}")`);
        nd(unit(f.strength) && unit(f.desaturate), `post.flash.${ev}: strength·desaturate 는 0..1`);
        nd(f.seconds === undefined || f.seconds > 0, `post.flash.${ev}.seconds: 0 보다 커야 한다 (${f.seconds})`);
      }
    }
    if (d.camera) {
      const c = d.camera, pos = (n: unknown) => typeof n === "number" && n > 0 && Number.isFinite(n);
      // perPlayer 카메라는 플레이어별 값(players.vars) 이름도 읽는다 (그 플레이어의 값)
      const own = (n: string, type: string) => !!c.perPlayer && Object.hasOwn(players?.vars ?? {}, n) && typeof players?.vars?.[n] === type;
      if (c.perPlayer) nd(playerCount >= 2, `camera.perPlayer: players.count 가 2 이상인 게임만 (${playerCount})`);
      if (c.perPlayer) nd(!d.pointer, "camera.perPlayer: 아직 pointer 와 함께 못 쓴다 (포인터는 1번 카메라로 월드 좌표를 만든다)");
      if (c.focus !== undefined) nd((c.focus in d.vars && typeof d.vars[c.focus] === "string") || own(c.focus, "string"), `camera.focus: 문자열 vars 가 아닌 "${c.focus}" (값으로 컴포넌트 이름을 담는 문자열 변수 이름을 적는다)`);
      if (typeof c.speed === "string") nd((c.speed in d.vars && isNumberVar(c.speed)) || own(c.speed, "number"), `camera.speed: 숫자나 숫자 vars 이름 ("${c.speed}")`);
      else if (c.speed !== undefined) nd(pos(c.speed), `camera.speed: 양수 (${c.speed})`);
      if (c.zoom !== undefined) nd((typeof c.zoom === "string" && c.zoom in d.vars && isNumberVar(c.zoom)) || own(c.zoom, "number"), `camera.zoom: 숫자 vars 가 아닌 "${c.zoom}" (배율 숫자가 아니라 배율을 담은 숫자 변수 이름을 적는다)`);
      for (const k of ["lookahead", "lookdown"] as const) if (c[k] !== undefined) nd(Number.isFinite(c[k]), `camera.${k}: 수 (${c[k]})`);
      if (c.deadzone) nd(c.deadzone.width >= 0 && c.deadzone.height >= 0, `camera.deadzone: width·height 는 0 이상 (화면 px)`);
      if (c.fit) {
        const v = d.view ?? d.world;
        nd(c.fit.margin >= 0 && 2 * c.fit.margin < Math.min(v.width, v.height), `camera.fit.margin: 0 이상이고 화면 짧은 변의 절반보다 작게 (${c.fit.margin})`);
        nd(pos(c.fit.minZoom), `camera.fit.minZoom: 양수 (${c.fit.minZoom})`);
      }
      (c.rooms ?? []).forEach((r, i) => nd(pos(r.width) && pos(r.height), `camera.rooms[${i}]: width·height 는 양수`));
      if (c.orbit) nd(!def.view?.expand, "view.expand: 3D 씬(camera.orbit)에는 아직 못 쓴다 (2D 만 둘레를 더 그린다)");
      if (c.iso) {
        const iso = c.iso;
        nd([iso.cell, iso.tileW, iso.tileH].every(pos), "camera.iso: cell·tileW·tileH 는 양수");
        nd(!c.orbit, "camera.iso: orbit 과 함께 못 씀");
        nd(!c.rooms, "camera.iso: 아직 rooms 를 아이소 평면으로 쓰지 않는다");
        nd(!d.tilemap, "camera.iso: 아직 tilemap 을 아이소로 그리지 않는다 (바닥 칸은 엔티티로 놓는다)");
        nd(def.drawOrder === "y", "camera.iso: drawOrder \"y\" 가 필요하다 (앞 칸이 뒤 칸을 가리게)");
        nd(!d.dark, "camera.iso: 아직 dark(어둠·빛)를 아이소로 그리지 않는다");
      }
    }
    for (const h of d.hud ?? []) {
      nd([h.text, h.repeat, h.bar].filter((x) => x !== undefined).length === 1, "hud: text·repeat·bar 중 하나만");
      textRefs(nd, "hud", h.text ?? "", d.vars);
      if (h.bar) {
        for (const k of [h.bar.value, h.bar.max]) nd(shown(k, d.vars, true), `hud: bar 에 숫자 vars 가 아닌 "${k}"`);
        nd(h.bar.w > 0 && h.bar.h > 0 && !h.icon, "hud: bar 는 w·h 가 양수이고 icon 을 쓰지 않는다");
      }
      if (h.icon) nd(sprites.has(h.icon) && !entityOnly(h.icon), `hud: 없는 스프라이트 icon "${h.icon}" (${onlyEntity(h.icon)} 그림은 엔티티 sprite 로만)`);
      if (h.repeat) nd(shown(h.repeat, d.vars, true) && h.icon, `hud: repeat 는 숫자 vars 변수와 icon 필요 ("${h.repeat}")`);
    }
    for (const l of d.backdrop?.layers ?? []) nd(sprites.has(l.sprite) && !entityOnly(l.sprite), `backdrop.layers: 없는 스프라이트 "${l.sprite}" (${onlyEntity(l.sprite)} 그림은 엔티티 sprite 로만)`);
  }
  // 브라우저 화면을 여는 이벤트 (키 설정·온라인 방): 어디선가 나는 게임 이벤트여야 한다
  for (const key of ["keySettings", "online"] as const) {
    const event = def[key];
    if (event === undefined) continue;
    if ((FIXED_EVENTS as readonly string[]).includes(String(event))) need(false, `${key}: "${event}" 는 엔진이 내는 고정 이벤트라 쓸 수 없음 (메뉴 버튼의 emit 에 적은 이벤트 이름을 적는다)`);
    else need(typeof event === "string" && allEvents.has(event), `${key}: "${event}" 를 발생시키는 버튼·시스템이 없음 (메뉴 버튼의 emit 에 적은 이벤트 이름을 적는다)`);
  }
  if (def.share?.text !== undefined) textRefs(need, "share.text", def.share.text, def.vars);
  if (def.ghost) {
    need(componentNames.has(def.ghost.tag), `ghost.tag: 선언되지 않은 컴포넌트 "${def.ghost.tag}"`);
    need(allEvents.has(def.ghost.finish), `ghost.finish: "${def.ghost.finish}" 를 발생시키는 버튼·시스템이 없음`);
  }
  for (const [e, ms] of Object.entries(def.hitStop ?? {})) need(ms > 0 && ms <= 250, `hitStop.${e}: ${ms}ms 는 1~250 사이여야 한다 (더 길면 멈춘 것처럼 보인다)`);
  for (const [e, ms] of Object.entries(def.vibrate ?? {})) need(ms > 0 && ms <= 1000, `vibrate.${e}: ${ms}ms 는 1~1000 사이여야 한다`);
  need(def.online === undefined || def.save?.slots === undefined, "online: 온라인 판은 진행 저장을 하지 않으므로 save.slots 와 함께 쓸 수 없다");
  if (def.online !== undefined) need((def.players?.count ?? 1) >= 2, `online: 온라인은 기기마다 한 플레이어라 players.count 가 2 이상이어야 한다`);
  return { errors: errs, warnings: warns };
}

/** 이름 규칙 (docs/rules/engine.md "이름"). 코드 이름 검사(tools/naming.ts)도 같은 표를 쓴다 */
export const NAME_RULES = {
  snake: { re: /^[a-z][a-z0-9]*(_[a-z0-9]+)*$/, doc: "소문자 snake_case (예: rock_big)" },
  camel: { re: /^[a-z][a-zA-Z0-9]*$/, doc: "camelCase (예: jumpBuf)" },
  word: { re: /^[a-z]+$/, doc: "소문자 한 단어 (예: pickup)" },
};

/** 데이터 이름: 정의 항목은 snake_case, 필드·vars·시스템은 camelCase, 액션·이벤트는 소문자 한 단어 */
function nameErrors(def: GameDef, systems: SystemRegistry): string[] {
  const errs: string[] = [];
  const check = (path: string, names: string[], rule: keyof typeof NAME_RULES) => {
    for (const n of names) if (!NAME_RULES[rule].re.test(n)) errs.push(`${path}.${n}: 이름은 ${NAME_RULES[rule].doc}`);
  };
  const keys = (o: object | undefined) => (o && typeof o === "object" ? Object.keys(o) : []);
  for (const k of ["components", "prefabs", "sprites", "animations", "scenes", "sounds", "music", "particles"] as const) check(k, keys(def[k]), "snake");
  for (const { key } of dataDecls(systems)) check(key, keys((def as unknown as Record<string, object | undefined>)[key]), "snake"); // 시스템 데이터 (dataMap)
  check("components", keys(BUILTIN_COMPONENTS), "snake");
  for (const [c, b] of Object.entries(BUILTIN_COMPONENTS)) check(`components.${c}`, keys(b.fields), "camel");
  for (const [c, fields] of Object.entries(def.components ?? {})) check(`components.${c}`, keys(fields), "camel");
  check("vars", keys(def.vars), "camel");
  check("players.vars", keys(def.players?.vars), "camel");
  check("locale.strings", keys(def.locale?.strings), "camel");
  for (const [s, sc] of Object.entries(def.scenes ?? {})) check(`scenes.${s}.vars`, keys(sc?.vars), "camel");
  check("systems", keys(systems), "camel");
  check("actions", keys(def.actions), "word");
  for (const k of ["sfx", "fx", "shake", "hitStop", "vibrate"] as const) check(k, keys(def[k]), "word");
  for (const d of [def, ...Object.values(def.scenes ?? {})]) {
    check("post.ripple", keys(d.post?.ripple), "word");
    check("post.flash", keys(d.post?.flash), "word");
    check("transitionOn", keys(d.transitionOn), "word");
  }
  return errs;
}

/** 시스템이 내는 이벤트 파라미터(emits())의 이름은 `event` 하나거나 `xxxEvent` (듣는 쪽 이름과 눈으로 구분되게) */
export const EMITS_PARAM = /^(event|[a-z][a-zA-Z0-9]*Event)$/;

/** 화면 글에 박아 넣은 키 이름 (터치·패드에서 틀린 안내가 된다) */
export const KEY_NAME = /(?<![A-Za-z])(Space|Spacebar|Shift|Ctrl|Esc|WASD|[A-Z] ?키(?:[로를]|(?![가-힣])))(?![a-z])|스페이스|방향키|화살표 ?키|시프트|엔터 ?키/;
/** 조작 안내는 장치별 글(locale.strings 의 keys·touch·pad, 화면에는 {@키})로 쓴다 */
function keyNameCheck(ok: (cond: unknown, msg: string) => void, where: string, text: string): void {
  const m = KEY_NAME.exec(text);
  ok(!m, `${where}: 화면 글에 키 이름 "${m?.[0]}" 이 박혀 있다. 조작 안내는 장치별 글로 쓴다 (locale.strings.<키> = { keys, touch, pad }, 글에는 {@키}, docs/reference/game-flow.md)`);
}

/** 시간·각도·비율 파라미터의 단위는 이름 하나로: 틱 길이·주기는 xxxTicks (초·밀리초·프레임이 아니다), 각도는 도라 접미사 없이, 비율은 xxxRatio */
export const PARAM_UNIT_SUFFIX: [RegExp, string][] = [
  [/(Seconds|Secs|Sec|Ms|Millis|Frames|Time)$/, "시간은 틱: xxxTicks (예: cooldownTicks)"],
  [/(Deg|Degrees|Rad|Radians|Angle)$/, "각도는 도, 접미사 없이 (예: turn·spread)"],
  [/(Percent|Pct|Fraction|Frac|Factor)$/, "비율은 xxxRatio"],
];

/** 시스템 파라미터 이름 규칙: 내는 이벤트 파라미터 이름, 단위 접미사 (tools/naming.ts 가 부른다) */
export function paramNameErrors(systems: SystemRegistry): string[] {
  const errs: string[] = [];
  for (const [name, sys] of Object.entries(systems)) {
    for (const [k, p] of Object.entries(sys.shape)) {
      const emits = [ "x", ["x"] ].some((v) => {
        const r: Report = { errors: [], refs: [] };
        p.check(v, k, r);
        return r.refs.some((ref) => ref.kind === "emits");
      });
      if (emits && !EMITS_PARAM.test(k)) errs.push(`systems.${name}.${k}: 내는 이벤트(emits) 파라미터 이름은 event 나 xxxEvent (예: hitEvent)`);
      for (const [re, rule] of PARAM_UNIT_SUFFIX) if (re.test(k)) errs.push(`systems.${name}.${k}: ${rule}`);
    }
  }
  return errs;
}

/** 다각형에서 이어지지 않은 두 점이 같은 자리인가 */
function touches(p: number[]): boolean {
  const ring = polyRing(p), key = ring.map((i) => `${p[i * 2]},${p[i * 2 + 1]}`);
  return new Set(key).size !== key.length;
}
