// 커뮤니티 게임 검사 (`npm run community`, check·CI 에서 실행): games/community/<id>/ (다른 사람이 PR 로 올린 게임) 가 목록에 오를 조건.
//   - game.json: 게시자(author = 올린 사람의 GitHub 아이디)와 플레이어용 태그(tags) 필수. 샘플 게임(games/sample/)은 author 를 쓰지 않는다
//   - CREDITS.md: 그림·소리·모델 파일마다 "- <경로>: <라이선스> (<출처 주소>)" 한 줄. 라이선스는 ALLOWED_LICENSES 만, 직접 만들지 않았으면 출처 주소 필수
//   - 크기: 파일 하나·폴더 전체 상한 (저장소와 배포 페이지가 무거워지지 않게)
//   - 폴더 안에 심볼릭 링크를 두지 않는다 (빌드가 폴더 밖 파일을 끌어오지 않게)
//   --base <ref>: PR 범위 검사. 새 커뮤니티 게임을 더하는 PR 은 그 게임 폴더 하나만 고친다 (엔진·검사 코드를 함께 고치면 사람이 따로 본다)
//   --login <아이디>: PR 을 연 사람. 새 게임의 author 가 그 아이디여야 한다 (자동 머지 조건은 tools/community-merge.ts)
// 빌드·빈 화면·봇 플레이·결정론은 다른 검사(test·sim·build·smoke·thumbs)가 샘플과 똑같이 본다. 코드 제한은 tools/deps.ts, 페이지 보안 정책은 tools/csp.ts.
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { gameFolders } from "../engine/test/game-dirs.ts";
import { AUDIO_DIR, COMPONENTS_FILE, GEN_FILE, IMAGES_DIR, MODELS_DIR, SYSTEMS_FILE } from "./assemble.ts";
import { COMMUNITY_CREDITS } from "./layout.ts";

/** CREDITS.md 에 쓸 수 있는 라이선스 (사이트에 공개 배포할 수 있고 저장소 MIT 와 함께 둘 수 있는 것). "직접 만듦" 은 만든 사람이 MIT 로 내놓는다는 뜻 */
export const ALLOWED_LICENSES = ["직접 만듦", "CC0", "CC-BY 3.0", "CC-BY 4.0", "CC-BY-SA 3.0", "CC-BY-SA 4.0", "OFL", "MIT"];
/** 파일 하나 상한 (바이트) */
export const MAX_FILE_BYTES = 5 * 1024 * 1024;
/** 게임 폴더 전체 상한 (생성물 제외, 바이트) */
export const MAX_GAME_BYTES = 20 * 1024 * 1024;
const GENERATED = [GEN_FILE, COMPONENTS_FILE, SYSTEMS_FILE];
/** GitHub 아이디 모양 (글자·숫자·하이픈, 하이픈으로 시작·끝나거나 두 번 잇지 않음, 39자까지) */
export const GITHUB_LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;
const MB = (n: number) => `${(n / 1024 / 1024).toFixed(1)}MB`;

/** 출처를 적어야 하는 파일 (게임 폴더 기준 경로): 그림·소리·모델·썸네일. Aseprite 의 images/*.json 은 같은 이름 png 에 딸린 데이터라 png 만 */
export function assetFiles(dir: string): string[] {
  const list = (sub: string) => (existsSync(join(dir, sub)) ? readdirSync(join(dir, sub)).sort().map((f) => `${sub}/${f}`) : []);
  return [...list(IMAGES_DIR).filter((f) => f.endsWith(".png")), ...list(AUDIO_DIR), ...list(MODELS_DIR), ...(existsSync(join(dir, "thumbnail.png")) ? ["thumbnail.png"] : [])];
}

/** CREDITS.md 의 문제들. assets: 출처를 적어야 하는 파일 */
export function creditsErrors(where: string, text: string, assets: string[]): string[] {
  const errs: string[] = [];
  const lines = new Map<string, string>();
  for (const m of text.matchAll(/^- ([^\s:]+)\s*:\s*(.+)$/gm)) lines.set(m[1], m[2].trim());
  for (const a of assets) {
    const v = lines.get(a);
    if (v === undefined) {
      errs.push(`${where}: ${a} 의 출처 줄이 없다 ("- ${a}: <라이선스> (<출처 주소>)", 라이선스: ${ALLOWED_LICENSES.join("·")})`);
      continue;
    }
    const license = ALLOWED_LICENSES.find((l) => v === l || v.startsWith(`${l} `) || v.startsWith(`${l}(`));
    if (!license) errs.push(`${where}: ${a}: 라이선스 "${v}" 는 쓸 수 없다 (가능: ${ALLOWED_LICENSES.join("·")})`);
    else if (license !== "직접 만듦" && !/https?:\/\/\S+/.test(v)) errs.push(`${where}: ${a}: 직접 만들지 않은 에셋은 출처 주소(https://…)를 적는다`);
  }
  for (const k of lines.keys()) if (!assets.includes(k)) errs.push(`${where}: ${k} 는 게임 폴더에 없는 파일이다 (지운 에셋의 줄은 지운다)`);
  return errs;
}

