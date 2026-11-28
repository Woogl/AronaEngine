// 새 게임 만들기 (`npm run new -- <id> [--from <샘플>] [--title "제목"]`): 바로 `npm run check` 를 통과하는 게임 폴더를 만든다.
//   - 기본: 빈 템플릿 (타이틀 씬 + 움직이는 자리표시 플레이어, 교체용 자리표시 그림·소리). 샘플의 그림·음악을 물려받지 않는다
//   - --from <샘플>: games/<샘플> 을 games/<id> 로 복사 (생성물 game.gen.json·components.gen.ts 는 빼고 다시 조립)
//   - <샘플>.test.ts → <id>.test.ts, 테스트 안 baseline("<샘플>") → baseline("<id>")
//   - game.json 의 id·title·description, 샘플에 baseline.json 기준치가 있으면 <id> 로 복사 (새 키 추가라 사람 확인이 필요 없다)
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import { assembleAll, COMPONENTS_FILE, GEN_FILE } from "./assemble.ts";
import { formatJson } from "./format.ts";
import { GAME_ID } from "./layout.ts";

/** 빈 템플릿: 게임이 check·smoke 를 통과하는 데 필요한 것만. 그림·소리는 눈에 띄는 자리표시라 바꿔야 한다 */
function templateFiles(id: string, title: string): Record<string, string> {
  const json = (v: unknown) => formatJson(v);
  const part = (dir: string) => `../../../schema/parts/${dir}.schema.json`;
  return {
    "game.json": json({
      $schema: "../../schema/game.schema.json",
      id,
      title,
      description: `${title}: 빈 템플릿에서 시작한 새 게임 (설명을 고친다)`,
      thumbnail: {},
      tickRate: 60,
      world: { width: 480, height: 640, background: "#202020" },
      actions: {
        left: { keys: ["ArrowLeft", "a"] },
        right: { keys: ["ArrowRight", "d"] },
        up: { keys: ["ArrowUp", "w"] },
        down: { keys: ["ArrowDown", "s"] },
        start: { keys: [" ", "Enter"], pad: ["A", "Start"], mouse: ["left"] },
      },
      vars: {},
      startScene: "title",
      components: { player: {} },
      initial: [],
      systems: [{ use: "controlVelocity", with: { tag: "player", speed: 240 } }, { use: "move" }, { use: "clampToWorld", with: { tag: "player" } }],
      sounds: { placeholder: { wave: "square", freq: 440, duration: 0.08, volume: 0.1 } },
      sfx: { scene: "placeholder" },
      hud: [],
    }),
    "scenes/title.json": json({
      $schema: part("scenes"),
      initial: [],
      systems: [{ use: "gotoOnAction", with: { action: "start", scene: "play" } }],
      hud: [
        { text: title, x: 240, y: 260, align: "center", size: 40 },
        { text: "(빈 템플릿: 그림·소리·규칙을 바꾼다)", x: 240, y: 300, align: "center", size: 14, color: "#ff00ff" },
        { text: "Space · A · 클릭으로 시작", x: 240, y: 540, align: "center", size: 16 },
      ],
    }),
    "scenes/play.json": json({ $schema: part("scenes"), initial: [{ prefab: "player", pos: { x: 240, y: 320 } }] }),
    "prefabs/player.json": json({ $schema: part("prefabs"), components: { player: {} }, shape: "rect", size: { x: 32, y: 32 }, sprite: "placeholder" }),
    // 자리표시 그림: "텍스처 없음" 체커 무늬 (분홍·검정). 게임 그림으로 바꾼다
    "sprites/placeholder.json": json({
      $schema: part("sprites"),
      palette: { m: "#ff00ff", k: "#000000" },
      pixels: Array.from({ length: 16 }, (_, y) => Array.from({ length: 16 }, (_, x) => ((x >> 2) + (y >> 2)) % 2 ? "k" : "m").join("")),
    }),
    "index.ts": `// 게임 모듈 진입점 (헤드리스/테스트/CLI 용). 모든 게임은 { def, systems, bots } 를 export 한다.
import json from "./game.gen.json" with { type: "json" };
import type { GameDef } from "../../engine/sim/types.ts";
export { systems } from "./systems.ts";
export { bots } from "./bots.ts";
export const def = json as GameDef;
`,
    "main.ts": `import def from "./game.gen.json" with { type: "json" };
import { boot } from "../../engine/browser/browser.ts";
import type { GameDef } from "../../engine/sim/types.ts";
import { systems } from "./systems.ts";

boot(def as GameDef, systems);
`,
    "systems.ts": `// ${title.replace(/\s+/g, " ")} 시스템 목록: 빌트인 + 쓰는 기능 모듈. 게임 전용 시스템은 여기에 system(...) 으로 더한다.
import { builtinSystems } from "../../engine/sim/systems.ts";
import * as controlVelocity from "../../modules/control-velocity/index.ts";
import type { SystemRegistry } from "../../engine/sim/types.ts";

export const systems: SystemRegistry = { ...builtinSystems, ...controlVelocity.systems };
`,
    "bots.ts": `// 플레이테스트 봇 (하한 → 상한 순). 타이틀(플레이어가 없는 씬)에서는 start 로 시작한다. 게임 규칙을 만들면 숙련 봇으로 바꾼다.
import type { Policy } from "../../engine/sim/headless.ts";

/** 시작만 누르고 아무것도 안 함 */
export const idle: Policy = (s) => (s.scene === "title" ? ["start"] : []);

/** 자리표시 봇: 2초마다 좌우를 번갈아 움직인다 */
export const wander: Policy = (s) => (s.scene === "title" ? ["start"] : Math.floor(s.tick / 120) % 2 ? ["left"] : ["right"]);

export const bots = { idle, wander };
`,
    [`${id}.test.ts`]: `// 게임 계약 테스트. 게임 규칙을 만들면 이겨야 하는 조건·져야 하는 조건을 테스트로 더한다.
import assert from "node:assert/strict";
import { test } from "node:test";
import { runHeadless } from "../../engine/sim/headless.ts";
import { gameContract } from "../../engine/test/contract.ts";
import { has } from "../../engine/sim/components.ts";
import { entities } from "../../engine/sim/ecs.ts";
import { C } from "./components.gen.ts";
import * as game from "./index.ts";

const { def, systems } = game;

gameContract(game, { bot: "wander" });

test("조작: 시작 후 right 를 누르면 플레이어가 오른쪽으로 움직인다", () => {
  const inputs = [...Array(25).fill(["start"]), ...Array(30).fill(["right"])];
  const r = runHeadless(def, systems, { seed: 1, maxTicks: inputs.length, inputs });
  const p = entities(r.final).find((e) => has(e, C.player));
  assert.ok(p && p.pos.x > 240, \`위치 \${p?.pos.x}\`);
});
`,
  };
}

