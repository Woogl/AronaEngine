// 기능 모듈 목록: modules/<이름>/index.ts 를 모두 읽는다 (카탈로그·스키마·생성 상수·검사용. 게임은 켠 모듈만 import 한다).
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { ModuleInfo } from "../engine/sim/catalog.ts";
import { builtinSystems } from "../engine/sim/systems.ts";
import type { SystemRegistry } from "../engine/sim/types.ts";
import { GAME_ROOTS } from "./game-roots.ts";

export const MODULES_DIR = "modules";
/** 모듈 폴더 이름: 글자로 시작하는 소문자 케밥 (생성 코드의 import 이름이 된다) */
export const MODULE_NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

function folders(root: string): string[] {
  const dir = join(root, MODULES_DIR);
  return existsSync(dir) ? readdirSync(dir).sort().filter((n) => statSync(join(dir, n)).isDirectory()) : [];
}

async function load(root: string): Promise<ModuleInfo[]> {
  const out: ModuleInfo[] = [];
  for (const name of folders(root)) {
    const entry = join(root, MODULES_DIR, name, "index.ts");
    if (!existsSync(entry)) continue; // moduleErrors 가 잡는다
    const mod = (await import(pathToFileURL(entry).href)) as { systems?: SystemRegistry };
    const first = readFileSync(entry, "utf8").split("\n", 1)[0];
    const doc = first.replace(/^\/\/\s*(기능 모듈 \w+:\s*)?/, "").trim(); // 첫 줄 "// 기능 모듈 <이름>: 하는 일"
    out.push({ name, doc, systems: mod.systems ?? {} });
  }
  return out;
}

/** 저장소의 모든 기능 모듈 (이름 순) */
export const modules: ModuleInfo[] = await load(".");
/** 빌트인 + 모든 모듈의 시스템 (스키마·생성 상수용) */
export const allSystems: SystemRegistry = Object.assign({}, builtinSystems, ...modules.map((m) => m.systems));

/** 모듈 폴더 규칙: 케밥 이름, index.ts 가 systems 를 export, 시스템 이름이 빌트인·다른 모듈과 겹치지 않음 */
export async function moduleErrors(root = "."): Promise<string[]> {
  const errs: string[] = [];
  const dir = join(root, MODULES_DIR);
  if (!existsSync(dir)) return errs;
  for (const n of readdirSync(dir).sort()) if (!statSync(join(dir, n)).isDirectory()) errs.push(`${MODULES_DIR}/${n}: modules/ 에는 모듈 폴더만 둔다`);
  const owner = new Map<string, string>(Object.keys(builtinSystems).map((k) => [k, "빌트인"]));
  for (const name of folders(root)) {
    if (!MODULE_NAME.test(name)) errs.push(`${MODULES_DIR}/${name}: 모듈 폴더 이름은 글자로 시작하는 소문자 케밥`);
    if (!existsSync(join(dir, name, "index.ts"))) errs.push(`${MODULES_DIR}/${name}: index.ts 가 없다 (systems 를 export 한다)`);
  }
  for (const m of await load(root)) {
    if (!Object.keys(m.systems).length) errs.push(`${MODULES_DIR}/${m.name}/index.ts: systems 를 export 하지 않는다`);
    for (const k of Object.keys(m.systems)) {
      const prev = owner.get(k);
      if (prev) errs.push(`${MODULES_DIR}/${m.name}: 시스템 이름 "${k}" 가 ${prev} 와 겹친다`);
      owner.set(k, `modules/${m.name}`);
    }
  }
  return errs;
}

/** 게임 전용 시스템(games/<id>/systems.ts·games-local/<id>/systems.ts 의 systems) 이름이 빌트인·기능 모듈 시스템과 겹치지 않는가 (겹치면 systems.gen.ts 에서 조용히 덮어쓴다) */
export async function gameSystemErrors(root = "."): Promise<string[]> {
  const errs: string[] = [];
  const owner = new Map<string, string>(Object.keys(builtinSystems).map((k) => [k, "빌트인"]));
  for (const m of await load(root)) for (const k of Object.keys(m.systems)) owner.set(k, `modules/${m.name}`);
  for (const top of GAME_ROOTS) {
    const games = join(root, top);
    if (!existsSync(games)) continue;
    for (const id of readdirSync(games).sort()) {
      const entry = join(games, id, "systems.ts");
      if (!existsSync(entry)) continue;
      const mod = (await import(pathToFileURL(entry).href)) as { systems?: SystemRegistry };
      if (!mod.systems) {
        errs.push(`${top}/${id}/systems.ts: 게임 전용 시스템을 systems 로 export 한다 (빌트인·모듈은 넣지 않는다, assemble 이 systems.gen.ts 에서 합친다)`);
        continue;
      }
      for (const k of Object.keys(mod.systems)) {
        const prev = owner.get(k);
        if (prev) errs.push(`${top}/${id}/systems.ts: 시스템 이름 "${k}" 가 ${prev} 와 겹친다 (빌트인·모듈은 game.json 의 use 만으로 켜진다. 게임 시스템이면 이름을 바꾼다)`);
      }
    }
  }
  return errs;
}
