// 헤드리스 시뮬레이션 CLI. AI가 게임을 "플레이"하고 결과를 숫자로 읽는 도구.
//   npm run sim -- <game> [--bot <이름>]  (봇을 안 주면 썸네일 봇: thumbnail.bot, 없으면 idle 이 아닌 마지막 봇) [--seeds 1-20] [--ticks 7200] [--replay file.json] [--trace] [--dump] [--json]
//   --dump: 첫 시드의 마지막 상태를 엔티티별 JSON 으로 출력 (AI 디버깅용. 리플레이와 함께 쓰면 그 끝 상태)
//   --json: 결과를 JSON 문서 하나로만 출력 (도구·에이전트가 읽기용). 성공 { ok: true, game, bot, runs, summary }·리플레이 { ok: true, game, replay },
//           실패 { ok: false, error: { code, messages } } + 종료 코드 1. code: usage(인자)·game(없는 게임)·assemble(조립)·definition(정의 검증)·bot(없는 봇)·replay(리플레이 파일)
//           npm 은 자기 머리말을 stdout 에 찍으므로 JSON 만 받으려면 npm run -s sim -- <game> --json
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { dumpState } from "../engine/sim/ecs.ts";
import { assembleAll } from "./assemble.ts";
import { runHeadless } from "../engine/sim/headless.ts";
import { thumbnailBot, thumbnailErrors } from "../engine/sim/thumbnail.ts";
import { validateDef } from "../engine/sim/validate.ts";
import type { Policy, Replay } from "../engine/sim/headless.ts";
import type { GameDef, SystemRegistry } from "../engine/sim/types.ts";

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    bot: { type: "string" },
    seeds: { type: "string", default: "1-10" },
    ticks: { type: "string", default: "7200" },
    replay: { type: "string" },
    trace: { type: "boolean", default: false },
    dump: { type: "boolean", default: false },
    json: { type: "boolean", default: false },
  },
});
type ErrorCode = "usage" | "game" | "assemble" | "definition" | "bot" | "replay";
/** 실패: --json 이면 { ok: false, error } 문서, 아니면 사람이 읽는 목록. 종료 코드 1 */
function fail(code: ErrorCode, title: string, messages: string[]): never {
  if (values.json) console.log(JSON.stringify({ ok: false, error: { code, messages } }, null, 2));
  else console.error(`${title}:\n` + messages.map((e) => " - " + e).join("\n"));
  process.exit(1);
}
const name = positionals[0];
if (!name) fail("usage", "사용법", ["npm run sim -- <game>"]);
// npm run 없이 node tools/sim.ts 로 돌려도 최신 정의를 쓰게 먼저 조립한다
const asmErrs = assembleAll();
if (asmErrs.length) fail("assemble", "게임 정의 조립 오류", asmErrs);
let game: { def: GameDef; systems: SystemRegistry; bots: Record<string, Policy> };
try {
  game = await import(`../games/${name}/index.ts`);
} catch (e) {
  fail("game", "게임 오류", [`games/${name}/index.ts 를 읽지 못했다: ${String(e)}`]);
}
const errs = [...validateDef(game.def, game.systems), ...thumbnailErrors(game.def, game.bots)];
if (errs.length) fail("definition", "정의 오류", errs);
const maxTicks = Number(values.ticks);

if (values.replay) {
  let rep: Replay;
  try {
    rep = JSON.parse(readFileSync(values.replay, "utf8"));
  } catch (e) {
    fail("replay", "리플레이 파일 오류", [String(e)]);
  }
  if (typeof rep !== "object" || rep === null || !Array.isArray(rep.inputs) || typeof rep.seed !== "number") fail("replay", "리플레이 파일 오류", ["{ seed: 숫자, inputs: 틱별 액션 배열 } 이어야 한다"]);
  const r = runHeadless(game.def, game.systems, { seed: rep.seed, maxTicks: rep.inputs.length, inputs: rep.inputs, saved: rep.saved });
  const replay = { status: r.status, ticks: r.ticks, vars: r.vars, hash: r.hash };
  const dump = values.dump ? dumpState(r.final, game.def) : undefined;
  if (values.json) console.log(JSON.stringify({ ok: true, game: name, replay, ...(dump ? { dump } : {}) }, null, 2));
  else {
    console.log(JSON.stringify(replay, null, 2));
    if (dump) console.log(JSON.stringify(dump, null, 2));
  }
  process.exit(0);
}

const botName = values.bot ?? thumbnailBot(game.def, game.bots) ?? "";
const policy = game.bots[botName];
if (!policy) fail("bot", "봇 오류", [`없는 봇 "${botName}" (가능: ${Object.keys(game.bots).join(", ")})`]);
const [lo, hi = lo] = values.seeds!.split("-").map(Number);
const runs = [];
let dump: ReturnType<typeof dumpState> | undefined;
for (let seed = lo; seed <= hi; seed++) {
  const r = runHeadless(game.def, game.systems, { seed, maxTicks, policy });
  runs.push({ seed, status: r.status, ticks: r.ticks, seconds: +(r.ticks / game.def.tickRate).toFixed(1), vars: r.vars, hash: r.hash, ...(values.trace ? { events: r.events } : {}) });
  if (values.trace && !values.json) for (const e of r.events) console.log(`  [seed ${seed} t${e.tick}] ${e.type} a=${e.a ?? ""} b=${e.b ?? ""}`);
  if (values.dump && seed === lo) {
    dump = dumpState(r.final, game.def);
    if (!values.json) console.log(JSON.stringify(dump, null, 2)); // 사람용: 첫 시드의 트레이스 바로 뒤
  }
}
const wins = runs.filter((r) => r.status === "won").length;
const summary = { runs: runs.length, wins, avgSeconds: +(runs.reduce((s, r) => s + r.seconds, 0) / runs.length).toFixed(1) };
if (values.json) console.log(JSON.stringify({ ok: true, game: name, bot: botName, runs, summary, ...(dump ? { dump } : {}) }, null, 2));
else {
  console.table(runs.map(({ seed, status, seconds, vars, hash }) => ({ seed, status, seconds, ...vars, hash })));
  console.log(`봇=${botName} 승률 ${wins}/${runs.length}, 평균 생존 ${summary.avgSeconds.toFixed(1)}초`);
}
