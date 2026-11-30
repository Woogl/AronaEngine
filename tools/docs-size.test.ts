// docs-size 검사: AGENTS.md 길이 상한·목차 링크·주제 문서 상한
import assert from "node:assert/strict";
import { test } from "node:test";
import { readdirSync } from "node:fs";
import { AGENTS_MAX_LINES, AGENTS_MAX_TOKENS, agentsErrors, BUDGET_TOKENS, bundleErrors, BUNDLES, docParts, TOPIC_DIR, TOPIC_MAX_TOKENS, topicErrors } from "./docs-size.ts";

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

test("작업 묶음: 묶음마다 뺀 문서를 빼고 더해 예산을 넘으면 실패하고, 넘지 않으면 통과", () => {
  const bundles = { a: { skipTopics: ["y.md"], skipGenerated: ["gen-b"] }, b: { skipTopics: ["x.md"], skipGenerated: [] } };
  const parts: [string, number][] = [["base", 10_000], ["gen-b", 5_000]];
  const ok = bundleErrors(parts, [["x.md", 30_000], ["y.md", 25_000]], bundles);
  assert.deepEqual(ok, { totals: { a: 40_000, b: 40_000 }, errors: [] });
  const over = bundleErrors(parts, [["x.md", 30_001], ["y.md", 25_000]], bundles);
  assert.equal(over.errors.length, 1);
  assert.match(over.errors[0], /"a" 작업 묶음.*1 토큰 넘었다/);
});

test("작업 묶음: 어느 묶음에도 없는 주제 문서와 없는 문서를 빼는 묶음을 잡는다", () => {
  const bundles = { a: { skipTopics: ["y.md", "gone.md"], skipGenerated: ["nope"] }, b: { skipTopics: ["y.md"], skipGenerated: [] } };
  const errs = bundleErrors([["base", 1]], [["x.md", 1], ["y.md", 1]], bundles).errors.join("\n");
  assert.match(errs, /y\.md 가 어느 작업 묶음에도 들어 있지 않다/);
  assert.match(errs, /gone\.md 가 없다/);
  assert.match(errs, /"nope" 가 없다/);
  assert.equal(BUDGET_TOKENS, 40_000);
});

test("저장소의 작업 묶음은 있는 문서만 빼고, 기본 문서(AGENTS·카탈로그·스키마 요약)는 모든 묶음에 든다 (빼는 생성 문서는 2D·3D 전용뿐)", () => {
  const topics = readdirSync(TOPIC_DIR).filter((f) => f.endsWith(".md"));
  const names = docParts().map((p) => p.name);
  for (const b of Object.values(BUNDLES)) {
    for (const t of b.skipTopics) assert.ok(topics.includes(t), t);
    // 뺄 수 있는 생성 문서는 한 차원 전용(3D·2D 카탈로그·요약)뿐: 공통 카탈로그·스키마 요약은 늘 든다
    for (const g of b.skipGenerated) assert.ok(names.includes(g) && /^[23]D /.test(g), g);
  }
});

test("카탈로그 주제: 2D 전용 시스템은 schema/systems-2d.md 에만, 3D 전용은 systems-3d.md 에만, 나머지는 공통 카탈로그에 나온다", () => {
  const part = (name: string) => docParts().find((p) => p.name.includes(name))?.text ?? "";
  const [common, two, three] = [part("(schema/systems.md)"), part("(schema/systems-2d.md)"), part("(schema/systems-3d.md)")];
  const has = (text: string, system: string) => text.includes(`- **${system}** `);
  assert.deepEqual([has(common, "moveAndCollide"), has(two, "moveAndCollide"), has(three, "moveAndCollide")], [false, true, false]);
  assert.deepEqual([has(common, "rigid"), has(two, "rigid"), has(three, "rigid")], [false, true, false]);
  assert.deepEqual([has(common, "move3d"), has(two, "move3d"), has(three, "move3d")], [false, false, true]);
  assert.deepEqual([has(common, "move"), has(two, "move"), has(three, "move")], [true, false, false]);
});
