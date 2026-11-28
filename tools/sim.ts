// 헤드리스 시뮬레이션 CLI. AI가 게임을 "플레이"하고 결과를 숫자로 읽는 도구.
//   npm run sim -- <game> [--bot <이름>]  (봇을 안 주면 썸네일 봇: thumbnail.bot, 없으면 idle 이 아닌 마지막 봇) [--seeds 1-20] [--ticks 7200] [--replay file.json] [--trace] [--dump]
//   --dump: 첫 시드의 마지막 상태를 엔티티별 JSON 으로 출력 (AI 디버깅용. 리플레이와 함께 쓰면 그 끝 상태)
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { dumpState } from "../engine/sim/ecs.ts";
import { assembleAll } from "./assemble.ts";
import { runHeadless } from "../engine/sim/headless.ts";
import { thumbnailBot, thumbnailErrors } from "../engine/sim/thumbnail.ts";
import { validateDef } from "../engine/sim/validate.ts";

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    bot: { type: "string" },
    seeds: { type: "string", default: "1-10" },
    ticks: { type: "string", default: "7200" },
    replay: { type: "string" },
    trace: { type: "boolean", default: false },
    dump: { type: "boolean", default: false },
  },
});
const name = positionals[0];
if (!name) throw new Error("사용법: npm run sim -- <game>");
// npm run 없이 node tools/sim.ts 로 돌려도 최신 정의를 쓰게 먼저 조립한다
const asmErrs = assembleAll();
if (asmErrs.length) {
  console.error("게임 정의 조립 오류:\n" + asmErrs.map((e) => " - " + e).join("\n"));
  process.exit(1);
}
const game = await import(`../games/${name}/index.ts`);
const errs = [...validateDef(game.def, game.systems), ...thumbnailErrors(game.def, game.bots)];
if (errs.length) {
  console.error("정의 오류:\n" + errs.map((e) => " - " + e).join("\n"));
  process.exit(1);
}
const maxTicks = Number(values.ticks);

if (values.replay) {
  const rep = JSON.parse(readFileSync(values.replay, "utf8"));
  const r = runHeadless(game.def, game.systems, { seed: rep.seed, maxTicks: rep.inputs.length, inputs: rep.inputs, saved: rep.saved });
  console.log(JSON.stringify({ status: r.status, ticks: r.ticks, vars: r.vars, hash: r.hash }, null, 2));
  if (values.dump) console.log(JSON.stringify(dumpState(r.final, game.def), null, 2));
  process.exit(0);
}

const botName = values.bot ?? thumbnailBot(game.def, game.bots) ?? "";
const policy = game.bots[botName];
if (!policy) throw new Error(`없는 봇 "${botName}" (가능: ${Object.keys(game.bots).join(", ")})`);
const [lo, hi = lo] = values.seeds!.split("-").map(Number);
const rows = [];
for (let seed = lo; seed <= hi; seed++) {
  const r = runHeadless(game.def, game.systems, { seed, maxTicks, policy });
  rows.push({ seed, status: r.status, seconds: +(r.ticks / game.def.tickRate).toFixed(1), ...r.vars, hash: r.hash });
  if (values.trace) for (const e of r.events) console.log(`  [seed ${seed} t${e.tick}] ${e.type} a=${e.a ?? ""} b=${e.b ?? ""}`);
  if (values.dump && seed === lo) console.log(JSON.stringify(dumpState(r.final, game.def), null, 2));
}
const visible = rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => !k.startsWith("__"))));
console.table(visible);
const wins = rows.filter((r) => r.status === "won").length;
console.log(`봇=${botName} 승률 ${wins}/${rows.length}, 평균 생존 ${(rows.reduce((s, r) => s + r.seconds, 0) / rows.length).toFixed(1)}초`);
