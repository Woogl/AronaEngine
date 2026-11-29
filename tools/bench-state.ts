// State 열 형식 측정 (`npm run bench -- --state`): 엔티티 수별로 지금 형식(일반 배열 열)과 타입 배열 열의 틱·복사·해시·저장·워커 전달 시간을 Node 와 Chromium 에서 잰다.
//   npm run bench -- --state           기본 크기들 (10000·50000)
//   npm run bench -- --state 50000     그 크기만
//   npm run bench -- --state --node    Node 만 (브라우저 없이)
// ROADMAP "측정 후 결정 (1)" 의 근거: 원칙 3 "State 는 JSON" 을 어떻게 읽을지 정할 때 이 숫자를 본다. 판정은 없고 숫자만 낸다 (마지막 줄은 JSON).
// 열: 지금 = 일반 배열, 숫자만 = 숫자 열만 Float64Array, 전부 = 글자 열까지 번호(Uint16Array)로. 값은 11번 중 가운데 값 (ms).
import { build } from "esbuild";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { Worker } from "node:worker_threads";
import { launchBrowser } from "./browser-replay.ts";
import { benchState, ECHO_BODY, type Echo, type Host, type Row } from "./bench-state-core.ts";

type Result = Awaited<ReturnType<typeof benchState>>;

function nodeEcho(): Echo {
  const w = new Worker(`const { parentPort } = require("node:worker_threads"); const f = ${ECHO_BODY}; parentPort.on("message", (m) => parentPort.postMessage(f(m)));`, { eval: true });
  return {
    send: (v, transfer, parse) =>
      new Promise((done) => {
        w.once("message", () => done());
        w.postMessage({ v, parse }, transfer ?? []);
      }),
    close: () => void w.terminate(),
  };
}
const nodeHost: Host = { now: () => performance.now(), echo: nodeEcho };

const fmt = (v: number | null) => (v === null ? "-" : v < 10 ? v.toFixed(2) : v.toFixed(1)).padStart(8);
function print(where: string, r: Result) {
  console.log(`\n[${where}] 엔티티 ${r.entities}개 (ms)`);
  console.log(`${"".padEnd(44)}${"지금".padStart(6)}${"숫자만".padStart(5)}${"전부".padStart(6)}`);
  for (const row of r.rows) console.log(`${row.name.padEnd(44 - (row.name.match(/[가-힣]/g)?.length ?? 0))}${fmt(row.plain)}${fmt(row.numeric)}${fmt(row.typed)}${row.note ? `   ${row.note}` : ""}`);
}

interface BenchWindow {
  __benchState?: (n: number) => Promise<Result>;
}

const args = process.argv.slice(2);
const nodeOnly = args.includes("--node");
const given = args.filter((a) => !a.startsWith("--")).map(Number);
const sizes = given.length ? given : [10000, 50000];
if (sizes.some((n) => !Number.isInteger(n) || n <= 0)) throw new Error("크기는 양의 정수: npm run bench -- --state 50000");

const all: { where: string; entities: number; rows: Row[] }[] = [];
for (const n of sizes) {
  const r = await benchState(n, nodeHost);
  print(`Node ${process.version}`, r);
  all.push({ where: "node", ...r });
}

if (!nodeOnly) {
  mkdirSync("dist/bench", { recursive: true });
  const out = await build({
    stdin: {
      contents: `import { benchState, ECHO_BODY } from "./tools/bench-state-core.ts";
const src = URL.createObjectURL(new Blob(["const f = " + ECHO_BODY + "; onmessage = (e) => postMessage(f(e.data));"]));
const echo = () => {
  const w = new Worker(src);
  return {
    send: (v, transfer, parse) => new Promise((done) => { w.onmessage = () => done(); w.postMessage({ v, parse }, transfer ?? []); }),
    close: () => w.terminate(),
  };
};
window.__benchState = (n) => benchState(n, { now: () => performance.now(), echo });`,
      resolveDir: resolve("."),
      loader: "ts",
    },
    bundle: true,
    minify: true,
    format: "iife",
    write: false,
    target: "es2022",
  });
  writeFileSync("dist/bench/state.html", `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>State 벤치</title></head><body><script>${out.outputFiles[0].text.replace(/<\/script/g, "<\\/script")}</script></body></html>`);
  // 공유 메모리는 원래 COOP/COEP 헤더가 있어야 켜진다: 재기만 하려고 플래그로 켠다
  const browser = await launchBrowser("chromium", true, ["--enable-features=SharedArrayBuffer"]);
  try {
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.goto("file://" + resolve("dist/bench/state.html"));
    const version = browser.version();
    for (const n of sizes) {
      const r = await page.evaluate((k) => (window as unknown as BenchWindow).__benchState!(k), n);
      if (errors.length) throw new Error(errors.join("\n"));
      print(`Chromium ${version}`, r);
      all.push({ where: "chromium", ...r });
    }
  } finally {
    await browser.close();
  }
}
console.log("\n" + JSON.stringify(all));
