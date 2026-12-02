// 게임 정의 조립 (`npm run assemble`, install·test·sim·build·check 앞에서 자동으로 돈다).
// 게임 폴더(games/<분류>/<id>)의 game.json + 항목 폴더(prefabs/·scenes/·sprites/ … 의 <이름>.json 하나씩)를 합쳐 그 폴더의 game.gen.json 을 만든다.
// 함께 components.gen.ts (컴포넌트 이름·필드 경로·변수·이벤트 이름 상수)도 만든다.
// 항목을 파일 하나씩으로 나누면 여러 작업이 다른 프리팹·씬을 고쳐도 충돌하지 않는다. game.gen.json 은 생성물이라 커밋하지 않는다.
//   npm run assemble            모든 게임 조립
//   npm run assemble -- --check 조립 결과가 game.gen.json 과 같은지만 검사 (다르면 실패)
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { BUILTIN_COMPONENTS, withSystemComponents } from "../engine/sim/components.ts";
import type { GameDef, SystemRegistry } from "../engine/sim/types.ts";
import { gameFolders } from "../engine/test/game-dirs.ts";
import { dataDecls, type Report } from "../engine/sim/params.ts";
import { allSystems, modules } from "./modules.ts";
import { FIXED_EVENTS } from "../engine/sim/validate.ts";
import { MIGRATIONS, migrateDef, SCHEMA_VERSION, type Migration } from "../engine/sim/migrate.ts";
import { formatJson } from "./format.ts";
import { asepriteToParts } from "./aseprite.ts";
import { cityToTilemap } from "./city.ts";
import { tiledToTilemap } from "./tiled.ts";
import { parseGlb } from "../engine/browser/gltf.ts";
import { modelBounds } from "../engine/browser/gltf-pose.ts";
import { gltfToGlb } from "./gltf-pack.ts";
import { modelErrors, pictureErrors } from "./import-check.ts";

/** 파일 하나씩으로 나눌 수 있는 game.json 의 맵 항목 (폴더 이름 = 항목 이름): 엔진 항목 + 기능 모듈 데이터(dataMap, 예: dialogue 의 dialogues) */
export const PART_DIRS: readonly string[] = ["components", "prefabs", "scenes", "sprites", "animations", "sounds", "music", "particles", ...dataDecls(allSystems).map((d) => d.key)];
export const GEN_FILE = "game.gen.json";
/** Tiled 맵 폴더: "tilemap": { "tiled": "<이름>" } 이 maps/<이름>.json (Tiled JSON) 을 가리킨다 (tools/tiled.ts 가 타일맵으로 바꾼다) */
export const MAPS_DIR = "maps";
/** 가져온 PNG 폴더: images/<이름>.png 를 sprites 의 { "image": "<이름>", "frame": [x,y,w,h] } 가 가리킨다. 조립이 data URI 와 크기를 정의의 images 에 넣는다.
 * 옆에 Aseprite 가 내보낸 <이름>.json 이 있으면 그 프레임·태그로 스프라이트·애니메이션을 만든다 (tools/aseprite.ts) */
export const IMAGES_DIR = "images";
/** 가져온 오디오 폴더: audio/<이름>.ogg·mp3·wav 를 sounds·music 의 { "file": "<이름>" } 이 가리킨다. 조립이 data URI 를 정의의 audio 에 넣는다 (단일 HTML 에 들어간다) */
export const AUDIO_DIR = "audio";
export const AUDIO_EXTS = [".ogg", ".mp3", ".wav"] as const;
/** 가져온 3D 모델 폴더: models/<이름>.glb (또는 <이름>.gltf 와 그것이 가리키는 .bin·그림 파일) 를 sprites 의 { "model": "<이름>" } 이 가리킨다.
 * 조립이 .glb 하나로 묶어 data URI·클립 길이·크기를 정의의 models 에 넣는다 (읽기는 engine/browser/gltf.ts) */
export const MODELS_DIR = "models";
/** models/ 에 둘 수 있는 파일 확장자 (.glb·.gltf 가 모델, 나머지는 .gltf 가 가리키는 파일) */
export const MODEL_EXTS = [".glb", ".gltf", ".bin", ".png", ".jpg", ".jpeg"];
/** 이름 상수 (생성물). 게임 코드가 문자열 대신 C.player·F.health.hp·V.lives·E.hit 로 써서 오타·이름 바꾸기를 타입 오류로 잡는다 */
export const COMPONENTS_FILE = "components.gen.ts";
/** 시스템 목록 (생성물): 빌트인 + game.json 이 use 로 켠 기능 모듈만 + 게임 전용 시스템(systems.ts 의 systems). index.ts·main.ts 가 이것을 쓴다 */
export const SYSTEMS_FILE = "systems.gen.ts";
export const PART_NAME = /^[a-z0-9_]+$/; // 소문자 snake_case (docs/rules/engine.md "이름", 대소문자만 다른 파일이 OS 마다 다르게 동작하지 않게)
const BOM = /^﻿/;

