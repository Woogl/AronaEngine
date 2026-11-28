// 의존 방향 검사 (`npm run deps`, CI 에서 실행). 구조가 무너지지 않게 누가 누구를 import 할 수 있는지 막는다.
//   - 엔진 파일은 ENGINE 표에 층으로 분류한다 (새 파일은 여기 추가해야 통과)
//   - sim 층은 sim 층만 import 하고 DOM 전역(window·document 등)을 쓰지 않는다 (시뮬레이션은 Canvas/DOM/소리와 분리, 나중에 3D·멀티플레이가 같은 코어를 쓴다)
//   - engine 은 games·tools·npm 패키지를 모르고, node: 모듈은 test 층(계약·테스트)만 쓴다
//   - 게임은 엔진 공개 API(GAME_API, main.ts 는 MAIN_API)만 쓰고 다른 게임·tools 를 모른다
//   - 엔진 우회 금지: sim 층과 게임 코드는 난수·시계·타이머·DOM 을 직접 쓰지 않는다 (ctx.rng, ctx.dt/state.tick, 시스템, 렌더러를 쓴다)
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { codeOnly } from "./lint.ts";

type Layer = "sim" | "browser" | "test";
export const ENGINE: Record<string, Layer> = {
  "types.ts": "sim", "ecs.ts": "sim", "components.ts": "sim", "params.ts": "sim", "prefabs.ts": "sim",
  "tilemap.ts": "sim", "rng.ts": "sim", "world.ts": "sim", "systems.ts": "sim", "music.ts": "sim",
  "validate.ts": "sim", "headless.ts": "sim", "schema.ts": "sim", "thumbnail.ts": "sim", "draw.ts": "sim", "spatial.ts": "sim",
  "contract.ts": "test",
  "browser.ts": "browser", "text-layer.ts": "browser", "inspector.ts": "browser", "render-webgpu.ts": "browser", "renderer.ts": "browser", "audio.ts": "browser", "fx.ts": "browser",
  "input.ts": "browser", "touch.ts": "browser",
};
/** 게임 폴더(main.ts 제외)가 import 할 수 있는 엔진 모듈 */
export const GAME_API = ["types.ts", "params.ts", "systems.ts", "ecs.ts", "components.ts", "headless.ts", "tilemap.ts"];
/** 게임 테스트(<id>.test.ts)만 추가로 쓸 수 있는 엔진 모듈 */
export const GAME_TEST_API = ["contract.ts"];
/** sim 층 코드에 나오면 안 되는 브라우저 전역 */
export const DOM_GLOBALS = /\b(window|document|localStorage|sessionStorage|navigator|requestAnimationFrame|AudioContext|HTMLElement|HTMLCanvasElement|CanvasRenderingContext2D|fetch|WebSocket)\b/;
/** 엔진 기능을 건너뛰는 호출 (결정론·리플레이·멀티플레이를 깬다). sim 층과 games/ 전부에서 금지. 객체 키·타입 멤버 이름(`performance: 1`)은 괜찮다 */
export const BYPASS = /(?<![\w$.])(Math\s*\.\s*random\b|Math\s*\[|=\s*Math(?![\w$])(?!\s*\.)|(?:Date|performance|setTimeout|setInterval|setImmediate|queueMicrotask|requestIdleCallback|crypto|globalThis|process)(?![\w$])(?!\s*\??:))/;
/** games/<id>/main.ts 가 import 할 수 있는 엔진 모듈 */
export const MAIN_API = ["browser.ts", "types.ts"];

export function importsOf(src: string): string[] {
  const out: string[] = [];
  // 줄 맨 앞에 묶지 않는다: 한 줄에 여러 import, 앞에 주석이 있어도 찾는다. 문자열·주석 속 가짜 import 는 오탐(=실패)이라 안전한 쪽이다.
  const res = [/\b(?:import|export)\b[^;]*?\bfrom\s*["'`]([^"'`]+)["'`]/g, /\bimport\s*["'`]([^"'`]+)["'`]/g, /\bimport\(\s*["'`]([^"'`$]+)["'`]\s*\)/g];
  for (const re of res) for (const m of src.matchAll(re)) out.push(m[1]);
  return out;
}

export const SOURCE_FILE = /\.(ts|mts|cts|tsx|js|mjs|cjs)$/;

function files(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).sort().flatMap((n) => {
    const p = join(dir, n).replaceAll("\\", "/");
    return statSync(p).isDirectory() ? files(p) : SOURCE_FILE.test(n) ? [p] : [];
  });
}

/** 규칙 하나: 파일 f 가 spec 을 import 해도 되는가 (안 되면 이유) */
export function violation(f: string, spec: string): string | undefined {
  const target = spec.startsWith(".") ? normalize(join(dirname(f), spec)).replaceAll("\\", "/") : spec;
  const isNode = spec.startsWith("node:");
  const isPkg = !isNode && !spec.startsWith(".");
  const engine = target.startsWith("engine/") ? target.slice("engine/".length) : undefined;
  const isTest = f.endsWith(".test.ts");
  if (f.startsWith("engine/")) {
    const name = f.slice("engine/".length);
    const layer: Layer | undefined = isTest ? "test" : ENGINE[name];
    if (!layer) return `엔진 파일이 tools/deps.ts ENGINE 표에 없다 (sim|browser|test 로 분류)`;
    if (isPkg) return "엔진은 npm 패키지를 import 하지 않는다";
    if (isNode) return layer === "test" ? undefined : "node: 모듈은 test 층만 쓴다 (sim 은 브라우저에서도 돈다)";
    if (!engine) return "엔진은 engine 밖(games·tools)을 모른다";
    if (!Object.hasOwn(ENGINE, engine) && !engine.endsWith(".test.ts")) return `ENGINE 표에 없는 엔진 파일(${engine})을 import 한다`;
    if (layer === "sim" && ENGINE[engine] !== "sim") return `sim 층이 ${ENGINE[engine] ?? "test"} 층(${engine})을 import 한다 (sim 은 sim 만)`;
    return undefined;
  }
  const game = /^games\/([^/]+)\/(.+)$/.exec(f);
  if (game) {
    const [, id, name] = game;
    if (isNode) return isTest ? undefined : "게임 코드는 node: 모듈을 쓰지 않는다 (테스트 제외)";
    if (isPkg) return "게임 코드는 npm 패키지를 import 하지 않는다";
    if (target.startsWith(`games/${id}/`)) return undefined;
    if (target.startsWith("games/")) return "다른 게임을 import 하지 않는다 (공용이면 engine 으로 올린다)";
    if (!engine) return "게임은 엔진(engine) 외에 import 하지 않는다";
    const api = name === "main.ts" ? MAIN_API : isTest ? [...GAME_API, ...GAME_TEST_API] : GAME_API;
    if (!api.includes(engine)) return `${engine} 은 게임용 공개 API 가 아니다 (허용: ${api.join(", ")}). 필요하면 공개 API 를 넓히는 PR 을 따로 연다`;
    return undefined;
  }
  return undefined; // tools 는 무엇이든 쓸 수 있다
}

export const CODE_DIRS = ["engine", "games", "tools"];
const IGNORED_DIRS = ["node_modules", "dist", ".git", "schema", ".github", ".claude"];

export function checkDeps(): string[] {
  const errs: string[] = [];
  // 코드는 engine·games·tools 에만 둔다 (다른 최상위 폴더의 코드는 어떤 검사도 받지 않으므로 막는다)
  for (const top of readdirSync(".").sort()) {
    if (CODE_DIRS.includes(top) || IGNORED_DIRS.includes(top) || !statSync(top).isDirectory()) continue;
    for (const f of files(top)) errs.push(`${f}: 코드는 engine/·games/·tools/ 에만 둔다 (새 폴더면 tools/deps.ts 규칙부터)`);
  }
  for (const f of [...files("engine"), ...files("games"), ...files("tools")]) {
    const src = readFileSync(f, "utf8");
    const sim = f.startsWith("engine/") && ENGINE[f.slice("engine/".length)] === "sim";
    if (sim || f.startsWith("games/")) {
      const code = codeOnly(src);
      const who = sim ? "sim 층" : "게임 코드";
      const dom = DOM_GLOBALS.exec(code);
      if (dom) errs.push(`${f}: ${who}가 브라우저 전역 ${dom[1]} 을 쓴다 (${sim ? "browser 층으로 옮긴다" : "렌더러·입력 액션·save.vars 같은 엔진 기능을 쓴다"})`);
      const by = BYPASS.exec(code);
      if (by) errs.push(`${f}: ${who}가 엔진을 우회한다 (${by[1]}): 난수는 ctx.rng, 시간은 ctx.dt/state.tick, 지연은 countdown 같은 시스템으로`);
    }
    for (const spec of importsOf(src)) {
      const why = violation(f, spec);
      if (why) errs.push(`${f} → ${spec}: ${why}`);
    }
  }
  for (const name of Object.keys(ENGINE)) if (!existsSync(`engine/${name}`)) errs.push(`tools/deps.ts ENGINE 의 ${name} 이 없다`);
  return errs;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const errs = checkDeps();
  for (const e of errs) console.error(e);
  if (errs.length) process.exit(1);
  console.log("의존 방향 OK");
}
