// 새 게임 만들기 (`npm run new -- <id> [--title "제목"] [--community --author <GitHub 아이디>]`): 바로 `npm run check` 를 통과하는 빈 템플릿 게임 폴더를 만든다.
//   - --community: 샘플(games/sample/) 대신 커뮤니티 게임(games/community/<id>/, CONTRIBUTING.md)으로 만든다. game.json author 와 출처 표기 CREDITS.md 가 함께 생긴다
//   - 타이틀 씬 + 움직이는 자리표시 플레이어, 교체용 자리표시 그림·소리. 다른 게임을 복사하지 않고, 필요한 기능 모듈은 game.json systems 의 use 로 켠다
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import { SCHEMA_VERSION } from "../engine/sim/migrate.ts";
import { assembleAll } from "./assemble.ts";
import { formatJson } from "./format.ts";
import { COMMUNITY_CREDITS, GAME_ID } from "./layout.ts";
import { gameFolder } from "../engine/test/game-dirs.ts";
import { GITHUB_LOGIN } from "./community.ts";

/** 커뮤니티 게임으로 만들 때: 게시자 = 올리는 사람의 GitHub 아이디 (game.json author) */
export interface CommunityOpts {
  author: string;
}

/** 빈 템플릿: 게임이 check·smoke 를 통과하는 데 필요한 것만. 그림·소리는 눈에 띄는 자리표시라 바꿔야 한다 */
function templateFiles(id: string, title: string, community?: CommunityOpts): Record<string, string> {
  const json = (v: unknown) => formatJson(v);
  const part = (dir: string) => `../../../../schema/parts/${dir}.schema.json`;
  return {
    "game.json": json({
      $schema: "../../../schema/game.schema.json",
      schemaVersion: SCHEMA_VERSION,
      id,
      title,
      description: `${title}: 빈 템플릿에서 시작한 새 게임 (설명을 고친다)`,
      ...(community ? { author: community.author } : {}),
      tags: ["아케이드", "캐주얼", "짧은"], // 자리표시: 게임에 맞는 플레이어용 태그로 고친다 (engine/sim/game-tags.ts)
      tickRate: 60,
      world: { width: 960, height: 540, background: "#202020" },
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
      systems: [{ use: "inputMove", with: { tag: "player", speed: 360 } }, { use: "move" }, { use: "clampToWorld", with: { tag: "player" } }],
      sounds: { placeholder: { wave: "square", freq: 440, duration: 0.08, volume: 0.1 } },
      sfx: { scene: "placeholder" },
      hud: [],
    }),
    "scenes/title.json": json({
      $schema: part("scenes"),
      initial: [],
      systems: [{ use: "sceneChange", with: { action: "start", scene: "play" } }],
      hud: [
        { text: title, x: 480, y: 230, align: "center", size: 56 },
        { text: "(빈 템플릿: 그림·소리·규칙을 바꾼다)", x: 480, y: 280, align: "center", size: 18, color: "#ff00ff" },
        { text: "Space · A · 클릭으로 시작", x: 480, y: 460, align: "center", size: 22 },
      ],
    }),
    "scenes/play.json": json({ $schema: part("scenes"), initial: [{ prefab: "player", pos: { x: 480, y: 270 } }] }),
    "prefabs/player.json": json({ $schema: part("prefabs"), components: { player: {} }, collider: { w: 48, h: 48 }, sprite: "placeholder" }),
    // 자리표시 그림: "텍스처 없음" 체커 무늬 (분홍·검정). 게임 그림으로 바꾼다
    "sprites/placeholder.json": json({
      $schema: part("sprites"),
      palette: { m: "#ff00ff", k: "#000000" },
      pixels: Array.from({ length: 48 }, (_, y) => Array.from({ length: 48 }, (_, x) => (Math.floor(x / 12) + Math.floor(y / 12)) % 2 ? "k" : "m").join("")),
    }),
    "index.ts": `// 게임 모듈 진입점 (헤드리스/테스트/CLI 용). 모든 게임은 { def, systems, bots } 를 export 한다.
import json from "./game.gen.json" with { type: "json" };
import type { GameDef } from "../../../engine/sim/types.ts";
export { systems } from "./systems.gen.ts";
export { bots } from "./bots.ts";
export const def = json as GameDef;
`,
    "main.ts": `import def from "./game.gen.json" with { type: "json" };
import { boot } from "../../../engine/browser/browser.ts";
import type { GameDef } from "../../../engine/sim/types.ts";
import { systems } from "./systems.gen.ts";

boot(def as GameDef, systems);
`,
    "systems.ts": `// ${title.replace(/\s+/g, " ")} 전용 시스템 (게임 규칙). 빌트인·기능 모듈은 game.json systems 의 use 로만 켠다 (조립이 systems.gen.ts 에서 합친다).
import type { SystemRegistry } from "../../../engine/sim/types.ts";

// 게임 규칙 예시 (ctx 멤버는 schema/api.md). game.json 에 vars.score 와 overlap 이벤트를 두고
// systems 에 { "use": "collect", "with": { "on": "pickup" } } 로 켠다:
//   import { ref, system } from "../../../engine/sim/params.ts";
//   import { V, vars } from "./components.gen.ts";
//   const collect = system({ on: ref("event") }, "on 이벤트(a=플레이어, b=코인)마다 b 를 지우고 score+1", (ctx, p) => {
//     for (const { b } of ctx.events(p.on)) {
//       ctx.destroy(b);
//       vars(ctx.game)[V.score] += 1;
//     }
//   });
//   그리고 아래 systems 에 collect 를 더한다.
// 쓰는 법 (짧게):
//   - system(shape, 설명, run): shape 가 with 검증·타입·문서를 만든다. 이름 파라미터는 ref("prefab") 처럼, 이 시스템이 ctx.emit 할 이벤트는 emits() 로 받아 with 에 적는다 (그래야 E 상수가 생긴다)
//   - 이름 상수 C·F·V·E 는 components.gen.ts. 변수 vars(ctx.game)[V.x], 승패 ctx.game.status, 이번 틱 이벤트 ctx.events(E.a, …)
//   - 엔티티 순회: for (const t of ctx.tables(C.enemy)) { const c = core(t); for (let r = 0; r < t.ids.length; r++) … } (번호 t.ids[r], 숫자 필드 numCol(t, F.health.hp)). 순서가 결과를 바꾸면 번호 순 ctx.rows(...). 번호 하나는 ctx.locate(id), 읽기만 하면 ctx.get(id)
//   - ctx.spawn·destroy·addComponent·setField 는 시스템이 끝날 때 반영된다 (같은 시스템에서 지운 행은 ctx.alive 로 거른다). 실행 중에만 붙이는 컴포넌트는 tag 가 못 고르니 프리팹에 기본값으로 붙여 둔다
//   - 단계·모드(보스 단계, 순찰→추격)는 빌트인 fsm + ctx.setFsm, 단순 타이머는 countdown

export const systems: SystemRegistry = {};
`,
    "bots.ts": `// 플레이테스트 봇 (약한 봇 → 숙련 봇 순, 마지막 봇이 썸네일을 찍는다). 타이틀(플레이어가 없는 씬)에서는 start 로 시작한다. 게임 규칙을 만들면 숙련 봇으로 바꾼다.
// 봇·테스트는 State 를 entities(state)·entitiesWith(state, 이름)·has(e, 이름) (engine/sim/ecs.ts) 으로 읽는다.
import type { Policy } from "../../../engine/sim/headless.ts";

/** 시작만 누르고 아무것도 안 함 */
export const idle: Policy = (s) => (s.scene === "title" ? ["start"] : []);

/** 자리표시 봇: 2초마다 좌우를 번갈아 움직인다 */
export const wander: Policy = (s) => (s.scene === "title" ? ["start"] : Math.floor(s.tick / 120) % 2 ? ["left"] : ["right"]);

export const bots = { idle, wander };
`,
    ...(community
      ? {
          [COMMUNITY_CREDITS]: `# ${title} 에셋 출처

그림·소리·모델 파일(images/·audio/·models/·thumbnail.png)을 더하면 파일마다 한 줄씩 적는다 (CONTRIBUTING.md):
- 직접 만들었으면 \`- images/hero.png: 직접 만듦\`
- 가져왔으면 \`- audio/theme.ogg: CC0 (만든 사람, https://출처 주소)\`
`,
        }
      : {}),
    [`${id}.test.ts`]: `// 게임 계약 테스트. 게임 규칙을 만들면 이겨야 하는 조건·져야 하는 조건을 테스트로 더한다.
import assert from "node:assert/strict";
import { test } from "node:test";
import { runHeadless } from "../../../engine/sim/headless.ts";
import { gameContract } from "../../../engine/test/contract.ts";
import { has } from "../../../engine/sim/components.ts";
import { entities } from "../../../engine/sim/ecs.ts";
import { C } from "./components.gen.ts";
import * as game from "./index.ts";

const { def, systems } = game;

gameContract(game, { bot: "wander" });

test("조작: 시작 후 right 를 누르면 플레이어가 오른쪽으로 움직인다", () => {
  const inputs = [...Array(25).fill(["start"]), ...Array(30).fill(["right"])];
  const r = runHeadless(def, systems, { seed: 1, maxTicks: inputs.length, inputs });
  const p = entities(r.final).find((e) => has(e, C.player));
  assert.ok(p && p.pos.x > 480, \`위치 \${p?.pos.x}\`);
});
`,
  };
}

