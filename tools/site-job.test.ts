// .github/workflows/ci.yml 의 배포 빌드(site 작업)는 게임 코드를 실행하지 않는다: 머지된 커뮤니티 코드가 배포 페이지를 바꾸지 못하게.
// npm 스크립트는 pre/post 훅(예: prebuild 의 조립)이 커뮤니티 systems.ts 를 읽으므로 site 에서는 npm run 을 쓰지 않고 node 로 도구를 바로 부른다.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

test("site 작업: 설치 스크립트 끔·npm 캐시 없음·npm run 없음·조립은 --site, 배포는 site 다음", () => {
  const yml = readFileSync(".github/workflows/ci.yml", "utf8");
  const site = /\n {2}site:\n([\s\S]*?)\n {2}deploy:\n/.exec(yml)?.[1];
  assert.ok(site, "ci.yml 에 site 작업이 deploy 앞에 있다");
  const runs = [...site.matchAll(/^\s*(?:- )?run: (.+)$/gm)].map((m) => m[1].replace(/\s+#.*$/, ""));
  assert.ok(runs.includes("npm ci --ignore-scripts"), "설치 스크립트(postinstall 의 조립)를 끈다");
  assert.ok(!/cache:/.test(site), "검사 단계가 저장한 npm 캐시를 쓰지 않는다");
  // 여러 줄 run 블록 안까지 보도록 작업 전체 줄을 본다 (주석 제외)
  for (const line of site.split("\n").map((l) => l.replace(/#.*$/, "")))
    assert.ok(!/\bnpm run\b|\bnpm (test|start|build)\b/.test(line), `npm 스크립트 대신 node 로: ${line.trim()}`);
  assert.ok(runs.some((r) => r.includes("node tools/assemble.ts --site ")), "커뮤니티 코드 없이 조립");
  assert.ok(runs.some((r) => r.startsWith("node tools/build.ts")), "빌드");
  assert.match(yml, /\n {2}deploy:\n {4}needs: site\n/, "배포는 site 가 만든 페이지만");
  assert.ok(!/upload-pages-artifact/.test(yml.slice(0, yml.indexOf("\n  site:\n"))), "검사 단계(check)는 배포 페이지를 올리지 않는다");
});
