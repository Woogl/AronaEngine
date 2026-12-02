// 게임 폴더 구조 검사기 (`npm run layout`, CI 에서 실행): games/sample/<id>/ (샘플)·games/community/<id>/ (커뮤니티 게임, 출처 표기 CREDITS.md 가 더 필수). 규칙은 docs/reference/game-folder.md.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { GAME_ROOTS } from "../engine/test/game-dirs.ts";
import { fileURLToPath } from "node:url";
import { AUDIO_DIR, AUDIO_EXTS, COMPONENTS_FILE, GEN_FILE, SYSTEMS_FILE, IMAGES_DIR, MAPS_DIR, MODELS_DIR, MODEL_EXTS, PART_DIRS, PART_NAME } from "./assemble.ts";

/** 게임 폴더 id: 소문자·숫자·- (npm run new 도 같은 규칙) */
export const GAME_ID = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** 커뮤니티 게임 폴더에만 있는 필수 파일: 에셋마다 출처·라이선스 (만든 사람은 game.json author. 샘플은 저장소의 docs/credits.md 에 적는다) */
export const COMMUNITY_CREDITS = "CREDITS.md";
export const requiredFiles = (id: string, community = false) => ["game.json", "index.ts", "main.ts", "bots.ts", `${id}.test.ts`, ...(community ? [COMMUNITY_CREDITS] : [])];
/** 게임 id 로 쓸 수 없는 이름 (배포 사이트의 다른 파일 dist/<이름>.html·폴더와 겹친다) */
export const RESERVED_IDS = ["index", "docs", "thumbs", "llms", "records", "dev"];
<<<<<<< HEAD
/** 게임 코드를 나눈 파일 <이름>.ts (소문자·숫자·_). 게임 전용 시스템 목록은 systems.ts 의 systems 하나로 모으고, 나머지 파일은 거기서 import 한다 */
export const CODE_FILE = /^[a-z0-9_]+\.ts$/;
export const optionalFiles = ["systems.ts", "thumbnail.png", GEN_FILE, COMPONENTS_FILE, SYSTEMS_FILE]; // thumbnail.png 는 game.json 에 thumbnail.image 로 선언했을 때만. game.gen.json 은 조립 생성물
=======
export const optionalFiles = ["systems.ts", "thumbnail.png", GEN_FILE, COMPONENTS_FILE, SYSTEMS_FILE]; // thumbnail.png 는 game.json 에 thumbnail.image 로 선언했을 때만. game.gen.json 은 조립 생성물
>>>>>>> 4b28f77f (게임이 직접 그리는 view.ts (GameView): 씬 층마다 State 를 읽어 back·front·screen 그리기 명령)
/** 항목별 파일 폴더 (prefabs/ 등)와 Tiled 맵 폴더 maps/ 는 안에 <이름>.json 만, 가져온 그림 폴더 images/ 는 <이름>.png 와 Aseprite 의 <이름>.json 만, 가져온 모델 폴더 models/ 는 glTF 파일만, 오디오 폴더 audio/ 는 <이름>.ogg·mp3·wav 만 (npm run assemble 도 검사) */
export const optionalDirs: readonly string[] = [...PART_DIRS, MAPS_DIR, IMAGES_DIR, MODELS_DIR, AUDIO_DIR];

