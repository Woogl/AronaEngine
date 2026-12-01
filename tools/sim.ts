// 헤드리스 시뮬레이션 CLI. AI가 게임을 "플레이"하고 결과를 숫자로 읽는 도구.
//   npm run sim -- <game> [--bot <이름>]  (봇을 안 주면 썸네일 봇: thumbnail.bot, 없으면 idle 이 아닌 마지막 봇) [--seeds 1-20] [--ticks 7200] [--replay file.json] [--trace] [--dump] [--json]
//   --replay: 브라우저가 기록한 리플레이 파일(PlayLog: 콘솔의 __engine.exportReplay())의 판마다 다시 돌려
//             끝 상태(status·ticks·vars)와 재현 여부를 낸다. reproduced: 기록한 해시와 같다, sameBuild: 기록한 빌드가 지금 코드와 같다 (다르면 그 커밋을 받아 돌린다)
//   --dump: 첫 시드의 마지막 상태를 엔티티별 JSON 으로 출력 (AI 디버깅용. 리플레이와 함께 쓰면 마지막 판의 끝 상태)
//   --profile: 첫 시드를 돌리며 시스템마다 걸린 시간을 재서 틱당 ms 표로 낸다 (느린 곳 찾기. --json 이면 profile 필드. 봇 실행에서만: --replay 와 같이 못 쓴다)
//   --qa: 첫 시드를 돌리며 월드 QA (tools/qa.ts): 끼임(stuck)·월드 밖(outside)·느린 틱(slow)을 자리와 함께, 지나간 칸 지도를 낸다.
//         stuck·outside 가 있으면 종료 코드 1 (--json 이면 문서는 ok: true 에 qa 필드, 찾은 것은 qa.findings)
//   --json: 결과를 JSON 문서 하나로만 출력 (도구·에이전트가 읽기용). 성공 { ok: true, game, bot, runs, summary }·리플레이 { ok: true, game, rounds },
//           실패 { ok: false, error: { code, messages } } + 종료 코드 1. code: usage(인자)·game(없는 게임)·assemble(조립)·definition(정의 검증)·bot(없는 봇)·replay(리플레이 파일)
//           npm 은 자기 머리말을 stdout 에 찍으므로 JSON 만 받으려면 npm run -s sim -- <game> --json
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { parseArgs } from "node:util";
import { dumpState } from "../engine/sim/ecs.ts";
import { assembleAll } from "./assemble.ts";
import { runHeadless } from "../engine/sim/headless.ts";
import { thumbnailBot, thumbnailErrors } from "../engine/sim/thumbnail.ts";
import { validateDef } from "../engine/sim/validate.ts";
import { asPlayLog, replayRound } from "../engine/sim/playlog.ts";
import { hashState } from "../engine/sim/world.ts";
import { buildId, sameBuild } from "./build-id.ts";
import { gameFolder } from "../engine/test/game-dirs.ts";
import { profiled } from "./profile.ts";
import { qaWatch, type QaReport } from "./qa.ts";
import type { Policy } from "../engine/sim/headless.ts";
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
    profile: { type: "boolean", default: false },
    qa: { type: "boolean", default: false },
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
const folder = gameFolder(name);
if (!folder) fail("game", "게임 오류", [`게임 "${name}" 가 games/·community/ 에 없다`]);
try {
  game = await import(`../${folder.dir}/index.ts`);
} catch (e) {
  fail("game", "게임 오류", [`${folder.dir}/index.ts 를 읽지 못했다: ${String(e)}`]);
}
const errs = [...validateDef(game.def, game.systems), ...thumbnailErrors(game.def, game.bots)];
if (errs.length) fail("definition", "정의 오류", errs);
const maxTicks = Number(values.ticks);

