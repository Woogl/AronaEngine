// 검증 기준 변경 가드 테스트.
import assert from "node:assert/strict";
import { test } from "node:test";
import { baselineChanges, packageOnlyAdds } from "./baseline.ts";

test("package.json: 검사를 더하기만 하면 라벨 없이 통과, 빼거나 바꾸면 라벨 필요", () => {
  const base = { name: "x", devDependencies: { a: "1" }, scripts: { lint: "node lint.ts", check: "npm run lint && npm test" } };
  const withScripts = (scripts: Record<string, string>) => ({ ...base, scripts: { ...base.scripts, ...scripts } });
  assert.ok(packageOnlyAdds(base, base));
  assert.ok(packageOnlyAdds(base, withScripts({ naming: "node naming.ts", check: "npm run lint && npm run naming && npm test" })));
  assert.ok(packageOnlyAdds(base, withScripts({ map: "node map.ts", check: "npm run lint && npm test && npm run map -- --check" })));
  assert.equal(packageOnlyAdds(base, withScripts({ check: "npm run lint && npm run lint && npm test" })), false, "기존 스크립트를 끼워 넣음");
  assert.equal(packageOnlyAdds(base, withScripts({ check: "npm run lint && npm run nope && npm test" })), false, "없는 스크립트");
  assert.equal(packageOnlyAdds(base, withScripts({ version: "node x.ts" })), false, "npm version 훅");
  assert.equal(packageOnlyAdds(base, withScripts({ check: "npm test" })), false, "단계 삭제");
  assert.equal(packageOnlyAdds(base, withScripts({ check: "npm test && npm run lint" })), false, "순서 바꿈");
  assert.equal(packageOnlyAdds(base, withScripts({ check: "npm run lint && npm test || true" })), false, "단계를 바꿈");
  assert.equal(packageOnlyAdds(base, withScripts({ check: "npm run lint && node -e 1 && npm test" })), false, "npm run 이 아닌 단계");
  assert.equal(packageOnlyAdds(base, withScripts({ lint: "true" })), false, "기존 스크립트 변경");
  assert.equal(packageOnlyAdds(base, withScripts({ pretest: "node x.ts" })), false, "자동 실행 스크립트 추가");
  assert.equal(packageOnlyAdds(base, { ...base, devDependencies: { a: "2" } }), false, "scripts 밖 변경");
  const { lint: _, ...noLint } = base.scripts;
  assert.equal(packageOnlyAdds(base, { ...base, scripts: noLint }), false, "스크립트 삭제");
});

test("기준치: 바뀐 값·지운 값을 잡고, 새로 더한 값은 통과시킨다", () => {
  const base = { dodge: { winRate: 0.75, seeds: [1, 2, 3] }, platformer: { coins: 10 } };
  assert.deepEqual(baselineChanges(base, base), []);
  assert.deepEqual(baselineChanges(base, { ...base, newgame: { winRate: 0.5 }, dodge: { ...base.dodge, extra: 1 } }), []);
  assert.deepEqual(baselineChanges(base, { ...base, dodge: { winRate: 0.5, seeds: [1, 2, 3] } }), ["dodge.winRate: 0.75 → 0.5"]);
  assert.deepEqual(baselineChanges(base, { ...base, dodge: { winRate: 0.75, seeds: [1] } }), ["dodge.seeds: [1,2,3] → [1]"]);
  assert.deepEqual(baselineChanges(base, { dodge: base.dodge }), ["platformer.coins: 10 → (삭제)"]);
  assert.deepEqual(baselineChanges({}, base), []);
});
