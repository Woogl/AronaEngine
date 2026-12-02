// 의존 방향 검사 (`npm run deps`, CI 에서 실행). 구조가 무너지지 않게 누가 누구를 import 할 수 있는지 막는다.
//   - 엔진 파일의 층은 폴더로 정한다: engine/sim/ (결정론 시뮬레이션), engine/browser/ (렌더·소리·입력), engine/test/ (계약). *.test.ts 는 test 층. 기능 모듈 engine/modules/<이름>/ 은 층이 아니라 아래 모듈 규칙을 따르고, 엔진 핵심(층)은 모듈을 import 하지 않는다
//   - sim 층은 sim 층만 import 하고 DOM 전역(window·document 등)을 쓰지 않는다 (시뮬레이션은 Canvas/DOM/소리와 분리, 나중에 3D·멀티플레이가 같은 코어를 쓴다)
//   - 엔진 핵심(층)은 games·tools·npm 패키지를 모르고, node: 모듈은 test 층(계약·테스트)만 쓴다
//   - 게임은 엔진 공개 API(GAME_API, main.ts 는 MAIN_API)만 쓰고 다른 게임·tools 를 모른다. 기능 모듈은 game.json 의 use 로만 켜고, import 는 조립 생성물 systems.gen.ts 만 한다
//   - 기능 모듈(engine/modules/<이름>/)은 엔진 공개 API(GAME_API)만 쓰고 다른 모듈·게임·tools 를 모른다 (npm 패키지는 MODULE_PACKAGES 에 적힌 모듈·패키지 쌍만). 엔진은 모듈을 모른다
//   - 엔진 우회 금지: sim 층과 게임·모듈 코드는 난수·시계·타이머·DOM 을 직접 쓰지 않는다 (ctx.rng, ctx.dt/state.tick, 시스템, 렌더러를 쓴다)
//   - 커뮤니티 게임(games/community/<id>/, 다른 사람이 PR 로 올린 코드)은 게임 규칙에 더해: 동적 코드·전역 객체로 가는 길(eval·Function·this·constructor 등)과
//     네트워크·페이지 이동 API 를 쓰지 않고, 테스트도 node:test·node:assert 만 쓴다. 글자 검사라 우회가 있으므로 실제 방어는 격리 iframe(tools/game-page.ts)·CSP(tools/csp.ts)·사람의 리뷰다
//   - 게임 그리기(games/<분류>/<id>/view.ts)는 브라우저에서 State 를 읽기만 하므로 결정론 수학 제한이 없다. 시뮬레이션이 그림에 기대지 않게 main.ts 와 테스트만 view.ts 를 import 한다
//   - 결정론 수학: sim 층과 게임·모듈 코드는 엔진마다 결과가 다른 Math 함수(sin·exp·pow·hypot 등)와 ** 를 쓰지 않는다 (engine/sim/math.ts)
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { codeOnly } from "./lint.ts";
import { gameSystemErrors, moduleErrors } from "./modules.ts";
import { SYSTEMS_FILE } from "./assemble.ts";

type Layer = "sim" | "browser" | "test";
/** 층은 폴더로 정한다: engine/sim/·engine/browser/·engine/test/. 테스트 파일(*.test.ts)은 어디 있든 test 층.
 *  새 파일은 맞는 폴더에 두기만 하면 되고(이 파일을 고칠 일이 없다), 층을 바꾸려면 파일을 옮겨야 해서 diff 에 드러난다 */