const readJson = (p: string): unknown => JSON.parse(readFileSync(p, "utf8").replace(BOM, ""));

/** 항목 파일 하나: 어느 항목 폴더의 어떤 이름인지, 첫 줄 "$schema" 값 (없었으면 undefined. `npm run migrate` 가 같은 자리에 그대로 다시 쓴다) */
export interface PartFile {
  part: string;
  name: string;
  schemaLine: unknown;
}

/** 게임 폴더의 원본을 읽어 합친다: game.json + 항목 폴더의 <이름>.json (마이그레이션·가져온 그림·Tiled 맵 풀기 전). files = 항목 파일에서 온 것, inline = game.json 에 직접 적힌 항목 맵 */
export function readSources(dir: string): { def: Record<string, unknown>; errors: string[]; files: PartFile[]; inline: Record<string, unknown> } {
  dir = dir.replaceAll("\\", "/");
  const errors: string[] = [];
  const files: PartFile[] = [];
  let def: Record<string, unknown> = {};
  try {
    const raw = readJson(join(dir, "game.json"));
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) errors.push(`${dir}/game.json: 객체여야 함`);
    else def = raw as Record<string, unknown>;
  } catch (e) {
    errors.push(`${dir}/game.json: JSON 파싱 실패 (${(e as Error).message})`);
  }
  const inline: Record<string, unknown> = {}; // game.json 에 직접 적힌 항목 맵 (항목 파일과 합치기 전)
  for (const part of PART_DIRS) if (def[part] !== undefined) inline[part] = def[part];
  for (const part of PART_DIRS) {
    const sub = join(dir, part);
    if (!existsSync(sub) || !statSync(sub).isDirectory()) continue;
    const own = def[part];
    if (own !== undefined && (typeof own !== "object" || own === null || Array.isArray(own))) {
      errors.push(`${dir}/game.json: ${part} 는 { 이름: 값 } 객체여야 함`);
      continue;
    }
    const merged: Record<string, unknown> = typeof own === "object" && own !== null && !Array.isArray(own) ? { ...(own as Record<string, unknown>) } : {};
    for (const file of readdirSync(sub).sort()) {
      const path = `${dir}/${part}/${file}`.replaceAll("\\", "/");
      const name = file.replace(/\.json$/, "");
      if (!file.endsWith(".json") || !PART_NAME.test(name) || !statSync(join(sub, file)).isFile()) {
        errors.push(`${path}: ${part}/ 에는 <이름>.json 파일만 둔다 (이름은 소문자·숫자·_)`);
        continue;
      }
      if (Object.hasOwn(merged, name)) {
        errors.push(`${path}: "${name}" 이 game.json 의 ${part} 에도 있다 (한 곳에만)`);
        continue;
      }
      try {
        const v = readJson(join(sub, file));
        const schemaLine = typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>).$schema : undefined;
        if (schemaLine !== undefined) delete (v as Record<string, unknown>).$schema; // 에디터 자동완성용
        merged[name] = v;
        files.push({ part, name, schemaLine });
      } catch (e) {
        errors.push(`${path}: JSON 파싱 실패 (${(e as Error).message})`);
      }
    }
    if (own !== undefined || Object.keys(merged).length) def[part] = merged; // 빈 폴더는 항목을 만들지 않는다
  }
  return { def, errors, files, inline };
}

/** 한 게임 폴더를 조립한다. 오류가 있으면 errors 에 (파일 경로와 함께). 옛 schemaVersion 은 메모리에서 지금 버전으로 올린다 (migrations: 시험용으로 바꿔 넣는다) */
export function assembleGame(dir: string, migrations: Readonly<Record<number, Migration>> = MIGRATIONS, target = SCHEMA_VERSION): { def: Record<string, unknown>; errors: string[] } {
  dir = dir.replaceAll("\\", "/");
  const src = readSources(dir);
  const errors = src.errors;
  // 원본(game.json·항목 파일)을 읽지 못했으면 올리지 않는다 (읽기 오류만 알린다)
  const migrated = errors.length ? { def: src.def, errors: [] } : migrateDef(src.def, migrations, target);
  for (const e of migrated.errors) errors.push(`${dir}/game.json: ${e}`);
  const def = migrated.def;
  resolveMaps(dir, def, errors);
  resolveImages(dir, def, errors);
  resolveAudio(dir, def, errors);
  resolveModels(dir, def, errors);
  def.prefabs ??= {};
  // 쓰는 시스템(모듈 포함)의 전용 컴포넌트를 넣는다 (예: jump 의 jumper)
  const sc = withSystemComponents(def as unknown as GameDef, allSystems);
  for (const e of sc.errors) errors.push(`${dir}/game.json: ${e}`);
  return { def: sc.def as unknown as Record<string, unknown>, errors };
}

