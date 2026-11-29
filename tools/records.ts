// 수집된 사람 플레이 기록을 내려받는다 (`npm run records:get -- <game>`). 빌드(커밋)별 리플레이 파일 tmp/records/<game>-<build>.json 로 쓴다.
// 재현: 그 커밋을 받아 `npm run sim -- <game> --replay tmp/records/<game>-<build>.json`. 환경 변수 ARONA_RECORDS_URL(수집 서버 주소)·ARONA_RECORDS_TOKEN(읽기 토큰)이 필요하다.
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { PlayLog, PlayRound } from "../engine/sim/playlog.ts";

/** 받은 판들을 빌드별 리플레이 파일(PlayLog)로 나눈다 (받은 순서 유지) */
export function logsByBuild(game: string, rounds: readonly PlayRound[]): Record<string, PlayLog> {
  const logs: Record<string, PlayLog> = {};
  for (const round of rounds) (logs[round.build] ??= { game, rounds: [] }).rounds.push(round);
  return logs;
}

/** 서버가 내주는 쪽을 끝까지 받는다 */
export async function fetchRounds(url: string, token: string, game: string, get: typeof fetch = fetch): Promise<PlayRound[]> {
  const rounds: PlayRound[] = [];
  for (let after: number | undefined = 0; after !== undefined; ) {
    const res = await get(`${url}?game=${encodeURIComponent(game)}&after=${after}`, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) throw new Error(`수집 서버 응답 ${res.status}`);
    const page = (await res.json()) as { records: { round: PlayRound }[]; next?: number };
    rounds.push(...page.records.map((r) => r.round));
    after = page.next;
  }
  return rounds;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const game = process.argv[2];
  const url = process.env.ARONA_RECORDS_URL, token = process.env.ARONA_RECORDS_TOKEN;
  if (!game || !url || !token) {
    console.error("사용법: ARONA_RECORDS_URL=<수집 서버> ARONA_RECORDS_TOKEN=<읽기 토큰> npm run records:get -- <game>");
    process.exit(1);
  }
  const logs = logsByBuild(game, await fetchRounds(url, token, game));
  mkdirSync("tmp/records", { recursive: true });
  for (const [build, log] of Object.entries(logs)) {
    const file = `tmp/records/${game}-${build}.json`;
    writeFileSync(file, JSON.stringify(log));
    console.log(`${file} (${log.rounds.length}판)`);
  }
  if (!Object.keys(logs).length) console.log("기록 없음");
}
