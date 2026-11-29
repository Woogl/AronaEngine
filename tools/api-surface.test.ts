// 공개 API 표면 잠금: 표면이 잠금 파일과 다르면 막고, 1.0 부터 이름이 사라지면 major·생기면 minor 조각(changes/)을 요구하고, PR 이 버전을 직접 올리면 막는다.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apiErrors, apiSurface, parseVersion, type ApiCheck } from "./api-surface.ts";
import type { Fragment, Level } from "./release.ts";

const frag = (file: string, level: Level): Fragment => ({ file, level, body: "- 바뀐 것" });
const check = (over: Partial<ApiCheck>): ApiCheck => ({ current: ["ctx a", "ctx b"], lock: { surface: ["ctx a", "ctx b"] }, version: "1.0.0", changelog: "# 변경 로그\n\n## 1.0.0\n- 처음\n", fragments: [], fragmentErrors: [], ...over });
const base = (surface: string[], version = "1.0.0", fragments: Fragment[] = []) => ({ lock: { surface }, version, fragments });
test("표면: ctx·import·__engine·시스템과 파라미터·빌트인 컴포넌트·game.json 필드·npm 명령의 이름을 정렬해 모은다", () => {
  const s = apiSurface();
  for (const n of ["ctx spawn", "import engine/sim/params.ts system", "import engine/test/contract.ts gameContract", "import engine/browser/browser.ts boot", "__engine exportReplay", "system move", "system move.tag", "system jump.jump", "component look.alpha", "game.json schemaVersion", "game.json prefabs.*.collider.w", "game.json scenes.*.hud[].text", "npm run migrate"])
    assert.ok(s.includes(n), n);
  assert.deepEqual(s, [...s].sort());
  assert.ok(!s.some((n) => /npm run (pre|post)/.test(n)), "앞뒤에 자동으로 도는 명령은 표면이 아니다");
});

test("잠금 파일이 지금 코드와 같고 변경 로그에 지금 버전이 있으면 통과", () => {
  assert.deepEqual(apiErrors(check({})), []);
  assert.deepEqual(apiErrors(check({ base: base(["ctx a", "ctx b"]) })), []);
});

test("잠금 파일이 지금 코드와 다르면 무엇이 다른지와 함께 막는다", () => {
  const errs = apiErrors(check({ current: ["ctx a", "ctx c"] }));
  assert.equal(errs.length, 1);
  assert.match(errs[0], /\+ ctx c/);
  assert.match(errs[0], /- ctx b/);
});

test("변경 로그에 지금 버전 항목이 없으면 막는다 (다른 버전의 앞부분과 헷갈리지 않는다)", () => {
  assert.match(apiErrors(check({ version: "1.0.1" })).join("\n"), /"## 1\.0\.1" 이 없다/);
  assert.match(apiErrors(check({ changelog: "## 1.0.01\n" })).join("\n"), /"## 1\.0\.0" 이 없다/);
  assert.deepEqual(apiErrors(check({ changelog: "## 1.0.0 (2026-12-01)\n" })), []);
  assert.match(apiErrors(check({ version: "1.0" })).join("\n"), /major\.minor\.patch/);
});

test("조각 꼴 오류는 그대로 막는다", () => {
  assert.deepEqual(apiErrors(check({ fragmentErrors: ["changes/x.md: 첫 줄"] })), ["changes/x.md: 첫 줄"]);
});

test("1.0 부터: 이름이 사라지면 이 PR 이 major 조각을 더해야 통과한다", () => {
  const removed = { base: base(["ctx a", "ctx b", "ctx old"]) };
  assert.match(apiErrors(check(removed)).join("\n"), /사라졌다[\s\S]*major 인 changes\/<이름>\.md[\s\S]*- ctx old/);
  assert.match(apiErrors(check({ ...removed, fragments: [frag("x.md", "minor")] })).join("\n"), /major 인[\s\S]*지금 조각은 minor/);
  assert.deepEqual(apiErrors(check({ ...removed, fragments: [frag("x.md", "minor"), frag("y.md", "major")] })), []);
});

test("1.0 부터: 이름이 생기면 minor 이상 조각이어야 통과한다 (patch 로는 안 된다)", () => {
  const added = { base: base(["ctx a"]) };
  assert.match(apiErrors(check(added)).join("\n"), /생겼다: 이 PR 에 첫 줄이 minor[\s\S]*\+ ctx b/);
  assert.match(apiErrors(check({ ...added, fragments: [frag("x.md", "patch")] })).join("\n"), /minor 인/);
  assert.deepEqual(apiErrors(check({ ...added, fragments: [frag("x.md", "minor")] })), []);
  assert.deepEqual(apiErrors(check({ ...added, fragments: [frag("x.md", "major")] })), []);
});

test("기준에 이미 있던 조각은 이 PR 의 조각으로 세지 않는다", () => {
  const old = frag("old.md", "major");
  assert.match(apiErrors(check({ base: base(["ctx a"], "1.0.0", [old]), fragments: [old] })).join("\n"), /minor 인/);
});

test("PR 은 버전을 올리지 않는다: 기준의 조각을 지우며 그 단계로 올린 것(npm run release)만 통과", () => {
  assert.match(apiErrors(check({ base: base(["ctx a", "ctx b"]), version: "1.1.0", changelog: "## 1.1.0\n" })).join("\n"), /1\.0\.0 → 1\.1\.0: PR 은 버전을 올리지 않는다/);
  assert.match(apiErrors(check({ base: base(["ctx a", "ctx b"], "1.2.0") })).join("\n"), /1\.2\.0 → 1\.0\.0/);
  const pending = [frag("a.md", "patch"), frag("b.md", "minor")];
  assert.deepEqual(apiErrors(check({ base: base(["ctx a", "ctx b"], "1.0.0", pending), version: "1.1.0", changelog: "## 1.1.0\n" })), []);
  assert.match(apiErrors(check({ base: base(["ctx a", "ctx b"], "1.0.0", pending), version: "2.0.0", changelog: "## 2.0.0\n" })).join("\n"), /올리지 않는다/);
});

test("기준에 쌓인 조각은 release 말고는 고치거나 지울 수 없다 (이름 바꾸기도)", () => {
  const x = frag("x.md", "major"), b = base(["ctx a", "ctx b"], "1.0.0", [x]);
  assert.match(apiErrors(check({ base: b })).join("\n"), /기준에 있던 조각[\s\S]*- changes\/x\.md/);
  assert.match(apiErrors(check({ base: b, fragments: [frag("x.md", "patch")] })).join("\n"), /~ changes\/x\.md/);
  assert.match(apiErrors(check({ base: b, fragments: [{ ...x, body: "- 다른 글" }] })).join("\n"), /~ changes\/x\.md/);
  assert.match(apiErrors(check({ base: base(["ctx a", "ctx b", "ctx old"], "1.0.0", [x]), fragments: [{ ...x, file: "mine.md" }] })).join("\n"), /- changes\/x\.md/);
  assert.deepEqual(apiErrors(check({ base: b, fragments: [x] })), []);
});

test("1.0 전(기준이 0.x)에는 이름이 바뀌어도 조각을 요구하지 않는다", () => {
  assert.deepEqual(apiErrors(check({ base: base(["ctx old"], "0.1.0"), version: "0.1.0", changelog: "## 0.1.0\n" })), []);
});

test("버전 꼴", () => {
  assert.deepEqual(parseVersion("1.20.3"), [1, 20, 3]);
  assert.equal(parseVersion("v1.2.3"), undefined);
  assert.equal(parseVersion("1.2"), undefined);
});