/** game.json·씬의 "tilemap": { "tiled": "<이름>" } (Tiled 맵) · { "city": "<이름>" } (도시 레시피) 를 maps/<이름>.json 을 바꾼 타일맵으로 바꿔 넣는다. 도시 레시피의 배치(scatter)는 그 정의·씬의 initial 뒤에 붙인다 */
function resolveMaps(dir: string, def: Record<string, unknown>, errors: string[]) {
  const holders: [string, Record<string, unknown>][] = [["game.json", def]];
  for (const [name, sc] of Object.entries(record(def.scenes))) holders.push([existsSync(join(dir, "scenes", `${name}.json`)) ? `scenes/${name}.json` : `game.json scenes.${name}`, record(sc)]);
  const used = new Set<string>();
  for (const [where, holder] of holders) {
    const tm = record(holder.tilemap);
    const kind = Object.hasOwn(tm, "tiled") ? "tiled" : Object.hasOwn(tm, "city") ? "city" : undefined;
    if (!kind) continue;
    const name = tm[kind];
    if (typeof name !== "string" || !PART_NAME.test(name) || Object.keys(tm).length !== 1) {
      errors.push(`${dir}/${where}: tilemap.${kind} 는 ${MAPS_DIR}/<이름>.json 의 이름 하나만 쓴다 (예: "tilemap": {"${kind}": "stage3"})`);
      continue;
    }
    const path = `${dir}/${MAPS_DIR}/${name}.json`;
    used.add(`${name}.json`);
    if (!existsSync(path)) {
      errors.push(`${dir}/${where}: tilemap.${kind} "${name}": ${path} 가 없다`);
      continue;
    }
    let raw: unknown;
    try {
      raw = readJson(path);
    } catch (e) {
      errors.push(`${path}: JSON 파싱 실패 (${(e as Error).message})`);
      continue;
    }
    const r = kind === "city" ? cityToTilemap(raw) : { ...tiledToTilemap(raw), initial: [] };
    for (const e of r.errors) errors.push(`${path}: ${e}`);
    if (r.tilemap) holder.tilemap = r.tilemap;
    // 흩뿌린 프리팹은 그 정의·씬의 initial 에 붙는다. 씬이 있는 게임의 game.json 에 두면 initial 을 따로 적은 씬에서 조용히 사라지므로 씬에 둔다
    if (r.initial.length && where === "game.json" && Object.keys(record(def.scenes)).length) errors.push(`${dir}/game.json: tilemap.city "${name}" 의 scatter 는 씬이 있는 게임에서는 씬의 tilemap 에 둔다 (씬의 initial 이 game.json 의 것을 덮는다)`);
    else if (r.initial.length) holder.initial = [...(Array.isArray(holder.initial) ? holder.initial : []), ...r.initial];
  }
  const maps = join(dir, MAPS_DIR);
  if (existsSync(maps)) for (const f of readdirSync(maps).sort()) if (!used.has(f)) errors.push(`${dir}/${MAPS_DIR}/${f}: 어느 tilemap 도 쓰지 않는 맵 (쓰지 않으면 지운다)`);
}

