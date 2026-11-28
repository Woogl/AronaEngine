// 게임 정의 조립 (`npm run assemble`, install·test·sim·build·check 앞에서 자동으로 돈다).
// games/<id>/game.json + 항목 폴더(prefabs/·scenes/·sprites/ … 의 <이름>.json 하나씩)를 합쳐 games/<id>/game.gen.json 을 만든다.
// 항목을 파일 하나씩으로 나누면 여러 작업이 다른 프리팹·씬을 고쳐도 충돌하지 않는다. game.gen.json 은 생성물이라 커밋하지 않는다.
//   npm run assemble            모든 게임 조립
//   npm run assemble -- --check 조립 결과가 game.gen.json 과 같은지만 검사 (다르면 실패)
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { formatJson } from "./format.ts";

/** 파일 하나씩으로 나눌 수 있는 game.json 의 맵 항목 (폴더 이름 = 항목 이름) */
export const PART_DIRS = ["components", "prefabs", "scenes", "sprites", "animations", "sounds", "music", "particles"] as const;
export const GEN_FILE = "game.gen.json";
export const PART_NAME = /^[a-z0-9_]+$/; // 소문자 snake_case (docs/rules/naming.md, 대소문자만 다른 파일이 OS 마다 다르게 동작하지 않게)
const BOM = /^﻿/;

const readJson = (p: string): unknown => JSON.parse(readFileSync(p, "utf8").replace(BOM, ""));

/** 한 게임 폴더를 조립한다. 오류가 있으면 errors 에 (파일 경로와 함께) */
export function assembleGame(dir: string): { def: Record<string, unknown>; errors: string[] } {
  dir = dir.replaceAll("\\", "/");
  const errors: string[] = [];
  let def: Record<string, unknown> = {};
  try {
    const raw = readJson(join(dir, "game.json"));
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) errors.push(`${dir}/game.json: 객체여야 함`);
    else def = raw as Record<string, unknown>;
  } catch (e) {
    errors.push(`${dir}/game.json: JSON 파싱 실패 (${(e as Error).message})`);
  }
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
        if (typeof v === "object" && v !== null && !Array.isArray(v)) delete (v as Record<string, unknown>).$schema; // 에디터 자동완성용
        merged[name] = v;
      } catch (e) {
        errors.push(`${path}: JSON 파싱 실패 (${(e as Error).message})`);
      }
    }
    if (own !== undefined || Object.keys(merged).length) def[part] = merged; // 빈 폴더는 항목을 만들지 않는다
  }
  def.prefabs ??= {};
  return { def, errors };
}

export const gameDirs = (root = "games") =>
  readdirSync(root)
    .sort()
    .filter((g) => existsSync(join(root, g, "game.json")))
    .map((g) => `${root}/${g}`);

/** 모든 게임을 조립해 game.gen.json 을 쓴다 (check 면 쓰지 않고 다른지만 본다). 오류 목록을 돌려준다 */
export function assembleAll(root = "games", check = false): string[] {
  const errs: string[] = [];
  for (const dir of gameDirs(root)) {
    const { def, errors } = assembleGame(dir);
    errs.push(...errors);
    if (errors.length) continue;
    const text = formatJson(def);
    const out = join(dir, GEN_FILE);
    const cur = existsSync(out) ? readFileSync(out, "utf8") : "";
    if (cur === text) continue;
    if (check) errs.push(`${dir}/${GEN_FILE}: 조립 결과와 다르다 (npm run assemble)`);
    else writeFileSync(out, text);
  }
  return errs;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const errs = assembleAll("games", process.argv.includes("--check"));
  if (errs.length) {
    console.error(`게임 정의 조립 오류 ${errs.length}개:\n` + errs.map((e) => `  - ${e}`).join("\n"));
    process.exit(1);
  }
}
