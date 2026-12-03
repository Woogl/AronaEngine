// 썸네일 = 게임 목록 카드·링크 미리보기 그림. game.json thumbnail 을 안 쓰면 게임 첫 화면(리셋 직후, 0틱)을 찍는다.
// 직접 이미지가 아니면 찍을 프레임까지의 입력을 헤드리스로 만들고, 브라우저(tools/thumbnails.ts)가 같은 입력을 재생해 캡처한다.
// 브라우저 결정론 확인(replayPlans)은 썸네일과 따로, 봇마다 긴 플레이를 Node·Chromium·Firefox 에서 재생해 해시를 맞춘다.
import { runHeadless, type Policy } from "./headless.ts";
import type { GameDef, SystemRegistry } from "./types.ts";

export interface ThumbnailPlan {
  bot?: string; // 첫 화면이면 없음
  seed: number;
  inputs: string[][]; // 캡처 프레임까지 틱별 입력 (첫 화면이면 [])
  hash: string; // 그 프레임의 상태 해시 (브라우저 재생과 비교)
}

/** 브라우저 결정론 확인용 재생: 봇이 seed 로 플레이한 입력과 끝 해시 */
export type ReplayPlan = Required<ThumbnailPlan>;

/** 브라우저 결정론 확인에 봇마다 돌리는 최대 시간(초). 판이 먼저 끝나면 거기까지 */
export const REPLAY_SECONDS = 40;

/** 봇 플레이 캡처인가 (bot·seed·seconds 중 하나라도 쓰면) */
const isCapture = (def: GameDef) => !!def.thumbnail && (def.thumbnail.bot !== undefined || def.thumbnail.seed !== undefined || def.thumbnail.seconds !== undefined);

/** 캡처·기록에 쓸 봇: thumbnail.bot, 없으면 idle 이 아닌 마지막 봇 (bots.ts 는 약한 봇 → 숙련 봇 순으로 쓴다) */
export function thumbnailBot(def: GameDef, bots: Record<string, Policy>): string | undefined {
  return def.thumbnail?.bot ?? Object.keys(bots).filter((b) => b !== "idle").at(-1) ?? Object.keys(bots).at(-1);
}

/** 썸네일 정의 검사. 에러 문자열 배열 (없으면 []) */
export function thumbnailErrors(def: GameDef, bots: Record<string, Policy>): string[] {
  const t = def.thumbnail;
  if (t === undefined) return [];
  if (!t || typeof t !== "object" || Array.isArray(t)) return ['thumbnail: 객체 필요 (첫 화면이면 thumbnail 을 빼고, 직접 이미지면 { "image": "thumbnail.png" })'];
  const errs: string[] = [];
  if (t.image !== undefined) {
    if (t.image !== "thumbnail.png") errs.push(`thumbnail.image: "thumbnail.png" 만 가능 (games/<분류>/${def.id}/thumbnail.png)`);
    if (isCapture(def)) errs.push("thumbnail: image 와 캡처 필드(bot/seed/seconds)는 함께 쓸 수 없음");
    return errs;
  }
  if (!isCapture(def)) return ["thumbnail: 비어 있음 (첫 화면이면 thumbnail 을 뺀다)"];
  const bot = thumbnailBot(def, bots);
  if (!bot) errs.push("thumbnail: 캡처할 봇이 없음 (bots.ts 에 봇 필요)");
  else if (!bots[bot]) errs.push(`thumbnail.bot: 없는 봇 "${bot}" (가능: ${Object.keys(bots).join(", ")})`);
  if (t.seed !== undefined && !Number.isInteger(t.seed)) errs.push("thumbnail.seed: 정수 필요");
  if (t.seconds !== undefined && !(Math.round(t.seconds * def.tickRate) >= 1)) errs.push("thumbnail.seconds: 1틱 이상 필요");
  return errs;
}

/** 캡처 계획. thumbnail 이 없으면 첫 화면(시드 1, 0틱).
 *  봇 캡처는 seconds(기본 3초) 전에 판이 끝나면 끝나기 직전 프레임을 쓴다 (결과 화면보다 플레이 장면이 낫다) */
export function thumbnailPlan(def: GameDef, systems: SystemRegistry, bots: Record<string, Policy>): ThumbnailPlan {
  const errs = thumbnailErrors(def, bots);
  if (errs.length) throw new Error(errs.join("\n"));
  if (def.thumbnail?.image) throw new Error("thumbnail.image 가 있으면 캡처하지 않는다");
  const seed = def.thumbnail?.seed ?? 1;
  if (!isCapture(def)) return { seed, inputs: [], hash: runHeadless(def, systems, { seed, maxTicks: 0 }).hash };
  const bot = thumbnailBot(def, bots)!;
  const maxTicks = Math.round((def.thumbnail!.seconds ?? 3) * def.tickRate);
  const full = runHeadless(def, systems, { seed, maxTicks, policy: bots[bot] });
  const inputs = full.status === "playing" && full.ticks >= maxTicks ? full.replay.inputs : full.replay.inputs.slice(0, -1);
  const r = runHeadless(def, systems, { seed, maxTicks: inputs.length, inputs });
  return { bot, seed, inputs, hash: r.hash };
}

/** 브라우저 결정론 확인 계획: bots.ts 의 봇마다 시드 1 로 REPLAY_SECONDS 초(판이 끝나면 거기까지) 플레이한 입력과 끝 해시 */
export function replayPlans(def: GameDef, systems: SystemRegistry, bots: Record<string, Policy>): ReplayPlan[] {
  const seed = 1;
  return Object.entries(bots).map(([bot, policy]) => {
    const r = runHeadless(def, systems, { seed, maxTicks: Math.round(REPLAY_SECONDS * def.tickRate), policy });
    return { bot, seed, inputs: r.replay.inputs, hash: r.hash };
  });
}