/** root 아래 games/·baseline.json 에 새 게임을 만든다 (from 이 없으면 빈 템플릿). 만든 파일 목록을 돌려준다 */
export function newGame(root: string, id: string, from?: string, title?: string): string[] {
  if (!GAME_ID.test(id)) throw new Error(`게임 id "${id}": 소문자·숫자·'-' 만 쓴다`);
  const dst = join(root, "games", id);
  if (existsSync(dst)) throw new Error(`games/${id} 가 이미 있다`);
  if (from === undefined) {
    const made: string[] = [];
    try {
      for (const [rel, text] of Object.entries(templateFiles(id, title ?? id))) {
        const path = join(dst, rel);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, text);
        made.push(path);
      }
    } catch (e) {
      rmSync(dst, { recursive: true, force: true });
      throw e;
    }
    return made.map((p) => p.replaceAll("\\", "/"));
  }
  const src = join(root, "games", from);
  if (!existsSync(join(src, "game.json"))) throw new Error(`샘플 games/${from} 이 없다 (가능: ${readdirSync(join(root, "games")).join(", ")})`);
  const basePath = join(root, "baseline.json");
  const baseText = existsSync(basePath) ? readFileSync(basePath, "utf8") : undefined;
  const base = baseText ? (JSON.parse(baseText) as Record<string, unknown>) : undefined;
  if (base && Object.hasOwn(base, id)) throw new Error(`baseline.json 에 이미 "${id}" 기준치가 있다 (지운 게임의 기준치면 먼저 지운다)`);
  const made: string[] = [];
  const copy = (from: string, to: string) => {
    for (const name of readdirSync(from)) {
      if (name === GEN_FILE || name === COMPONENTS_FILE) continue;
      const a = join(from, name);
      const b = join(to, name);
      if (statSync(a).isDirectory()) {
        mkdirSync(b, { recursive: true });
        copy(a, b);
      } else {
        copyFileSync(a, b);
        made.push(b);
      }
    }
  };
  // 중간에 실패하면 만든 폴더를 지우고 baseline.json 을 되돌린다 (반쯤 만든 게임이 남지 않게)
  try {
    mkdirSync(dst, { recursive: true });
    copy(src, dst);
    // 테스트 파일 이름·기준치 이름
    const oldTest = join(dst, `${from}.test.ts`);
    const newTest = join(dst, `${id}.test.ts`);
    if (existsSync(oldTest)) {
      const text = readFileSync(oldTest, "utf8").replaceAll(`baseline("${from}")`, `baseline("${id}")`);
      rmSync(oldTest);
      writeFileSync(newTest, text);
      made.splice(made.indexOf(oldTest), 1, newTest);
    }
    const def = JSON.parse(readFileSync(join(dst, "game.json"), "utf8")) as Record<string, unknown>;
    def.id = id;
    def.title = title ?? id;
    def.description = `${String(def.title)}: games/${from} 샘플에서 시작한 새 게임 (설명을 고친다)`;
    writeFileSync(join(dst, "game.json"), formatJson(def));
    // 기준치: 샘플 값을 그대로 복사 (게임을 바꾸면 그에 맞게 고친다)
    if (base && Object.hasOwn(base, from)) {
      base[id] = structuredClone(base[from]);
      writeFileSync(basePath, formatJson(base));
    }
  } catch (e) {
    rmSync(dst, { recursive: true, force: true });
    if (baseText !== undefined) writeFileSync(basePath, baseText);
    throw e;
  }
  return made.map((p) => p.replaceAll("\\", "/"));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { positionals, values } = parseArgs({ allowPositionals: true, options: { from: { type: "string" }, title: { type: "string" } } });
  const id = positionals[0];
  if (!id) throw new Error(`사용법: npm run new -- <id> [--from <${readdirSync("games").join("|")}>] [--title "제목"]`);
  const baseBefore = readFileSync("baseline.json", "utf8");
  newGame(".", id, values.from, values.title);
  const errs = assembleAll();
  if (errs.length) {
    rmSync(join("games", id), { recursive: true, force: true }); // 반쯤 만든 게임을 남기지 않는다
    writeFileSync("baseline.json", baseBefore);
    throw new Error("조립 오류:\n" + errs.join("\n"));
  }
  console.log(`games/${id} 를 만들었다 (${values.from ? `샘플: ${values.from}` : "빈 템플릿: 자리표시 그림·소리를 바꾼다"}). 다음: game.json·항목 파일을 고치고 npm run sim -- ${id}, 그다음 npm run check.`);
}