/** root 아래 games/sample/<id> (community 면 games/community/<id>) 에 빈 템플릿 게임을 만든다. 만든 파일 목록을 돌려준다 */
export function newGame(root: string, id: string, title?: string, community?: CommunityOpts): string[] {
  if (!GAME_ID.test(id)) throw new Error(`게임 id "${id}": 소문자·숫자·'-' 만 쓴다`);
  const taken = gameFolder(id, root);
  if (taken) throw new Error(`${taken.root}/${id} 가 이미 있다`);
  const dst = join(root, community ? "games/community" : "games/sample", id);
  if (existsSync(dst)) throw new Error(`${community ? "games/community" : "games/sample"}/${id} 폴더가 이미 있다`); // game.json 이 없는 폴더도 덮어쓰지 않는다
  const made: string[] = [];
  try {
    for (const [rel, text] of Object.entries(templateFiles(id, title ?? id, community))) {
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

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { positionals, values } = parseArgs({ allowPositionals: true, options: { title: { type: "string" }, community: { type: "boolean", default: false }, author: { type: "string" } } });
  const id = positionals[0];
  if (!id) throw new Error('사용법: npm run new -- <id> [--title "제목"] [--community --author <GitHub 아이디>]');
  if (values.community && !GITHUB_LOGIN.test(values.author?.trim() ?? "")) throw new Error("--community 는 --author <GitHub 아이디> 가 필요하다 (PR 을 여는 계정)");
  const dir = `${values.community ? "games/community" : "games/sample"}/${id}`;
  newGame(".", id, values.title, values.community ? { author: (values.author ?? "").trim() } : undefined);
  const errs = assembleAll();
  if (errs.length) {
    rmSync(dir, { recursive: true, force: true }); // 반쯤 만든 게임을 남기지 않는다
    throw new Error("조립 오류:\n" + errs.join("\n"));
  }
  console.log(`${dir} 를 빈 템플릿으로 만들었다 (자리표시 그림·소리를 바꾼다). 다음: game.json·항목 파일을 고치고 필요한 모듈을 systems.ts 에서 켠 뒤 npm run sim -- ${id}, 그다음 npm run check.`);
}
