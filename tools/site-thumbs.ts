// 배포 빌드에 썸네일 넣기 (`node tools/site-thumbs.ts <받은 썸네일 폴더> <dist>`, CI site): 썸네일은 게임 코드를 실행하는 검사 단계(check)가 찍어 넘긴 파일이라
// 데이터로만 다룬다. 빌드한 게임(<dist>/<id>.html)의 <id>.png 이고, PNG 머리말로 시작하며, 크기 상한 안인 것만 <dist>/thumbs/ 에 복사한다. 나머지는 버리고 알린다.
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { MAX_FILE_BYTES } from "./community.ts";

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** 받은 썸네일 파일 이름마다 넣을지: 문제가 없으면 undefined, 있으면 까닭 */
export function thumbProblem(name: string, dist: string, file: string): string | undefined {
  const m = /^([a-z0-9][a-z0-9-]*)\.png$/.exec(name);
  if (!m || m[1] === "index") return "게임 썸네일 이름(<id>.png)이 아니다";
  if (!existsSync(join(dist, `${m[1]}.html`))) return "빌드한 게임이 아니다";
  const st = statSync(file);
  if (!st.isFile() || st.size > MAX_FILE_BYTES) return "파일이 아니거나 너무 크다";
  if (!readFileSync(file).subarray(0, PNG.length).equals(PNG)) return "PNG 가 아니다";
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [from, dist] = process.argv.slice(2);
  mkdirSync(join(dist, "thumbs"), { recursive: true });
  let n = 0;
  for (const name of existsSync(from) ? readdirSync(from).sort() : []) {
    const problem = thumbProblem(name, dist, join(from, name));
    if (problem) {
      console.warn(`썸네일 ${name} 버림: ${problem}`);
      continue;
    }
    copyFileSync(join(from, name), join(dist, "thumbs", name));
    n++;
  }
  console.log(`${dist}/thumbs/ 썸네일 ${n}개`);
}