function bytes(dir: string): { total: number; big: string[]; links: string[] } {
  let total = 0;
  const big: string[] = [];
  const links: string[] = [];
  const walk = (d: string) => {
    for (const f of readdirSync(d)) {
      const p = join(d, f);
      if (lstatSync(p).isSymbolicLink()) links.push(p.replaceAll("\\", "/"));
      else if (statSync(p).isDirectory()) walk(p);
      else if (!GENERATED.includes(f)) {
        const n = statSync(p).size;
        total += n;
        if (n > MAX_FILE_BYTES) big.push(`${p.replaceAll("\\", "/")} (${MB(n)})`);
      }
    }
  };
  walk(dir);
  return { total, big, links };
}

/** 저장소의 모든 커뮤니티 게임 검사 (+ 샘플·로컬 전용 게임이 author 를 쓰지 않는지) */
export function communityErrors(base = "."): string[] {
  const errs: string[] = [];
  for (const g of gameFolders(base)) {
    const where = `${g.root}/${g.id}`;
    let def: { author?: unknown; tags?: unknown };
    try {
      def = JSON.parse(readFileSync(join(g.dir, "game.json"), "utf8")) as typeof def;
    } catch {
      continue; // JSON 오류는 layout·assemble 이 알린다
    }
    if (g.root !== "games/community") {
      // 샘플(games/sample/)과 로컬 전용(games/local/)은 커뮤니티 규칙 대상이 아니다
      if (def.author !== undefined) errs.push(`${where}/game.json: author 는 커뮤니티 게임(games/community/)만 쓴다`);
      continue;
    }
    if (typeof def.author !== "string" || !GITHUB_LOGIN.test(def.author)) errs.push(`${where}/game.json: 게시자 "author" 에 올리는 사람의 GitHub 아이디를 쓴다 (지금 ${JSON.stringify(def.author ?? null)})`);
    if (!Array.isArray(def.tags) || def.tags.length === 0) errs.push(`${where}/game.json: 플레이어용 태그 "tags" 가 필요하다 (engine/sim/game-tags.ts 어휘)`);
    const credits = join(g.dir, COMMUNITY_CREDITS);
    if (existsSync(credits)) errs.push(...creditsErrors(`${where}/${COMMUNITY_CREDITS}`, readFileSync(credits, "utf8"), assetFiles(g.dir)));
    const { total, big, links } = bytes(g.dir);
    for (const b of big) errs.push(`${b}: 파일 하나는 ${MB(MAX_FILE_BYTES)} 까지`);
    for (const l of links) errs.push(`${l}: 심볼릭 링크는 둘 수 없다 (파일을 그대로 넣는다)`);
    if (total > MAX_GAME_BYTES) errs.push(`${where}: 게임 폴더가 ${MB(total)} (최대 ${MB(MAX_GAME_BYTES)})`);
  }
  return errs;
}

/** PR 범위: changed = 바뀐 파일, added = 이 PR 이 새로 만든 커뮤니티 게임 id. 새 게임을 더하는 PR 은 그 폴더 하나만 고친다.
 *  login·author 를 주면 (PR 을 연 사람, 새 게임의 game.json author) 둘이 같아야 한다 */
export function scopeErrors(changed: string[], added: string[], login?: string, author?: unknown): string[] {
  if (added.length === 0) return [];
  if (added.length > 1) return [`새 커뮤니티 게임은 PR 하나에 하나씩 올린다 (지금 ${added.join(", ")})`];
  const errs: string[] = [];
  const outside = changed.filter((f) => !f.startsWith(`games/community/${added[0]}/`));
  if (outside.length) errs.push(`새 커뮤니티 게임 PR 은 games/community/${added[0]}/ 만 고친다. 밖의 파일: ${outside.join(", ")} (엔진·검사·다른 게임 변경은 따로 PR 을 연다)`);
  if (login !== undefined && (typeof author !== "string" || author.toLowerCase() !== login.toLowerCase())) errs.push(`games/community/${added[0]}/game.json: author 는 PR 을 연 사람의 GitHub 아이디 "${login}" 로 쓴다 (지금 ${JSON.stringify(author ?? null)})`);
  return errs;
}

const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" }).split("\n").filter(Boolean);

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { base: { type: "string" }, login: { type: "string" } } });
  const errs = communityErrors();
  if (values.base) {
    const changed = git("diff", "--name-only", values.base, "HEAD");
    const before = new Set(git("ls-tree", "--name-only", values.base, "games/community/").map((p) => p.replace(/^games\/community\//, "")));
    const added = gameFolders(".", ["games/community"]).map((g) => g.id).filter((id) => !before.has(id));
    let author: unknown;
    try {
      if (added.length === 1) author = (JSON.parse(readFileSync(`games/community/${added[0]}/game.json`, "utf8")) as { author?: unknown }).author;
    } catch {
      /* JSON 오류는 layout·assemble 이 알린다 */
    }
    errs.push(...scopeErrors(changed, added, values.login || undefined, author));
  }
  if (errs.length) {
    console.error(`커뮤니티 게임 검사 오류 ${errs.length}개 (CONTRIBUTING.md):\n` + errs.map((e) => `  - ${e}`).join("\n"));
    process.exit(1);
  }
  console.log(`커뮤니티 게임 검사 OK (${gameFolders(".", ["games/community"]).length}개)`);
}
