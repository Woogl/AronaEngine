// 의존 방향 검사 (`npm run deps`, CI 에서 실행). 구조가 무너지지 않게 누가 누구를 import 할 수 있는지 막는다.
//   - 엔진 파일은 ENGINE 표에 층으로 분류한다 (새 파일은 여기 추가해야 통과)
//   - sim 층은 browser 층을 모른다 (시뮬레이션은 Canvas/DOM/소리와 분리, 나중에 3D·멀티플레이가 같은 코어를 쓴다)
//   - src 는 games·tools·npm 패키지를 모르고, node: 모듈은 test 층(계약·테스트)만 쓴다
//   - 게임은 엔진 공개 API(GAME_API, main.ts 는 MAIN_API)만 쓰고 다른 게임·tools 를 모른다
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

type Layer = "sim" | "browser" | "test";
export const ENGINE: Record<string, Layer> = {
  "types.ts": "sim", "ecs.ts": "sim", "components.ts": "sim", "params.ts": "sim", "prefabs.ts": "sim",
  "tilemap.ts": "sim", "rng.ts": "sim", "world.ts": "sim", "systems.ts": "sim", "music.ts": "sim",
  "validate.ts": "sim", "headless.ts": "sim", "schema.ts": "sim", "thumbnail.ts": "sim",
  "contract.ts": "test",
  "browser.ts": "browser", "render-canvas.ts": "browser", "audio.ts": "browser", "fx.ts": "browser",
  "input.ts": "browser", "touch.ts": "browser",
};
/** 게임 폴더(main.ts 제외)가 import 할 수 있는 엔진 모듈 */
export const GAME_API = ["types.ts", "params.ts", "systems.ts", "ecs.ts", "components.ts", "headless.ts", "tilemap.ts", "contract.ts"];
/** games/<id>/main.ts 가 import 할 수 있는 엔진 모듈 */
export const MAIN_API = ["browser.ts", "types.ts"];

export function importsOf(src: string): string[] {
  const out: string[] = [];
  const res = [/^\s*(?:import|export)\b[^;]*?\bfrom\s*["']([^"']+)["']/gm, /^\s*import\s*["']([^"']+)["']/gm, /\bimport\(\s*["']([^"']+)["']\s*\)/g];
  for (const re of res) for (const m of src.matchAll(re)) out.push(m[1]);
  return out;
}

function files(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).sort().flatMap((n) => {
    const p = join(dir, n).replaceAll("\\", "/");
    return statSync(p).isDirectory() ? files(p) : /\.(ts|mjs)$/.test(n) ? [p] : [];
  });
}

/** 규칙 하나: 파일 f 가 spec 을 import 해도 되는가 (안 되면 이유) */
export function violation(f: string, spec: string): string | undefined {
  const target = spec.startsWith(".") ? normalize(join(dirname(f), spec)).replaceAll("\\", "/") : spec;
  const isNode = spec.startsWith("node:");
  const isPkg = !isNode && !spec.startsWith(".");
  const engine = target.startsWith("src/engine/") ? target.slice("src/engine/".length) : undefined;
  const isTest = f.endsWith(".test.ts");
  if (f.startsWith("src/engine/")) {
    const name = f.slice("src/engine/".length);
    const layer: Layer | undefined = isTest ? "test" : ENGINE[name];
    if (!layer) return `엔진 파일이 tools/deps.ts ENGINE 표에 없다 (sim|browser|test 로 분류)`;
    if (isPkg) return "엔진은 npm 패키지를 import 하지 않는다";
    if (isNode) return layer === "test" ? undefined : "node: 모듈은 test 층만 쓴다 (sim 은 브라우저에서도 돈다)";
    if (!engine) return "엔진은 src/engine 밖(games·tools)을 모른다";
    if (layer === "sim" && ENGINE[engine] === "browser") return `sim 층이 browser 층(${engine})을 import 한다 (시뮬레이션은 렌더·DOM 과 분리)`;
    return undefined;
  }
  const game = /^games\/([^/]+)\/(.+)$/.exec(f);
  if (game) {
    const [, id, name] = game;
    if (isNode) return isTest ? undefined : "게임 코드는 node: 모듈을 쓰지 않는다 (테스트 제외)";
    if (isPkg) return "게임 코드는 npm 패키지를 import 하지 않는다";
    if (target.startsWith(`games/${id}/`)) return undefined;
    if (target.startsWith("games/")) return "다른 게임을 import 하지 않는다 (공용이면 src/engine 으로 올린다)";
    if (!engine) return "게임은 엔진(src/engine) 외에 import 하지 않는다";
    const api = name === "main.ts" ? MAIN_API : GAME_API;
    if (!api.includes(engine)) return `${engine} 은 게임용 공개 API 가 아니다 (허용: ${api.join(", ")}). 필요하면 공개 API 를 넓히는 PR 을 따로 연다`;
    return undefined;
  }
  return undefined; // tools 는 무엇이든 쓸 수 있다
}

export function checkDeps(): string[] {
  const errs: string[] = [];
  for (const f of [...files("src"), ...files("games"), ...files("tools")]) {
    for (const spec of importsOf(readFileSync(f, "utf8"))) {
      const why = violation(f, spec);
      if (why) errs.push(`${f} → ${spec}: ${why}`);
    }
  }
  for (const name of Object.keys(ENGINE)) if (!existsSync(`src/engine/${name}`)) errs.push(`tools/deps.ts ENGINE 의 ${name} 이 없다`);
  return errs;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const errs = checkDeps();
  for (const e of errs) console.error(e);
  if (errs.length) process.exit(1);
  console.log("의존 방향 OK");
}
