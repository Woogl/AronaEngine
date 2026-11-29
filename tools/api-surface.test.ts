// 공개 API 표면 잠금: 표면이 잠금 파일과 다르면 막고, 1.0 부터 이름이 사라지면 major·생기면 minor 를 요구한다.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apiErrors, apiSurface, parseVersion, type ApiCheck } from "./api-surface.ts";

const check = (over: Partial<ApiCheck>): ApiCheck => ({ current: ["ctx a", "ctx b"], lock: { version: "1.0.0", surface: ["ctx a", "ctx b"] }, version: "1.0.0", changelog: "# 변경 로그\n\n## 1.0.0\n- 처음\n", ...over });
const base = (surface: string[], version = "1.0.0") => ({ lock: { version, surface }, version });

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

test("1.0 부터: 이름이 사라지면 major 를 올려야 통과한다", () => {
  const removed = { base: base(["ctx a", "ctx b", "ctx old"]) };
  assert.match(apiErrors(check(removed)).join("\n"), /major 를 올린다 \(1\.0\.0 → 2\.0\.0\)[\s\S]*- ctx old/);
  assert.match(apiErrors(check({ ...removed, version: "1.1.0", lock: { version: "1.1.0", surface: ["ctx a", "ctx b"] }, changelog: "## 1.1.0\n" })).join("\n"), /major 를 올린다/);
  assert.deepEqual(apiErrors(check({ ...removed, version: "2.0.0", lock: { version: "2.0.0", surface: ["ctx a", "ctx b"] }, changelog: "## 2.0.0\n" })), []);
});

test("1.0 부터: 이름이 생기면 minor 이상을 올려야 통과한다 (patch 로는 안 된다)", () => {
  const added = { base: base(["ctx a"]) };
  assert.match(apiErrors(check(added)).join("\n"), /minor 를 올린다 \(1\.0\.0 → 1\.1\.0\)[\s\S]*\+ ctx b/);
  assert.match(apiErrors(check({ ...added, version: "1.0.1", lock: { version: "1.0.1", surface: ["ctx a", "ctx b"] }, changelog: "## 1.0.1\n" })).join("\n"), /minor 를 올린다/);
  assert.deepEqual(apiErrors(check({ ...added, version: "1.1.0", lock: { version: "1.1.0", surface: ["ctx a", "ctx b"] }, changelog: "## 1.1.0\n" })), []);
});

test("표면이 바뀌면 잠금 파일의 버전도 지금 버전이어야 하고, 버전은 기준보다 낮아질 수 없다", () => {
  assert.match(apiErrors(check({ base: base(["ctx a"]), version: "1.1.0", changelog: "## 1.1.0\n" })).join("\n"), /api\.lock\.json version 1\.0\.0: 표면이 바뀌었으니 지금 버전\(1\.1\.0\)/);
  assert.match(apiErrors(check({ base: base(["ctx a", "ctx b"], "1.2.0") })).join("\n"), /기준\(1\.2\.0\)보다 낮다/);
  // 표면이 그대로면 patch 만 올려도 되고 잠금 파일 버전은 그대로 둔다
  assert.deepEqual(apiErrors(check({ base: base(["ctx a", "ctx b"]), version: "1.0.1", changelog: "## 1.0.1\n" })), []);
});

test("1.0 전(기준이 0.x)에는 이름이 바뀌어도 버전을 요구하지 않는다", () => {
  assert.deepEqual(apiErrors(check({ base: base(["ctx old"], "0.1.0"), version: "0.1.0", lock: { version: "0.1.0", surface: ["ctx a", "ctx b"] }, changelog: "## 0.1.0\n" })), []);
  assert.deepEqual(apiErrors(check({ base: base(["ctx old"], "0.1.0") })), [], "0.x → 1.0.0 으로 올리는 PR");
});

test("잠금 파일의 버전은 지금 버전보다 높을 수 없다 (기준과 비교하지 않을 때도 본다)", () => {
  assert.match(apiErrors(check({ lock: { version: "1.2.0", surface: ["ctx a", "ctx b"] } })).join("\n"), /api\.lock\.json version "1\.2\.0": 지금 버전\(1\.0\.0\) 이하/);
  assert.match(apiErrors(check({ lock: { version: "x", surface: ["ctx a", "ctx b"] } })).join("\n"), /api\.lock\.json version "x"/);
});

test("버전 꼴", () => {
  assert.deepEqual(parseVersion("1.20.3"), [1, 20, 3]);
  assert.equal(parseVersion("v1.2.3"), undefined);
  assert.equal(parseVersion("1.2"), undefined);
});