/** models/<이름>.glb·.gltf 를 정의의 models 에 넣는다 (.glb data URI + 클립 이름과 길이 + 쉬는 자세의 크기 + 뼈 이름). 읽지 못하는 모델·쓰지 않는 모델은 오류 */
function resolveModels(dir: string, def: Record<string, unknown>, errors: string[]) {
  if (def.models !== undefined) errors.push(`${dir}/game.json: models 는 직접 쓰지 않는다 (${MODELS_DIR}/<이름>.glb 를 두면 조립이 채운다)`);
  const models: Record<string, { src: string; clips: Record<string, number>; size: number[]; bones: string[] }> = {};
  const sub = join(dir, MODELS_DIR);
  const sides = new Set<string>(), read = new Set<string>(); // .gltf 옆 파일(.bin·그림)과 그 가운데 .gltf 가 읽은 것
  if (existsSync(sub))
    for (const file of readdirSync(sub).sort()) {
      const path = `${dir}/${MODELS_DIR}/${file}`;
      const ext = MODEL_EXTS.find((e) => file.endsWith(e));
      const name = ext ? file.slice(0, -ext.length) : file;
      if (!ext || !PART_NAME.test(name) || !statSync(join(sub, file)).isFile()) {
        errors.push(`${path}: ${MODELS_DIR}/ 에는 <이름>.glb, 또는 <이름>.gltf 와 그것이 가리키는 .bin·.png·.jpg 만 둔다 (이름은 소문자·숫자·_)`);
        continue;
      }
      if (ext !== ".glb" && ext !== ".gltf") {
        sides.add(file);
        continue;
      }
      if (Object.hasOwn(models, name)) {
        errors.push(`${path}: 같은 이름의 모델이 .glb 와 .gltf 둘 다 있다`);
        continue;
      }
      try {
        const bytes = ext === ".glb" ? new Uint8Array(readFileSync(join(sub, file))) : gltfToGlb(record(readJson(join(sub, file))), (uri) => {
          if (uri.includes("/") || uri.includes("\\") || !existsSync(join(sub, uri))) throw new Error(`"${uri}" 가 ${MODELS_DIR}/ 에 없다 (.gltf 가 가리키는 파일은 같은 폴더에 둔다)`);
          read.add(uri);
          return new Uint8Array(readFileSync(join(sub, uri)));
        });
        const model = parseGlb(bytes);
        errors.push(...modelErrors(model, bytes.length).map((e) => `${path}: ${e}`));
        const b = modelBounds(model);
        models[name] = {
          src: `data:model/gltf-binary;base64,${Buffer.from(bytes).toString("base64")}`,
          clips: Object.fromEntries(Object.entries(model.clips).map(([k, c]) => [k, c.seconds])),
          size: [b[3] - b[0], b[4] - b[1], b[5] - b[2]],
          bones: model.nodes.map((n) => n.name),
        };
      } catch (e) {
        errors.push(`${path}: 모델을 읽지 못했다 (${(e as Error).message})`);
        models[name] = { src: "", clips: {}, size: [0, 0, 0], bones: [] }; // 아래에서 "없는 모델" 로 한 번 더 알리지 않게 자리만 둔다
      }
    }
  for (const file of sides) if (!read.has(file)) errors.push(`${dir}/${MODELS_DIR}/${file}: 어느 .gltf 도 가리키지 않는 파일 (쓰지 않으면 지운다)`);
  const used = new Set<string>();
  for (const [name, raw] of Object.entries(record(def.sprites))) {
    const sp = record(raw);
    if (typeof sp.model !== "string") continue;
    used.add(sp.model);
    if (!Object.hasOwn(models, sp.model)) errors.push(`${dir}: sprites.${name}.model "${sp.model}": ${dir}/${MODELS_DIR}/${sp.model}.glb 가 없다`);
  }
  for (const name of Object.keys(models)) if (!used.has(name)) errors.push(`${dir}/${MODELS_DIR}/${name}: 어느 스프라이트도 쓰지 않는 모델 (쓰지 않으면 지운다)`);
  if (Object.keys(models).length) def.models = models;
}

const PNG_SIGNATURE = "89504e470d0a1a0a";