export const LAYER_DIRS: readonly Layer[] = ["sim", "browser", "test"];
export function layerOf(path: string): Layer | undefined {
  if (!path.startsWith("engine/")) return undefined;
  if (path.endsWith(".test.ts")) return "test";
  const dir = path.slice("engine/".length).split("/")[0];
  return (LAYER_DIRS as readonly string[]).includes(dir) && path.split("/").length === 3 ? (dir as Layer) : undefined;
}
/** 게임 폴더(main.ts 제외)가 import 할 수 있는 엔진 모듈 */
export const GAME_API = ["sim/types.ts", "sim/params.ts", "sim/systems.ts", "sim/ecs.ts", "sim/math.ts", "sim/spatial.ts", "sim/prefabs.ts", "sim/components.ts", "sim/headless.ts", "sim/tilemap.ts", "sim/vars.ts"];
/** 게임 테스트(<id>.test.ts)만 추가로 쓸 수 있는 엔진 모듈 */
export const GAME_TEST_API = ["test/contract.ts", "test/scenario.ts"];
/** 모듈 테스트(engine/modules/<이름>/*.test.ts)가 추가로 쓸 수 있는 엔진 모듈 (시스템 단위 테스트: 한 틱씩 돌리고 정의를 검증한다) */
export const MODULE_TEST_API = ["test/contract.ts", "sim/world.ts", "sim/validate.ts"];
/** 기능 모듈이 import 해도 되는 npm 패키지 (모듈 이름 → 패키지). 직접 만들지 않기로 한 것만: 강체 물리는 검증된 결정론 라이브러리를 들인다 (ROADMAP 물리 방침) */
export const MODULE_PACKAGES: Record<string, readonly string[]> = { rigid: ["@dimforge/rapier2d-deterministic-compat"], "rigid-3d": ["@dimforge/rapier3d-deterministic-compat"] };
/** sim 층 코드에 나오면 안 되는 브라우저 전역 */
export const DOM_GLOBALS = /\b(window|document|localStorage|sessionStorage|navigator|requestAnimationFrame|AudioContext|HTMLElement|HTMLCanvasElement|CanvasRenderingContext2D|fetch|WebSocket)\b/;
/** 엔진 기능을 건너뛰는 호출 (결정론·리플레이·멀티플레이를 깬다). sim 층과 games/ 전부에서 금지. 객체 키·타입 멤버 이름(`performance: 1`)은 괜찮다 */
export const BYPASS = /(?<![\w$.])(Math\s*\??\.\s*random\b|Math\s*\[|=\s*Math(?![\w$])(?!\s*\.)|(?:Date|performance|setTimeout|setInterval|setImmediate|queueMicrotask|requestIdleCallback|crypto|globalThis|process)(?![\w$])(?!\s*\??:))/;
/** 명세가 정확도를 정하지 않아 JS 엔진(브라우저·Node 버전)마다 마지막 자리가 다른 연산 (리플레이 해시가 갈린다). sim 층과 games/ 전부에서 금지.
 *  사칙연산·floor·round·abs·min·max 는 IEEE 754 로 같고 Math.sqrt 는 명세가 아니라 관행으로 모든 주요 엔진이 정확히 반올림한다. 삼각함수는 engine/sim/math.ts */
export const NONDET_MATH = /((?<![\w$.])Math\s*\??\.\s*(?:sin|cos|tan|asin|acos|atan|atan2|sinh|cosh|tanh|asinh|acosh|atanh|exp|expm1|log|log1p|log2|log10|pow|cbrt|hypot)\b|\*\*)/;
/** 커뮤니티 게임 코드(games/community/<id>/*.ts)에 나오면 안 되는 이름: 동적 코드 실행, 전역 객체(window 의 다른 이름 self·top·parent 등)·함수 생성자로 가는 길, 네트워크·저장소·페이지 이동.
 *  전역 객체에 닿지 못하면 같은 사이트의 저장값(다른 게임 세이브·댓글 로그인)도 못 읽는다. 게임 코드는 ctx·엔진 함수만으로 충분하다 (이름이 겹치는 지역 변수는 이름을 바꾼다). 문자열·주석은 보지 않는다 (속성 이름 문자열은 COMMUNITY_BANNED_KEYS) */
export const COMMUNITY_BANNED = /((?<![\w$.])(?!(?<=[{,]\s*)(?:eval|Function|this|self|top|parent|frames|opener|Reflect|Proxy|require|XMLHttpRequest|EventSource|Worker|SharedWorker|WebAssembly|RTCPeerConnection|indexedDB|caches|Image|Audio)\s*\??:)(?:eval|Function|this|self|top|parent|frames|opener|Reflect|Proxy|require|XMLHttpRequest|EventSource|Worker|SharedWorker|WebAssembly|RTCPeerConnection|indexedDB|caches|Image|Audio)(?![\w$])|(?<![\w$.])(?:with|open|import)\s*\(|(?<![\w$])import\s*\.\s*meta\b|(?<![\w$])(?:constructor|prototype|__proto__|location|cookie|postMessage|sendBeacon|importScripts|ownerDocument|defaultView|contentWindow)(?![\w$]))/;
/** 커뮤니티 게임 코드의 문자열로 꺼내면 안 되는 속성 이름 (obj["constructor"] 꼴로 함수 생성자에 닿는 우회). 객체 키는 { top: 1 } 처럼 쓸 수 있다 */
export const COMMUNITY_BANNED_KEYS = /["'`](constructor|prototype|__proto__)["'`]/;
/** 커뮤니티 게임 테스트가 쓸 수 있는 node: 모듈 (CI 에서 남의 코드가 파일·프로세스·네트워크에 닿지 않게) */
export const COMMUNITY_NODE = ["node:test", "node:assert", "node:assert/strict"];
/** 게임 그리기 파일 (games/<분류>/<id>/view.ts, 엔진의 GameView). 엔진 API 는 게임 API 에 그리기 명령(sim/draw.ts)을 더한 것 */
export const VIEW_FILE = "view.ts";
export const VIEW_API = [...GAME_API, "sim/draw.ts"];
/** 결정론 수학 제한을 받지 않는 게임 그리기 파일인가 */
export const isViewFile = (f: string) => /^games\/[^/]+\/[^/]+\/view\.ts$/.test(f);
/** games/<분류>/<id>/main.ts 가 import 할 수 있는 엔진 모듈 */
export const MAIN_API = ["browser/browser.ts", "sim/types.ts"];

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
  const mod = /^engine\/modules\/([^/]+)\//.exec(f);
  if (f.startsWith("engine/") && !mod) {
    const layer = layerOf(f);
    if (!layer) return "엔진 파일은 engine/sim/·engine/browser/·engine/test/ 바로 아래 (폴더가 곧 층), 기능 모듈은 engine/modules/<이름>/ 에 둔다";
    if (isPkg) return "엔진은 npm 패키지를 import 하지 않는다";
    if (isNode) return layer === "test" ? undefined : "node: 모듈은 test 층만 쓴다 (sim 은 브라우저에서도 돈다)";
    if (!engine) return "엔진은 engine 밖(games·tools)을 모른다";
    if (engine.startsWith("modules/")) return "엔진 핵심은 기능 모듈(engine/modules/)을 모른다 (게임이 game.json 의 use 로 켜고 조립이 잇는다)";
    const to = layerOf(target);
    if (!to) return `층 폴더 밖의 엔진 파일(${engine})을 import 한다`;
    if (layer === "sim" && to !== "sim") return `sim 층이 ${to} 층(${engine})을 import 한다 (sim 은 sim 만)`;
    if (layer === "browser" && to === "test") return `browser 층이 test 층(${engine})을 import 한다`;
    return undefined;
  }
  if (mod) {
    if (isNode) return isTest ? undefined : "모듈 코드는 node: 모듈을 쓰지 않는다 (테스트 제외)";
    if (isPkg) return MODULE_PACKAGES[mod[1]]?.includes(spec) ? undefined : "모듈 코드는 npm 패키지를 import 하지 않는다 (예외는 MODULE_PACKAGES 에 모듈·패키지를 하나씩 적는다)";
    if (target.startsWith(`engine/modules/${mod[1]}/`)) return undefined;
    if (target.startsWith("engine/modules/")) return "모듈끼리 import 하지 않는다 (모듈 하나 = 하는 일 하나. 함께 쓰려면 게임이 둘 다 켠다)";
    if (!engine) return "모듈은 엔진(engine)만 쓴다 (게임·tools 를 모른다)";
    const api = isTest ? [...GAME_API, ...MODULE_TEST_API] : GAME_API;
    if (!api.includes(engine)) return `${engine} 은 모듈이 쓸 수 있는 엔진 공개 API 가 아니다 (허용: ${api.join(", ")})`;
    return undefined;
  }
  const game = /^(games\/[^/]+)\/([^/]+)\/(.+)$/.exec(f);
  if (game) {
    const [, root, id, name] = game;
    if (isNode && root === "games/community" && isTest && !COMMUNITY_NODE.includes(spec)) return `커뮤니티 게임 테스트는 node: 모듈 중 ${COMMUNITY_NODE.join("·")} 만 쓴다`;
    if (isNode) return isTest ? undefined : "게임 코드는 node: 모듈을 쓰지 않는다 (테스트 제외)";
    if (isPkg) return "게임 코드는 npm 패키지를 import 하지 않는다";
    if (target.replace(/\.js$/, ".ts") === `${root}/${id}/${VIEW_FILE}` && name !== "main.ts" && !isTest) return `${VIEW_FILE} 는 main.ts 와 테스트만 import 한다 (그리기는 브라우저 전용이라 시뮬레이션 코드가 기대면 안 된다)`;
    if (target.startsWith(`${root}/${id}/`)) return undefined;
    if (target.startsWith("games/")) return "다른 게임을 import 하지 않는다 (두 게임이 쓰는 기능은 engine/modules/ 로 올린다)";
    if (target.startsWith("engine/modules/")) return name === SYSTEMS_FILE && /^engine\/modules\/[^/]+\/index\.ts$/.test(target) ? undefined : `게임은 기능 모듈을 import 하지 않는다 (game.json systems 의 use 로 켜면 조립이 ${SYSTEMS_FILE} 에서 import 한다)`;
    if (!engine) return "게임은 엔진(engine) 외에 import 하지 않는다";
    const api = name === "main.ts" ? MAIN_API : name === VIEW_FILE ? VIEW_API : isTest ? [...GAME_API, ...GAME_TEST_API] : GAME_API;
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
  for (const f of CODE_DIRS.flatMap(files)) {
    const src = readFileSync(f, "utf8");
    const sim = layerOf(f) === "sim";
    const community = f.startsWith("games/community/");
    const game = f.startsWith("games/");
    const mod = f.startsWith("engine/modules/");
    if (sim || game || mod) {
      const code = codeOnly(src);
      const who = sim ? "sim 층" : game ? "게임 코드" : "모듈 코드";
      const dom = DOM_GLOBALS.exec(code);
      if (dom) errs.push(`${f}: ${who}가 브라우저 전역 ${dom[1]} 을 쓴다 (${sim ? "browser 층으로 옮긴다" : "렌더러·입력 액션·save.vars 같은 엔진 기능을 쓴다"})`);
      const by = BYPASS.exec(code);
      if (by) errs.push(`${f}: ${who}가 엔진을 우회한다 (${by[1]}): 난수는 ctx.rng, 시간은 ctx.dt/state.tick, 지연은 countdown 같은 시스템으로`);
      const nd = isViewFile(f) ? null : NONDET_MATH.exec(code);
      if (nd) errs.push(`${f}: ${who}가 엔진마다 결과가 다른 연산 ${nd[1]} 을 쓴다 (리플레이 해시가 갈린다): 곱셈·Math.sqrt 로 풀거나 engine/sim/math.ts 의 cosSin(도)·len·clamp 를 쓴다`);
      const cb = community && !f.endsWith(".gen.ts") ? COMMUNITY_BANNED.exec(code) : null;
      if (cb) errs.push(`${f}: 커뮤니티 게임 코드가 ${cb[1].replace(/\s+/g, "")} 을 쓴다 (동적 코드·전역 객체·네트워크·페이지 이동은 막는다. 게임은 ctx 와 엔진 함수만 쓴다, docs/reference/game-folder.md)`);
      const ck = community && !f.endsWith(".gen.ts") ? COMMUNITY_BANNED_KEYS.exec(src) : null;
      if (ck) errs.push(`${f}: 커뮤니티 게임 코드가 속성 이름 문자열 ${ck[1]} 을 쓴다 (전역 객체·함수 생성자로 가는 우회)`);
    }
    for (const spec of importsOf(src)) {
      const why = violation(f, spec);
      if (why) errs.push(`${f} → ${spec}: ${why}`);
    }
  }
  for (const f of files("engine")) if (!layerOf(f) && !f.startsWith("engine/modules/")) errs.push(`${f}: 엔진 파일은 engine/sim/·engine/browser/·engine/test/ 바로 아래 (기능 모듈은 engine/modules/<이름>/) 에 둔다`);
  return errs;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const errs = [...checkDeps(), ...(await moduleErrors()), ...(await gameSystemErrors())];
  for (const e of errs) console.error(e);
  if (errs.length) process.exit(1);
  console.log("의존 방향 OK");
}