/** 규칙 위반 목록을 돌려준다 (없으면 []). */
/** gamesDir 아래 게임 폴더들의 구조. community: 커뮤니티 게임 폴더(games/community/)라 CREDITS.md 가 더 필수 */
export function checkLayout(gamesDir = "games/sample", community = false): string[] {
  const errs: string[] = [];
  if (!existsSync(gamesDir)) return [`${gamesDir}/ 폴더가 없음`];
  for (const id of readdirSync(gamesDir).sort()) {
    const dir = join(gamesDir, id);
    if (!statSync(dir).isDirectory()) {
      errs.push(`${gamesDir}/${id}: ${gamesDir}/ 에는 게임 폴더만 둔다`);
      continue;
    }
    if (!GAME_ID.test(id)) errs.push(`${gamesDir}/${id}: 게임 id 는 소문자·숫자·'-' 만 쓴다`);
    if (RESERVED_IDS.includes(id)) errs.push(`${gamesDir}/${id}: "${id}" 는 배포 사이트가 쓰는 이름이라 게임 id 로 못 쓴다`);
    const required = requiredFiles(id, community);
    const present = readdirSync(dir);
    for (const f of required) if (!present.includes(f)) errs.push(`${gamesDir}/${id}/${f}: 필수 파일이 없음`);
    for (const f of present) {
      if (required.includes(f) || optionalFiles.includes(f) || (CODE_FILE.test(f) && statSync(join(dir, f)).isFile())) continue;
      if (optionalDirs.includes(f) && statSync(join(dir, f)).isDirectory()) {
        const exts: readonly string[] = f === IMAGES_DIR ? [".png", ".json"] : f === MODELS_DIR ? MODEL_EXTS : f === AUDIO_DIR ? AUDIO_EXTS : [".json"];
        for (const x of readdirSync(join(dir, f))) {
          const ext = exts.find((e) => x.endsWith(e));
          if (!ext || !PART_NAME.test(x.slice(0, -ext.length)) || !statSync(join(dir, f, x)).isFile())
            errs.push(`${gamesDir}/${id}/${f}/${x}: ${f}/ 에는 ${exts.map((e) => `<이름>${e}`).join("·")} 파일만 둔다 (이름은 소문자·숫자·_)`);
        }
        continue;
      }
      const kind = statSync(join(dir, f)).isDirectory() ? "폴더" : "파일";
      errs.push(`${gamesDir}/${id}/${f}: 모르는 ${kind} (허용: ${[...required, ...optionalFiles, "<이름>.ts", ...optionalDirs.map((d) => d + "/")].join(", ")})`);
    }
    if (present.includes("game.json")) {
      try {
        const def = JSON.parse(readFileSync(join(dir, "game.json"), "utf8")) as { id?: unknown; thumbnail?: { image?: unknown } };
        if (def.id !== id) errs.push(`${gamesDir}/${id}/game.json: "id" 는 폴더 이름 "${id}" 와 같아야 함 (현재 ${JSON.stringify(def.id)})`);
        const declared = def.thumbnail?.image === "thumbnail.png";
        const hasFile = present.includes("thumbnail.png");
        if (declared && !hasFile) errs.push(`${gamesDir}/${id}/thumbnail.png: game.json 에 thumbnail.image 로 선언했지만 파일이 없음`);
        if (!declared && hasFile) errs.push(`${gamesDir}/${id}/thumbnail.png: 쓰려면 game.json 에 "thumbnail": { "image": "thumbnail.png" } 선언 (아니면 첫 화면을 자동으로 찍으니 지운다)`);
      } catch (e) {
        errs.push(`${gamesDir}/${id}/game.json: JSON 파싱 실패 (${(e as Error).message})`);
      }
    }
  }
  return errs;
}

/** 저장소의 모든 게임 폴더 (games/sample·community·local) 구조 + 분류 폴더 사이 id 겹침 (같은 id 면 dist/<id>.html·댓글 토론이 겹친다). games/ 바로 아래에는 분류 폴더만 둔다 */
export function checkAllLayouts(base = "."): string[] {
  const kinds = GAME_ROOTS.map((r) => r.slice("games/".length));
  const stray = existsSync(join(base, "games")) ? readdirSync(join(base, "games")).filter((k) => !kinds.includes(k)) : [];
  const roots = GAME_ROOTS.filter((r) => r === GAME_ROOTS[0] || existsSync(join(base, r)));
  const errs = [
    ...stray.map((k) => `games/${k}: games/ 에는 분류 폴더(${kinds.join("·")})만 둔다. 게임은 games/<분류>/<id>/`),
    ...roots.flatMap((r) => checkLayout(join(base, r), r === "games/community")),
  ];
  const seen = new Map<string, string>();
  for (const r of roots)
    for (const id of existsSync(join(base, r)) ? readdirSync(join(base, r)) : []) {
      const prev = seen.get(id);
      if (prev) errs.push(`${r}/${id}: ${prev}/${id} 와 id 가 겹친다 (다른 id 를 쓴다)`);
      else seen.set(id, r);
    }
  return errs;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const errs = process.argv[2] ? checkLayout(process.argv[2], process.argv[2].replaceAll("\\", "/").replace(/\/$/, "") === "games/community") : checkAllLayouts();
  if (errs.length) {
    console.error(`게임 폴더 구조 오류 ${errs.length}개:\n` + errs.map((e) => `  - ${e}`).join("\n"));
    process.exit(1);
  }
  const count = (process.argv[2] ? [process.argv[2]] : GAME_ROOTS.filter((r) => existsSync(r))).map((r) => readdirSync(r).length).reduce((a, b) => a + b, 0);
  console.log(`게임 폴더 구조 OK (${count}개)`);
}
