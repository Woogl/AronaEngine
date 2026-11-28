// docs-size 검사: AGENTS.md 길이 상한·목차 링크·주제 문서 상한
import assert from "node:assert/strict";
import { test } from "node:test";
import { AGENTS_MAX_LINES, AGENTS_MAX_TOKENS, agentsErrors, TOPIC_MAX_TOKENS, topicErrors } from "./docs-size.ts";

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
