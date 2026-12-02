# 작업 시작·PR·머지

> 작업을 시작하거나 PR 을 열고 머지할 때 읽는다.

## 시작
- **작업 하나 = 이슈 하나 = 브랜치 하나 = worktree 하나:** `git fetch origin && git worktree add ../AronaEngine-<짧은이름> -b <브랜치> origin/main` → 그 폴더에서 `npm ci`. 다른 작업의 폴더에서 커밋하지 않는다. 머지되면 worktree 를 지운다.
- **선점:** `gh issue list --label in-progress` 에 겹치는 작업이 있으면 그 이슈에서 조율하고, 없으면 `gh issue create --label in-progress --title "[영역] 할 일"`. PR 본문에 `Closes #<번호>`. 그만두면 라벨을 뗀다.

## PR
- 올리기 전에 `npm run verify` 가 통과한다 (썸네일·모든 게임 스모크·브라우저 간 해시는 PR CI 가 본다).
- PR 은 작게, 한 단계에 하나. 생성물(`schema/`·`dist/`)은 커밋하지 않고, JSON 은 손으로 맞추지 않고 `npm run format`.
- 버전·`CHANGELOG.md` 는 고치지 않는다. 사람이 알아야 할 변경이면 `changes/<짧은이름>.md` 하나: 첫 줄 `major`·`minor`·`patch`, 다음 줄부터 `- ` 항목.
- main 은 충돌이 날 때만 받는다 (`git merge origin/main` → 충돌 해결 → `npm run check` → push).

## 리뷰·머지
- **작성자와 분리된 리뷰어**(작성자의 추론을 이어받지 않는 새 서브에이전트, `/code-review` 등)가 리뷰한다. 실제 문제는 고치고 PR 에 결과(찾은 것·고친 것·남긴 것)를 요약한다. 리뷰어는 두 가지를 따로 보고한다:
  - **검증 약화** (없으면 "없음"): 테스트·단언의 삭제나 완화, 기준치·시드 수 축소, 검사 건너뛰기, 검사 코드(ci.yml·contract.ts·lint.ts·deps.ts·baseline.ts·package.json scripts) 변경 (바뀌었으면 약화 없음의 근거), `continue-on-error`·`|| true` 같은 실패 숨기기.
  - **억지 끼워 맞추기:** 기존 API 를 돌아가는 어색한 우회, 같은 일을 하는 두 번째 길.
- **자동 머지:** 리뷰가 깨끗한 뒤에만 켠다 (`gh pr merge <번호> --auto --merge`). CI 를 폴링하지 않는다. 켠 뒤 다시 push 해야 하면 먼저 끄고 (`--disable-auto`) push → 새 diff 리뷰가 깨끗하면 다시 켠다. `recheck.yml` 이 새 main 과 합쳐 깨졌다며 자동 머지를 끄면 main 을 받아 고친다.
- 머지 뒤 main CI 가 깨지면 그 PR 작성자가 다른 일보다 먼저 고친다. 사람이 "되돌려" 라고 하면 바로 되돌린다.
- **사람 확인 뒤 머지:** `baseline-change` 라벨(사람만 붙인다)이 필요한 PR (`baseline.json` 기존 값을 바꾸거나 지움), 원칙·큰 구조를 바꾸는 변경. 확인을 요청할 때 어떤 규칙 때문인지 함께 적는다.
- 남의 커뮤니티 게임 PR 에는 자동 머지를 켜지 않고 그 코드를 사람의 PC 에서 돌리지 않는다. 릴리스·배포·커뮤니티 PR 자동 머지는 [debug-ops.md](../reference/debug-ops.md).