if (values.replay) {
  if (values.profile || values.qa) fail("usage", "인자 오류", ["--profile·--qa 는 봇 실행에서만 쓴다 (--replay 와 같이 못 쓴다)"]);
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(values.replay, "utf8"));
  } catch (e) {
    fail("replay", "리플레이 파일 오류", [String(e)]);
  }
  const log = asPlayLog(raw);
  if (!log) fail("replay", "리플레이 파일 오류", ["{ game, rounds: [{ build, seed, runs: [[틱 수, ...액션]], hash }] } 이어야 한다 (__engine.exportReplay())"]);
  if (log.game !== game.def.id) fail("replay", "리플레이 파일 오류", [`이 파일은 게임 "${log.game}" 의 기록이다 (지금 게임 "${game.def.id}")`]);
  const build = buildId();
  let last: ReturnType<typeof replayRound> | undefined;
  const rounds = log.rounds.map((round, i) => {
    const s = (last = replayRound(game.def, game.systems, round));
    const hash = hashState(s);
    return { round: i + 1, status: game.def.scenes?.[s.scene]?.result ?? s.status, scene: s.scene, ticks: s.tick, seconds: +(s.tick / game.def.tickRate).toFixed(1), vars: s.vars, hash, reproduced: hash === round.hash, sameBuild: sameBuild(round.build, build) };
  });
  const dump = values.dump && last ? dumpState(last, game.def) : undefined;
  if (values.json) console.log(JSON.stringify({ ok: true, game: name, rounds, ...(dump ? { dump } : {}) }, null, 2));
  else {
    console.table(rounds.map(({ vars, ...r }) => ({ ...r, ...vars })));
    if (rounds.some((r) => !r.sameBuild)) console.log(`지금 빌드는 ${build}: sameBuild 가 false 인 판은 다른 빌드의 기록이라 다르게 나올 수 있다 (기록의 build 커밋을 받아 돌린다)`);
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
let profile: ReturnType<ReturnType<typeof profiled>["rows"]> | undefined;
let qa: QaReport | undefined;
for (let seed = lo; seed <= hi; seed++) {
  // --profile: 첫 시드만 시간을 재는 시스템으로 돌린다 (결과·해시는 같다)
  const prof = values.profile && seed === lo ? profiled(game.def, game.systems) : undefined;
  const t0 = performance.now(), watch = values.qa && seed === lo ? qaWatch(game.def) : undefined;
  const r = runHeadless(game.def, prof?.systems ?? game.systems, { seed, maxTicks, policy, onTick: watch?.onTick });
  if (watch) qa = watch.report();
  if (prof) profile = prof.rows(r.ticks, performance.now() - t0, r.final);
  runs.push({ seed, status: r.status, ticks: r.ticks, seconds: +(r.ticks / game.def.tickRate).toFixed(1), vars: r.vars, hash: r.hash, ...(values.trace ? { events: r.events } : {}) });
  if (values.trace && !values.json) for (const e of r.events) console.log(`  [seed ${seed} t${e.tick}] ${e.type} a=${e.a} b=${e.b}`);
  if (values.dump && seed === lo) {
    dump = dumpState(r.final, game.def);
    if (!values.json) console.log(JSON.stringify(dump, null, 2)); // 사람용: 첫 시드의 트레이스 바로 뒤
  }
}
const wins = runs.filter((r) => r.status === "won").length;
const summary = { runs: runs.length, wins, avgSeconds: +(runs.reduce((s, r) => s + r.seconds, 0) / runs.length).toFixed(1) };
if (values.json) console.log(JSON.stringify({ ok: true, game: name, bot: botName, runs, summary, ...(dump ? { dump } : {}), ...(profile ? { profile } : {}), ...(qa ? { qa } : {}) }, null, 2));
else {
  if (profile) {
    console.log(`프로파일 (시드 ${lo}): 한 틱 ${profile.msPerTick.toFixed(3)} ms, 끝날 때 엔티티 ${profile.entities}개. ms 는 틱당 평균, share 는 한 틱 시간에서의 몫 %, calls 는 불린 횟수`);
    console.table(profile.rows);
  }
  console.table(runs.map(({ seed, status, seconds, vars, hash }) => ({ seed, status, seconds, ...vars, hash })));
  console.log(`봇=${botName} 승률 ${wins}/${runs.length}, 평균 생존 ${summary.avgSeconds.toFixed(1)}초`);
  if (qa) {
    console.log(`월드 QA (시드 ${lo}): 지나간 칸 ${(qa.coverage * 100).toFixed(1)}%, 틱 평균 ${qa.msPerTick.toFixed(2)}ms·최대 ${qa.worstMs.toFixed(1)}ms (봇 포함)`);
    console.log(qa.map.join("\n"));
    for (const f of qa.findings) console.log(`  ${f.kind} t${f.tick} (${Math.round(f.x)}, ${Math.round(f.y)}): ${f.note}`);
  }
}
if (qa?.findings.some((f) => f.kind !== "slow")) process.exit(1);