/** images/<이름>.png 를 정의의 images 에 넣고 (data URI + 크기), frame 이 없는 image 스프라이트는 그림 전체로 채운다. <이름>.json (Aseprite) 은 스프라이트·애니메이션으로 바꿔 넣는다 */
function resolveImages(dir: string, def: Record<string, unknown>, errors: string[]) {
  if (def.images !== undefined) errors.push(`${dir}/game.json: images 는 직접 쓰지 않는다 (${IMAGES_DIR}/<이름>.png 를 두면 조립이 채운다)`);
  const images: Record<string, { src: string; width: number; height: number }> = {};
  const sub = join(dir, IMAGES_DIR);
  const sheets: string[] = []; // Aseprite JSON 이 있는 이미지 이름
  const pngs = new Set<string>(); // <이름>.png 파일이 있는 이름 (PNG 가 아니라고 이미 알린 것 포함)
  if (existsSync(sub))
    for (const file of readdirSync(sub).sort()) {
      const path = `${dir}/${IMAGES_DIR}/${file}`;
      const name = file.replace(/\.(png|json)$/, "");
      if (!/\.(png|json)$/.test(file) || !PART_NAME.test(name) || !statSync(join(sub, file)).isFile()) {
        errors.push(`${path}: ${IMAGES_DIR}/ 에는 <이름>.png 와 Aseprite 가 내보낸 <이름>.json 만 둔다 (이름은 소문자·숫자·_)`);
        continue;
      }
      if (file.endsWith(".json")) {
        sheets.push(name);
        continue;
      }
      pngs.add(name);
      const bytes = readFileSync(join(sub, file));
      // PNG: 서명 8바이트 뒤 첫 청크가 IHDR (너비·높이는 16·20번째 바이트부터 4바이트씩)
      if (bytes.length < 24 || bytes.subarray(0, 8).toString("hex") !== PNG_SIGNATURE || bytes.subarray(12, 16).toString("latin1") !== "IHDR") {
        errors.push(`${path}: PNG 파일이 아니다`);
        continue;
      }
      errors.push(...pictureErrors(new Uint8Array(bytes)).map((e) => `${path}: ${e}`));
      images[name] = { src: `data:image/png;base64,${bytes.toString("base64")}`, width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
    }
  for (const name of sheets) {
    const path = `${dir}/${IMAGES_DIR}/${name}.json`;
    if (!Object.hasOwn(images, name)) {
      if (!pngs.has(name)) errors.push(`${path}: 짝이 되는 ${name}.png 가 없다`);
      continue;
    }
    let raw: unknown;
    try {
      raw = readJson(path);
    } catch (e) {
      errors.push(`${path}: JSON 파싱 실패 (${(e as Error).message})`);
      continue;
    }
    const r = asepriteToParts(name, raw);
    for (const e of r.errors) errors.push(`${path}: ${e}`);
    // 만든 항목을 정의에 넣는다. 같은 이름을 game.json·항목 파일이 이미 쓰면 오류 (한 곳에만)
    for (const [part, made] of [["sprites", r.sprites], ["animations", r.animations]] as const) {
      const own = record(def[part]);
      const other = record(def[part === "sprites" ? "animations" : "sprites"]);
      for (const [k, v] of Object.entries(made)) {
        if (Object.hasOwn(own, k)) errors.push(`${path}: ${part} "${k}" 이 game.json 이나 ${part}/ 에도 있다 (한 곳에만)`);
        else if (Object.hasOwn(other, k)) errors.push(`${path}: "${k}" 이 스프라이트와 애니메이션 양쪽 이름이 된다 (태그 이름을 바꾼다)`);
        else own[k] = v;
      }
      if (Object.keys(own).length) def[part] = own;
    }
  }
  const used = new Set<string>(sheets);
  for (const [name, raw] of Object.entries(record(def.sprites))) {
    const sp = record(raw);
    if (typeof sp.image !== "string") continue;
    used.add(sp.image);
    const im = Object.hasOwn(images, sp.image) ? images[sp.image] : undefined;
    if (!im) errors.push(`${dir}: sprites.${name}.image "${sp.image}": ${dir}/${IMAGES_DIR}/${sp.image}.png 가 없다`);
    else if (sp.frame === undefined) sp.frame = [0, 0, im.width, im.height];
  }
  for (const name of Object.keys(images)) if (!used.has(name)) errors.push(`${dir}/${IMAGES_DIR}/${name}.png: 어느 스프라이트도 쓰지 않는 이미지 (쓰지 않으면 지운다)`);
  if (Object.keys(images).length) def.images = images;
}

const AUDIO_MIME = { ".ogg": "audio/ogg", ".mp3": "audio/mpeg", ".wav": "audio/wav" } as const;
/** 파일 앞머리가 그 형식인가: Ogg 페이지, RIFF…WAVE, MP3 (ID3 태그 또는 프레임 동기 11비트) */
const audioMagic = (ext: keyof typeof AUDIO_MIME, b: Buffer) =>
  ext === ".ogg" ? b.subarray(0, 4).toString("latin1") === "OggS"
  : ext === ".wav" ? b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WAVE"
  : b.subarray(0, 3).toString("latin1") === "ID3" || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0);

