// 스크린샷 회귀 비교 (`npm run shots:diff`): 이번 스크린샷(dist 의 스모크·썸네일 PNG)을 main 의 마지막 것과 견줘 달라진 화면을 보고한다. 보고만 하고 막지 않는다 (늘 종료 코드 0).
//   node tools/shots-diff.ts [--base <폴더>] [--download]   (--download: main 의 마지막 성공 CI 가 올린 smoke-screenshots 를 gh 로 --base 폴더에 받는다)
//   보고는 표준 출력과 GitHub Actions 요약(GITHUB_STEP_SUMMARY)에 쓴다. 터치 스크린샷(*-touch.png)은 실시간 조작 중에 찍혀 매번 달라 비교하지 않는다.
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { decodePng, type Rgba } from "./gif.ts";

/** 채널 값이 이보다 크게 다르면 다른 픽셀 (압축·섞기 오차는 넘긴다) */
export const CHANNEL_TOLERANCE = 8;
/** 다른 픽셀이 이 개수 이상이면 바뀐 화면으로 보고한다 (HUD 숫자 하나·작은 스프라이트 하나도 잡는다) */
export const CHANGED_PIXELS = 50;

export type ShotDiff =
  | { kind: "same" }
  | { kind: "changed"; ratio: number; box: { x: number; y: number; w: number; h: number } }
  | { kind: "resized"; from: string; to: string };

/** 두 그림에서 다른 픽셀의 비율과 그 픽셀들을 감싸는 사각형 */
export function diffShots(base: Rgba, next: Rgba): ShotDiff {
  if (base.width !== next.width || base.height !== next.height) return { kind: "resized", from: `${base.width}×${base.height}`, to: `${next.width}×${next.height}` };
  let n = 0, x0 = next.width, y0 = next.height, x1 = -1, y1 = -1;
  for (let i = 0, p = 0; i < next.data.length; i += 4, p++) {
    const d = Math.max(Math.abs(base.data[i] - next.data[i]), Math.abs(base.data[i + 1] - next.data[i + 1]), Math.abs(base.data[i + 2] - next.data[i + 2]));
    if (d <= CHANNEL_TOLERANCE) continue;
    const x = p % next.width, y = (p - x) / next.width;
    n++;
    (x0 = Math.min(x0, x)), (y0 = Math.min(y0, y)), (x1 = Math.max(x1, x)), (y1 = Math.max(y1, y));
  }
  return n >= CHANGED_PIXELS ? { kind: "changed", ratio: n / (next.width * next.height), box: { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 } } : { kind: "same" };
}

/** 비교할 스크린샷 (폴더 기준 경로): 스모크 화면과 썸네일 */
export function shotFiles(dir: string): string[] {
  const list = (sub: string, keep: (f: string) => boolean) => (existsSync(join(dir, sub)) ? readdirSync(join(dir, sub)).filter(keep).map((f) => join(sub, f).replaceAll("\\", "/")) : []);
  return [...list("", (f) => f.endsWith("-smoke.png")), ...list("thumbs", (f) => f.endsWith(".png"))].sort();
}

/** 보고서(마크다운) 줄들. base 가 없으면 견줄 것이 없다는 한 줄 */
export function shotsReport(baseDir: string, nextDir: string): string[] {
  const base = shotFiles(baseDir), next = shotFiles(nextDir);
  if (!base.length) return ["견줄 main 스크린샷이 없다."];
  const lines: string[] = [];
  for (const f of next) {
    if (!base.includes(f)) lines.push(`- \`${f}\` 새로 생김`);
    else {
      let d: ShotDiff;
      try {
        d = diffShots(decodePng(readFileSync(join(baseDir, f))), decodePng(readFileSync(join(nextDir, f))));
      } catch (e) {
        lines.push(`- \`${f}\` 비교하지 못함: ${String(e)}`); // 이 파일만 건너뛰고 나머지는 견준다
        continue;
      }
      if (d.kind === "changed") lines.push(`- \`${f}\` 바뀜: 픽셀 ${(d.ratio * 100).toFixed(1)}%, 바뀐 영역 x ${d.box.x} y ${d.box.y} 크기 ${d.box.w}×${d.box.h}`);
      if (d.kind === "resized") lines.push(`- \`${f}\` 크기 바뀜: ${d.from} → ${d.to}`);
    }
  }
  for (const f of base) if (!next.includes(f)) lines.push(`- \`${f}\` 없어짐`);
  return lines.length ? [`main 과 달라진 스크린샷 ${lines.length}개 (전체 ${next.length}개). 의도한 변화인지 아티팩트 smoke-screenshots 에서 눈으로 확인한다:`, ...lines] : [`스크린샷 ${next.length}개 모두 main 과 같다.`];
}

/** main 의 마지막 성공 CI 실행이 올린 스크린샷을 받는다. 못 받으면 이유 */
function downloadBase(dir: string): string | undefined {
  try {
    const gh = (...args: string[]) => execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
    const run = gh("run", "list", "--workflow", "ci.yml", "--branch", "main", "--event", "push", "--status", "success", "--limit", "1", "--json", "databaseId", "--jq", ".[0].databaseId");
    if (!run) return "main 에 성공한 CI 실행이 없다";
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    gh("run", "download", run, "--name", "smoke-screenshots", "--dir", dir);
  } catch (e) {
    return String(e instanceof Error ? e.message : e).split("\n")[0];
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { base: { type: "string", default: "dist/shots-base" }, download: { type: "boolean", default: false } } });
  let lines: string[];
  try {
    const why = values.download ? downloadBase(values.base) : undefined;
    lines = why ? [`main 스크린샷을 받지 못했다: ${why}`] : shotsReport(values.base, "dist");
  } catch (e) {
    lines = [`비교하지 못했다: ${String(e)}`]; // 보고용 도구라 CI 를 막지 않는다
  }
  const text = ["## 스크린샷 회귀 비교", "", ...lines, ""].join("\n");
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
}
