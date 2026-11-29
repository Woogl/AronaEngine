// 변경 조각 → 버전: 조각 꼴 검사, 가장 큰 단계로 올리기, 변경 로그 맨 위에 항목 넣기.
import assert from "node:assert/strict";
import { test } from "node:test";
import { addEntry, bump, highest, parseFragment, readFragments } from "./release.ts";

test("조각: 첫 줄이 단계, 나머지가 변경 로그 글", () => {
  assert.deepEqual(parseFragment("a.md", "minor\n- 새 것\n"), { file: "a.md", level: "minor", body: "- 새 것" });
  assert.deepEqual(parseFragment("a.md", "major\r\n요약\r\n- 지움\r\n"), { file: "a.md", level: "major", body: "요약\n- 지움" });
  assert.match(String(parseFragment("a.md", "Minor\n- x")), /첫 줄은 major·minor·patch/);
  assert.match(String(parseFragment("a.md", "patch\n\n")), /변경 로그 글이 있어야/);
});

test("폴더 읽기: 이름 순, 이름·꼴 오류를 모은다, 폴더가 없으면 빈 목록", () => {
  const files: Record<string, string> = { "changes/b.md": "patch\n- b", "changes/a.md": "minor\n- a", "changes/Bad Name.md": "patch\n- x", "changes/c.md": "huge\n- c" };
  const r = readFragments("changes", () => Object.keys(files).map((p) => p.slice(8)), (p) => files[p]!);
  assert.deepEqual(r.fragments.map((f) => f.file), ["a.md", "b.md"]);
  assert.equal(r.errors.length, 2);
  assert.deepEqual(readFragments("no-such-dir-here"), { fragments: [], errors: [] });
});

test("가장 큰 단계로 한 번만 올린다", () => {
  assert.equal(highest(["patch", "minor", "patch"]), "minor");
  assert.equal(highest([]), undefined);
  assert.equal(bump("1.11.3", "patch"), "1.11.4");
  assert.equal(bump("1.11.3", "minor"), "1.12.0");
  assert.equal(bump("1.11.3", "major"), "2.0.0");
  assert.throws(() => bump("1.2", "patch"));
});

test("변경 로그: 첫 버전 항목 앞에 새 항목을 넣는다", () => {
  const log = "# 변경 로그\n\n설명\n\n## 1.0.0\n- 처음\n";
  const frags = [{ file: "a.md", level: "minor" as const, body: "- 가" }, { file: "b.md", level: "patch" as const, body: "- 나" }];
  assert.equal(addEntry(log, "1.1.0", frags), "# 변경 로그\n\n설명\n\n## 1.1.0\n- 가\n- 나\n\n## 1.0.0\n- 처음\n");
  assert.equal(addEntry("# 로그\n", "1.0.0", frags.slice(0, 1)), "# 로그\n\n## 1.0.0\n- 가\n\n");
});
