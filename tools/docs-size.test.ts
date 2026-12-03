// docs-size 검사: AGENTS.md 길이 상한·목차 링크·꼭 읽을 묶음 상한·찾아보기 상한과 찾아보기 표
import assert from "node:assert/strict";
import { test } from "node:test";
import { readdirSync, readFileSync } from "node:fs";
import { AGENTS_MAX_LINES, AGENTS_MAX_TOKENS, agentsErrors, bundleErrors, BUNDLES, GENERATED_MAX_TOKENS, generatedParts, READ_BUDGET, REFERENCE_BUDGET, REFERENCE_DIR, REFERENCE_INDEXES, referenceErrors, TOPIC_DIR, TOPIC_MAX_TOKENS, topicErrors } from "./docs-size.ts";

const yes = () => true;

test("목차가 모든 주제 문서를 가리키면 통과", () => {
  const agents = "# 규칙\n| [docs/rules/a.md](docs/rules/a.md) |\n| [b](docs/rules/b.md) |\n";
  assert.deepEqual(agentsErrors(agents, ["a.md", "b.md"], yes), []);
});

test("목차에 없는 주제 문서와 없는 링크 대상을 잡는다", () => {
  const errs = agentsErrors("[a](docs/rules/a.md) [x](docs/rules/gone.md)", ["a.md", "b.md"], (p) => p !== "docs/rules/gone.md");
  assert.equal(errs.length, 2);
  assert.match(errs.join("\n"), /gone\.md/);
  assert.match(errs.join("\n"), /b\.md 가 AGENTS\.md 목차에 없다/);
});

test("AGENTS.md 줄 수·토큰 상한을 넘으면 실패", () => {
  assert.match(agentsErrors("x\n".repeat(AGENTS_MAX_LINES + 1), [], yes).join(), /줄이다/);
  assert.match(agentsErrors("가".repeat(AGENTS_MAX_TOKENS + 1), [], yes).join(), /토큰이다/);
});

test("주제 문서 상한", () => {
  assert.deepEqual(topicErrors("a.md", "짧다"), []);
  assert.equal(topicErrors("a.md", "가".repeat(TOPIC_MAX_TOKENS + 1)).length, 1);
});

test("꼭 읽을 묶음: AGENTS.md·CLAUDE.md + 읽는 문서의 합이 상한을 넘으면 실패하고, 넘지 않으면 통과", () => {
  const bundles = { a: ["x.md"], b: ["x.md", "y.md"] };
  const ok = bundleErrors(1_000, [["x.md", 4_000], ["y.md", READ_BUDGET - 5_000]], bundles);
  assert.deepEqual(ok, { totals: { a: 5_000, b: READ_BUDGET }, errors: [] });
  const over = bundleErrors(1_000, [["x.md", 4_000], ["y.md", READ_BUDGET - 4_999]], bundles);
  assert.equal(over.errors.length, 1);
  assert.match(over.errors[0], /"b" 작업에서 꼭 읽을 문서가 상한을 1 토큰 넘었다/);
});

test("꼭 읽을 묶음: 어느 묶음에도 없는 문서와 없는 문서를 읽는 묶음을 잡는다", () => {
  const errs = bundleErrors(1, [["x.md", 1], ["y.md", 1]], { a: ["x.md", "gone.md"] }).errors.join("\n");
  assert.match(errs, /y\.md 가 어느 작업 묶음에도 들어 있지 않다/);
  assert.match(errs, /gone\.md 가 없다/);
});

test("찾아보기: 파일 상한·생성 문서 상한·전체 합 상한·찾아보기 표에 없는 문서를 잡는다", () => {
  const index = "| [a](../reference/a.md) |";
  assert.deepEqual(referenceErrors([["a.md", 10]], [["schema/x.md", 10]], index), { total: 20, errors: [] });
  const errs = referenceErrors([["a.md", TOPIC_MAX_TOKENS + 1], ["b.md", 1]], [["schema/x.md", GENERATED_MAX_TOKENS + 1]], index).errors.join("\n");
  assert.match(errs, /a\.md 가 \d+ 토큰이다/);
  assert.match(errs, /b\.md 가 찾아보기 표\(docs\/rules\/game\.md·docs\/rules\/engine\.md\)에 없다/);
  assert.match(errs, /schema\/x\.md 가 \d+ 토큰이다/);
  const big: [string, number][] = [["schema/x.md", GENERATED_MAX_TOKENS], ["schema/y.md", GENERATED_MAX_TOKENS], ["schema/z.md", GENERATED_MAX_TOKENS], ["schema/w.md", REFERENCE_BUDGET - 3 * GENERATED_MAX_TOKENS + 1]];
  assert.match(referenceErrors([], big, index).errors.join(), /찾아보기 문서 합계가 상한을 1 토큰 넘었다/);
});

test("상한 값: 꼭 읽을 묶음 10k, 찾아보기 합계 36k (둘을 더해도 예전 묶음 예산 40k 에 가깝게), 파일별 상한", () => {
  assert.deepEqual([READ_BUDGET, REFERENCE_BUDGET, TOPIC_MAX_TOKENS, GENERATED_MAX_TOKENS], [10_000, 36_000, 4_000, 12_000]);
});

test("저장소: 묶음이 읽는 문서는 모두 docs/rules 에 있고, 찾아보기 문서는 모두 찾아보기 표에 있다", () => {
  const topics = readdirSync(TOPIC_DIR).filter((f) => f.endsWith(".md"));
  for (const read of Object.values(BUNDLES)) for (const t of read) assert.ok(topics.includes(t), t);
  const index = REFERENCE_INDEXES.map((f) => readFileSync(f, "utf8")).join("\n");
  for (const f of readdirSync(REFERENCE_DIR).filter((f) => f.endsWith(".md"))) assert.ok(index.includes(`(../reference/${f})`), f);
});

test("카탈로그 주제: 2D 전용 시스템은 schema/systems-2d.md 에만, 3D 전용은 systems-3d.md 에만, 나머지는 공통 카탈로그에 나온다", () => {
  const part = (name: string) => generatedParts().find((p) => p.name === name)?.text ?? "";
  const [common, two, three] = [part("schema/systems.md"), part("schema/systems-2d.md"), part("schema/systems-3d.md")];
  const has = (text: string, system: string) => text.includes(`- **${system}** `);
  assert.deepEqual([has(common, "moveAndCollide"), has(two, "moveAndCollide"), has(three, "moveAndCollide")], [false, true, false]);
  assert.deepEqual([has(common, "rigid"), has(two, "rigid"), has(three, "rigid")], [false, true, false]);
  assert.deepEqual([has(common, "move3d"), has(two, "move3d"), has(three, "move3d")], [false, false, true]);
  assert.deepEqual([has(common, "move"), has(two, "move"), has(three, "move")], [true, false, false]);
});