/** audio/<이름>.ogg·mp3·wav 를 정의의 audio 에 넣는다 (data URI). sounds·music 의 file 이 없는 파일을 가리키거나, 어디서도 쓰지 않는 파일이면 오류 */
function resolveAudio(dir: string, def: Record<string, unknown>, errors: string[]) {
  if (def.audio !== undefined) errors.push(`${dir}/game.json: audio 는 직접 쓰지 않는다 (${AUDIO_DIR}/<이름>.ogg·mp3·wav 를 두면 조립이 채운다)`);
  const audio: Record<string, { src: string }> = {};
  const sub = join(dir, AUDIO_DIR);
  if (existsSync(sub))
    for (const file of readdirSync(sub).sort()) {
      const path = `${dir}/${AUDIO_DIR}/${file}`;
      const ext = AUDIO_EXTS.find((e) => file.endsWith(e));
      const name = ext ? file.slice(0, -ext.length) : file;
      if (!ext || !PART_NAME.test(name) || !statSync(join(sub, file)).isFile()) {
        errors.push(`${path}: ${AUDIO_DIR}/ 에는 <이름>.ogg·mp3·wav 만 둔다 (이름은 소문자·숫자·_)`);
        continue;
      }
      if (Object.hasOwn(audio, name)) {
        errors.push(`${path}: 같은 이름 "${name}" 의 오디오 파일이 둘 있다 (하나만 둔다)`);
        continue;
      }
      const bytes = readFileSync(join(sub, file));
      if (!audioMagic(ext, bytes)) {
        errors.push(`${path}: ${ext.slice(1)} 파일이 아니다`);
        continue;
      }
      audio[name] = { src: `data:${AUDIO_MIME[ext]};base64,${bytes.toString("base64")}` };
    }
  const used = new Set<string>();
  for (const part of ["sounds", "music"] as const)
    for (const [name, raw] of Object.entries(record(def[part]))) {
      const file = record(raw).file;
      if (typeof file !== "string") continue;
      used.add(file);
      if (!Object.hasOwn(audio, file)) errors.push(`${dir}: ${part}.${name}.file "${file}": ${dir}/${AUDIO_DIR}/${file}.ogg·mp3·wav 가 없다`);
    }
  for (const name of Object.keys(audio)) if (!used.has(name)) errors.push(`${dir}/${AUDIO_DIR}/${name}: 어느 sounds·music 도 쓰지 않는 오디오 파일 (쓰지 않으면 지운다)`);
  if (Object.keys(audio).length) def.audio = audio;
}

/** 모든 게임 폴더 경로 (games/sample/<id> 샘플과 games/community/<id> 커뮤니티 게임, engine/test/game-dirs.ts). base 는 저장소 루트 */
export const gameDirs = (base = ".") => gameFolders(base).map((g) => g.dir);

