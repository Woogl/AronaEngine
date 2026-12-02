// 사람 플레이 기록 수집 서버 (Cloudflare Workers 무료 플랜 + D1). 게임 페이지(engine/browser/records.ts)가 동의한 사람의 판을 POST 로 보내면 저장하고,
// 읽기 토큰을 가진 `npm run records:get` 에 GET 으로 내준다. 입력 리플레이만 받는다: IP·쿠키·헤더 등 보낸 사람에 대한 것은 읽지도 저장하지도 않는다.
// 설정은 tools/records-worker.toml, 표는 tools/records-worker.sql. 배포 (사람의 Cloudflare 토큰 CLOUDFLARE_API_TOKEN 필요, 수집을 켜는 법은 docs/reference/debug-ops.md "배포"):
//   npx wrangler d1 create arona-records   (나온 id 를 tools/records-worker.toml 에)
//   npx wrangler d1 execute arona-records --remote --config tools/records-worker.toml --file tools/records-worker.sql
//   npx wrangler deploy --config tools/records-worker.toml
//   npx wrangler secret put READ_TOKEN --config tools/records-worker.toml
import { MAX_RECORD_CHARS } from "../engine/browser/records.ts";
import { asPlayLog, type PlayRound } from "../engine/sim/playlog.ts";
import { MAX_SAVE_SLOTS } from "../engine/sim/save.ts";

/** D1 에서 쓰는 부분만 적은 타입 (Cloudflare 타입 패키지를 들이지 않는다) */
export interface RecordsDb {
  prepare(sql: string): { bind(...values: (string | number)[]): { run(): Promise<unknown>; all(): Promise<{ results: Record<string, unknown>[] }> } };
}
export interface RecordsEnv {
  DB: RecordsDb;
  /** 기록을 보낼 수 있는 사이트 (예: https://woogl.github.io). 비우면 어디서든 받는다 */
  ALLOW_ORIGIN?: string;
  /** 읽기 토큰 (wrangler secret). 없으면 아무도 읽지 못한다 */
  READ_TOKEN?: string;
}

/** 한 판의 틱 수 상한 (60틱/초로 4시간 남짓). 꾸며 보낸 큰 수가 재현(`--replay`)을 멈추게 하지 못하게 */
export const MAX_RECORD_TICKS = 1_000_000;
/** 한 번에 내주는 판 수 */
export const RECORDS_PAGE = 200;

const GAME = /^[a-z0-9-]{1,40}$/;
const BUILD = /^[\w.+-]{1,64}$/; // 커밋 해시, 커밋하지 않은 변경이 있으면 끝에 + (tools/build-id.ts), 개발 서버는 dev
const ID = /^[0-9a-f-]{36}$/;
const isPlain = (v: unknown) => typeof v === "number" || typeof v === "boolean" || (typeof v === "string" && v.length <= 200);

/** 받은 본문에서 저장할 판을 꺼낸다. 아는 필드만 다시 담아 다른 값이 딸려 들어오지 않게 한다. 꼴이 다르면 undefined */
export function acceptRecord(text: string): { id: string; game: string; round: PlayRound } | undefined {
  if (text.length > MAX_RECORD_CHARS) return undefined;
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (typeof body !== "object" || body === null) return undefined;
  const { id, game, round } = body as Record<string, unknown>;
  if (typeof id !== "string" || !ID.test(id) || typeof game !== "string" || !GAME.test(game)) return undefined;
  const r = asPlayLog({ game, rounds: [round] })?.rounds[0];
  if (!r || r.start || !BUILD.test(r.build) || !Number.isInteger(r.seed) || r.hash.length > 64) return undefined;
  if (r.runs.reduce((ticks, run) => ticks + run[0], 0) > MAX_RECORD_TICKS) return undefined;
  const plainVars = (v: unknown) => typeof v === "object" && v !== null && !Array.isArray(v) && Object.values(v).every(isPlain);
  if (r.saved !== undefined && !plainVars(r.saved)) return undefined;
  if (r.slots !== undefined && !(r.slots.length <= MAX_SAVE_SLOTS && r.slots.every((v) => v === null || plainVars(v)))) return undefined;
  return { id, game, round: { build: r.build, seed: r.seed, ...(r.saved ? { saved: r.saved } : {}), ...(r.slots ? { slots: r.slots } : {}), runs: r.runs, hash: r.hash } };
}

/** 길이가 같을 때 걸리는 시간이 내용에 따라 달라지지 않는 비교 (읽기 토큰) */
function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** 요청 하나를 처리한다. today = 받은 날(YYYY-MM-DD): 시각은 날짜까지만 남긴다 */
export async function handleRecords(request: Request, env: RecordsEnv, today: string): Promise<Response> {
  const origin = env.ALLOW_ORIGIN || "*";
  const reply = (status: number, body?: string) => new Response(body ?? null, { status, headers: { "Access-Control-Allow-Origin": origin, ...(body === undefined ? {} : { "Content-Type": "application/json" }) } });
  if (request.method === "OPTIONS") return reply(204);
  if (request.method === "POST") {
    // 브라우저가 붙이는 Origin 이 허용한 사이트가 아니면 받지 않는다 (다른 사이트에 붙여 넣은 게임이 섞이지 않게. 브라우저 밖에서 꾸며 보내는 것까지 막지는 못한다)
    if (env.ALLOW_ORIGIN && request.headers.get("Origin") !== env.ALLOW_ORIGIN) return reply(403);
    if (Number(request.headers.get("Content-Length") ?? 0) > MAX_RECORD_CHARS * 4) return reply(413);
    const record = acceptRecord(await request.text());
    if (!record) return reply(400);
    // 같은 판(id)을 다시 보내면 덮어쓴다: 페이지를 숨길 때 한 번, 판이 끝날 때 한 번 온다
    await env.DB.prepare("INSERT INTO records (id, game, build, day, round) VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET build = excluded.build, day = excluded.day, round = excluded.round WHERE records.game = excluded.game")
      .bind(record.id, record.game, record.round.build, today, JSON.stringify(record.round))
      .run();
    return reply(204);
  }
  if (request.method === "GET") {
    const token = request.headers.get("Authorization")?.replace(/^Bearer /, "") ?? "";
    if (!env.READ_TOKEN || !sameText(token, env.READ_TOKEN)) return reply(401);
    const query = new URL(request.url).searchParams;
    const game = query.get("game") ?? "";
    const after = Number(query.get("after") ?? 0);
    if (!GAME.test(game) || !Number.isInteger(after) || after < 0) return reply(400);
    const { results } = await env.DB.prepare("SELECT rowid AS n, day, round FROM records WHERE game = ? AND rowid > ? ORDER BY rowid LIMIT ?").bind(game, after, RECORDS_PAGE).all();
    const records = results.map((row) => ({ n: Number(row.n), day: String(row.day), round: JSON.parse(String(row.round)) as PlayRound }));
    // next = 다음에 after 로 줄 값 (더 없으면 없다)
    return reply(200, JSON.stringify({ records, ...(records.length === RECORDS_PAGE ? { next: records[records.length - 1].n } : {}) }));
  }
  return reply(405);
}

export default { fetch: (request: Request, env: RecordsEnv) => handleRecords(request, env, new Date().toISOString().slice(0, 10)) };
