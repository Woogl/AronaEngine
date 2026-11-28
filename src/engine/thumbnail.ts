// 썸네일 = 게임 기본 데이터 (title·description 과 함께 game.json 필수 항목).
// 직접 이미지가 없으면 봇이 플레이한 입력을 헤드리스로 만들고, 브라우저(tools/thumbnails.ts)가 같은 입력을 재생해 캡처한다.
import { runHeadless, type Policy } from "./headless.ts";
import type { GameDef, SystemRegistry } from "./types.ts";

export interface ThumbnailPlan {
  bot: string;
  seed: number;
  inputs: string[][]; // 캡처 프레임까지 틱별 입력
  hash: string; // 그 프레임의 상태 해시 (브라우저 재생과 비교)
}

/** 캡처에 쓸 봇: thumbnail.bot, 없으면 idle 이 아닌 마지막 봇 (bots.ts 는 하한 → 상한 순으로 쓴다) */
export function thumbnailBot(def: GameDef, bots: Record<string, Policy>): string | undefined {
  return def.thumbnail?.bot ?? Object.keys(bots).filter((b) => b !== "idle").at(-1) ?? Object.keys(bots).at(-1);
}

/** 썸네일 정의 검사. 에러 문자열 배열 (없으면 []) */
export function thumbnailErrors(def: GameDef, bots: Record<string, Policy>): string[] {
  const t = def.thumbnail;
  if (!t || typeof t !== "object") return ["thumbnail: 필수 (자동 캡처면 {})"];
  const errs: string[] = [];
  if (t.image !== undefined) {
    if (t.image !== "thumbnail.png") errs.push(`thumbnail.image: "thumbnail.png" 만 가능 (games/${def.id}/thumbnail.png)`);
    if (t.bot !== undefined || t.seed !== undefined || t.seconds !== undefined) errs.push("thumbnail: image 와 캡처 필드(bot/seed/seconds)는 함께 쓸 수 없음");
    return errs;
  }
  const bot = thumbnailBot(def, bots);
  if (!bot) errs.push("thumbnail: 캡처할 봇이 없음 (bots.ts 에 봇 필요)");
  else if (!bots[bot]) errs.push(`thumbnail.bot: 없는 봇 "${bot}" (가능: ${Object.keys(bots).join(", ")})`);
  if (t.seed !== undefined && !Number.isInteger(t.seed)) errs.push("thumbnail.seed: 정수 필요");
  if (t.seconds !== undefined && !(Math.round(t.seconds * def.tickRate) >= 1)) errs.push("thumbnail.seconds: 1틱 이상 필요");
  return errs;
}

/** 자동 캡처 계획. 봇이 seconds 전에 판을 끝내면 끝나기 직전 프레임을 쓴다 (결과 화면보다 플레이 장면이 낫다) */
export function thumbnailPlan(def: GameDef, systems: SystemRegistry, bots: Record<string, Policy>): ThumbnailPlan {
  const errs = thumbnailErrors(def, bots);
  if (errs.length) throw new Error(errs.join("\n"));
  if (def.thumbnail.image) throw new Error("thumbnail.image 가 있으면 캡처하지 않는다");
  const bot = thumbnailBot(def, bots)!;
  const seed = def.thumbnail.seed ?? 1;
  const maxTicks = Math.round((def.thumbnail.seconds ?? 3) * def.tickRate);
  const full = runHeadless(def, systems, { seed, maxTicks, policy: bots[bot] });
  const inputs = full.status === "playing" && full.ticks >= maxTicks ? full.replay.inputs : full.replay.inputs.slice(0, -1);
  const r = runHeadless(def, systems, { seed, maxTicks: inputs.length, inputs });
  return { bot, seed, inputs, hash: r.hash };
}