type LooseSystem = { use?: unknown; with?: unknown };
const record = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** 정의의 vars 이름 → 타입 (처음 값의 타입. 씬에만 있는 변수는 처음 나온 씬의 값, 이름 순) */
function varTypes(def: Record<string, unknown>): [string, string][] {
  const types = new Map<string, string>();
  for (const [k, v] of Object.entries(record(def.vars))) types.set(k, typeof v);
  for (const sc of Object.values(record(def.scenes))) for (const [k, v] of Object.entries(record(record(sc).vars))) if (!types.has(k)) types.set(k, typeof v);
  return [...types].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

/** game.json 과 씬들의 systems 항목 ({ use, with }) 전부 */
function systemItems(def: Record<string, unknown>): LooseSystem[] {
  const lists = [def.systems, ...Object.values(record(def.scenes)).map((sc) => record(sc).systems)];
  return lists.flatMap((list) => (Array.isArray(list) ? (list as unknown[]).map((item): LooseSystem => record(item)) : []));
}

/** 시스템이 발생시키는 이벤트 이름 (with 의 emits 파라미터, 씬 포함: 빌트인·기능 모듈 + 게임 전용 시스템 own) + 고정 이름 이벤트(scene) */
function eventNames(def: Record<string, unknown>, own: SystemRegistry, extra: string[] = []): string[] {
  const names = new Set<string>([...FIXED_EVENTS, ...extra]);
  const known: SystemRegistry = { ...allSystems, ...own };
  for (const s of systemItems(def)) {
    const sys = typeof s.use === "string" && Object.hasOwn(known, s.use) ? known[s.use] : undefined;
    if (!sys) continue;
    const r: Report = { errors: [], refs: [] };
    sys.params.check(s.with ?? {}, "", r);
    for (const ref of r.refs) if (ref.kind === "emits") names.add(ref.name);
  }
  return [...names].sort();
}

/** game.json(씬 포함)이 use 로 켠 시스템이 들어 있는 기능 모듈 이름 (이름 순) */
export function usedModules(def: Record<string, unknown>): string[] {
  const used = new Set(systemItems(def).map((s) => s.use));
  return modules.filter((m) => Object.keys(m.systems).some((k) => used.has(k))).map((m) => m.name);
}

/** 모듈 폴더 이름(케밥, 글자로 시작) → import 이름 (카멜 + Module, 생성 코드의 builtinSystems·own 과 겹치지 않게) */
const camel = (name: string) => `${name.replace(/-([a-z0-9])/g, (_, c: string) => c.toUpperCase())}Module`;

/** systems.gen.ts 내용: 빌트인 + 쓰는 기능 모듈 + 게임 전용 시스템 (ownFile: 게임 폴더에 systems.ts 가 있는가) */
export function systemsSource(def: Record<string, unknown>, ownFile: boolean): string {
  const mods = usedModules(def);
  return [
    "// 생성물 (npm run assemble, 커밋 안 함): 이 게임의 시스템 목록 = 빌트인 + game.json 이 use 로 켠 기능 모듈만 + 게임 전용 시스템(systems.ts). 모듈을 켜고 끄려면 game.json 의 systems 만 고친다.",
    'import { builtinSystems } from "../../../engine/sim/systems.ts";',
    'import type { SystemRegistry } from "../../../engine/sim/types.ts";',
    ...mods.map((m) => `import { systems as ${camel(m)} } from "../../../engine/modules/${m}/index.ts";`),
    ...(ownFile ? ['import { systems as own } from "./systems.ts";'] : []),
    "",
    `export const systems: SystemRegistry = { ${["builtinSystems", ...mods.map(camel), ...(ownFile ? ["own"] : [])].map((n) => `...${n}`).join(", ")} };`,
    "",
  ].join("\n");
}

const constMap = (name: string, keys: string[]) => [`export const ${name} = {`, ...keys.map((k) => `  ${JSON.stringify(k)}: ${JSON.stringify(k)},`), "} as const;"];

/** 조립된 정의 → components.gen.ts 내용 (컴포넌트 C·필드 F·변수 V·시스템이 내는 이벤트 E). gameSystems = 게임 전용 시스템 (그 emits 도 E 에 넣는다) */
export function componentsSource(def: Record<string, unknown>, gameSystems: SystemRegistry = {}, extraEvents: string[] = []): string {
  const own = (typeof def.components === "object" && def.components !== null ? def.components : {}) as Record<string, Record<string, unknown>>;
  const all: Record<string, string[]> = {};
  for (const [name, c] of Object.entries(BUILTIN_COMPONENTS)) all[name] = Object.keys(c.fields);
  for (const [name, fields] of Object.entries(own)) all[name] = Object.keys(fields ?? {});
  const names = Object.keys(all).sort();
  const playerVars = Object.entries(record(record(def.players).vars)).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]): [string, string] => [k, typeof v]);
  const lines = [
    "// 생성물 (npm run assemble, 커밋 안 함): 이 게임의 컴포넌트 이름(C)·필드 경로(F)·변수(V, 타입이 붙은 vars(ctx.game))·시스템(빌트인·모듈·게임 전용)이 emits 파라미터로 내는 이벤트(E). 문자열 대신 쓰면 오타·이름 바꾸기가 타입 오류가 된다. 키는 이름이 규칙에 어긋나도 깨지지 않게 따옴표로 쓴다.",
    ...constMap("C", names),
    "export const F = {",
    ...names.map((n) => `  ${JSON.stringify(n)}: {${all[n].length ? ` ${all[n].map((f) => `${JSON.stringify(f)}: ${JSON.stringify(`${n}.${f}`)}`).join(", ")} ` : ""}},`),
    "} as const;",
    ...constMap("V", varTypes(def).map(([k]) => k)),
    "/** 이 게임의 vars 와 타입 (처음 값의 타입) */",
    "export type GameVars = {",
    ...varTypes(def).map(([k, t]) => `  ${JSON.stringify(k)}: ${t};`),
    "};",
    "/** 이 게임의 vars 를 타입이 붙은 채로 읽고 쓴다: 시스템은 const v = vars(ctx.game); v[V.score] += 1, 봇·테스트는 vars(state) */",
    "export const vars = (s: { vars: object }): GameVars => s.vars as GameVars;",
    ...(playerVars.length
      ? [
          ...constMap("P", playerVars.map(([k]) => k)),
          "/** 플레이어별 값(game.json players.vars)과 타입 */",
          "export type PlayerVars = {",
          ...playerVars.map(([k, t]) => `  ${JSON.stringify(k)}: ${t};`),
          "};",
          "/** n번 플레이어(1부터)의 값을 타입이 붙은 채로 읽고 쓴다: playerVars(ctx.game, 2)[P.score] += 1 */",
          "export const playerVars = (s: { players: { vars: object }[] }, n: number): PlayerVars => s.players[n - 1].vars as PlayerVars;",
        ]
      : []),
    ...constMap("E", eventNames(def, gameSystems, extraEvents)),
    "",
  ];
  return lines.join("\n");
}

const writeIfChanged = (path: string, text: string, check: boolean, errs: string[], what: string) => {
  const cur = existsSync(path) ? readFileSync(path, "utf8") : "";
  if (cur === text) return;
  if (check) errs.push(`${path.replaceAll("\\", "/")}: ${what}`);
  else writeFileSync(path, text);
};

const requireHere = createRequire(import.meta.url);
/** games/<분류>/<id>/systems.ts 의 게임 전용 시스템 (없으면 {}). 읽지 못하면 errs 에 */
function ownSystems(dir: string, errs: string[]): SystemRegistry {
  const path = join(dir, "systems.ts");
  if (!existsSync(path)) return {};
  try {
    // 한 프로세스에서는 처음 읽은 systems.ts 가 남는다 (require(esm) 캐시는 지울 수 없다): 개발 서버를 켠 채 emits 시스템을 더하면 서버를 다시 켜야 E 에 생긴다
    const mod = requireHere(resolve(path)) as { systems?: SystemRegistry };
    return mod.systems ?? {};
  } catch (e) {
    errs.push(`${path.replaceAll("\\", "/")}: 읽지 못했다 (${(e as Error).message})`);
    return {};
  }
}

/** 게임 전용 시스템(systems.ts)이 emits 로 내는 이벤트 이름 (빌트인·모듈이 내는 것은 뺀다) */
export function ownEventNames(def: Record<string, unknown>, own: SystemRegistry): string[] {
  const shared = new Set(eventNames(def, {}));
  return eventNames(def, own).filter((n) => !shared.has(n));
}

/** 모든 게임을 조립해 game.gen.json 을 쓴다 (check 면 쓰지 않고 다른지만 본다). 오류 목록을 돌려준다.
 *  siteEvents 를 주면 배포 빌드: 커뮤니티 게임의 systems.ts 를 실행하지 않고, 그 게임 전용 이벤트 이름(E)을 이 값(게임 id → 이름 목록, 데이터)에서 받는다 */
export function assembleAll(base = ".", check = false, siteEvents?: Record<string, unknown>): string[] {
  const errs: string[] = [];
  for (const { id, root, dir } of gameFolders(base)) {
    const { def, errors } = assembleGame(dir);
    errs.push(...errors);
    if (errors.length) continue;
    writeIfChanged(join(dir, GEN_FILE), formatJson(def), check, errs, "조립 결과와 다르다 (npm run assemble)");
    // 게임 전용 시스템의 emits 도 E 에 넣으려면 systems.ts 를 읽어야 하는데, systems.ts 는 components.gen.ts 를 import 한다.
    // 그래서 E 앞부분(C·F·V·P: systems.ts 가 import 하는 이름들)이 지금 파일과 다르면 게임 시스템 없이 먼저 한 번 쓰고, systems.ts 를 읽은 뒤 다시 만든다 (시스템 모양은 E 값에 기대지 않는다)
    const compPath = join(dir, COMPONENTS_FILE);
    const beforeEvents = (src: string) => src.slice(0, src.indexOf("export const E ="));
    const first = componentsSource(def);
    if (!check && (!existsSync(compPath) || beforeEvents(readFileSync(compPath, "utf8")) !== beforeEvents(first))) writeFileSync(compPath, first);
    const site = siteEvents !== undefined && root === "games/community";
    const given = site ? siteEvents[id] : undefined;
    const extra = Array.isArray(given) ? given.filter((n): n is string => typeof n === "string") : [];
    const own = site ? {} : ownSystems(dir, errs);
    writeIfChanged(compPath, componentsSource(def, own, extra), check, errs, "컴포넌트 상수가 정의와 다르다 (npm run assemble)");
    writeIfChanged(join(dir, SYSTEMS_FILE), systemsSource(def, existsSync(join(dir, "systems.ts"))), check, errs, "시스템 목록이 정의와 다르다 (npm run assemble)");
  }
  return errs;
}

/** 커뮤니티 게임마다 게임 전용 이벤트 이름 (배포 빌드에 데이터로 넘긴다, --write-events) */
export function communityEvents(base = "."): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const { id, dir } of gameFolders(base, ["games/community"])) {
    const { def, errors } = assembleGame(dir);
    if (!errors.length) out[id] = ownEventNames(def, ownSystems(dir, []));
  }
  return out;
}

// --write-events <파일>: 조립한 뒤 커뮤니티 게임 전용 이벤트 이름을 파일에 쓴다 (검사 단계, 게임 코드를 실행한다).
// --site <파일>: 배포 빌드용 조립. 커뮤니티 게임 코드를 실행하지 않고 그 파일의 이벤트 이름을 쓴다 (.github/workflows/ci.yml site)
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const arg = (flag: string) => {
    const i = process.argv.indexOf(flag);
    return i < 0 ? undefined : process.argv[i + 1];
  };
  const site = arg("--site");
  const errs = assembleAll(".", process.argv.includes("--check"), site === undefined ? undefined : (JSON.parse(readFileSync(site, "utf8")) as Record<string, unknown>));
  const events = arg("--write-events");
  if (events !== undefined) writeFileSync(events, JSON.stringify(communityEvents()) + "\n");
  if (errs.length) {
    console.error(`게임 정의 조립 오류 ${errs.length}개:\n` + errs.map((e) => `  - ${e}`).join("\n"));
    process.exit(1);
  }
}
