# 동시 작업·PR·머지·배포

> 작업을 시작하거나(선점·브랜치) PR 을 열고 머지할 때 읽는다.

## 동시 작업 (여러 AI·사람이 한 저장소에서)
- **작업 하나 = 이슈 하나 = 브랜치 하나 = worktree 하나.** 다른 작업이 쓰는 폴더에서 브랜치를 바꾸거나 커밋하지 않는다. 최신 main 에서 새 폴더를 만든다: `git fetch origin && git worktree add ../AronaEngine-<짧은이름> -b <브랜치> origin/main` → 그 폴더에서 `npm ci`. 머지되면 `git worktree remove ../AronaEngine-<짧은이름>`.
- **선점(claim):** 시작 전에 `gh issue list --label in-progress` 를 본다. 건드릴 영역이 겹치는 이슈가 열려 있으면 시작하지 말고 그 이슈에 댓글로 조율한다. 겹치지 않으면 `gh issue create --label in-progress --title "[영역] 할 일" --body "브랜치: …, 건드릴 파일: …"` (영역: `engine`(engine 코어·types·schema), `systems`(engine/sim/systems.ts), `render`(렌더·소리·입력·브라우저), `tools`, `ci`, `docs`(AGENTS·docs·README), `game:<id>`). PR 본문에 `Closes #<번호>` 를 넣어 머지 때 선점이 풀리게 한다. 그만두면 `in-progress` 라벨을 떼고 이유를 댓글로 남긴다.
- **충돌 줄이기:** 공용 파일(`types.ts`·`schema.ts`·`systems.ts`·AGENTS.md·docs/rules)은 작게 따로 고친다. 생성물(`schema/`, `dist/`)은 커밋하지 않는다 (main 을 merge 한 뒤에는 `npm run schema`). JSON 은 손으로 맞추지 말고 `npm run format` (충돌을 푼 뒤에도). 같은 엔진 핵심 파일을 고치는 작업은 작업을 나눠 주는 쪽(코디네이터)이 차례로 돌린다 (한쪽이 머지된 뒤 다음을 시작).

## PR 과 머지
- **버전·변경 로그는 조각으로:** PR 은 package.json 버전·`CHANGELOG.md` 를 고치지 않는다. 사람이 알아야 할 변경이면 `changes/<짧은이름>.md` 하나를 더한다: 첫 줄 `major`·`minor`·`patch`, 다음 줄부터 변경 로그 글 (`- ` 항목). 공개 이름이 생기면 minor, 사라지면 major 조각이 있어야 `npm run api` 가 통과한다. 버전은 따로 낸 **release PR** 이 올린다: 최신 main 에서 `npm run release` (가장 큰 단계만큼 버전을 올리고 CHANGELOG.md 에 넣은 뒤 조각을 지운다) → 이 변경만 담은 PR (리뷰는 diff 가 release 결과뿐인지만 본다). 조각이 쌓이면 예약 작업이나 아무 스레드가 낸다. 남의 조각은 충돌을 풀 때도 고치거나 지우지 않는다 (`npm run api` 가 막는다).
- PR 은 작게, 한 단계에 하나. CI(`check` 잡)가 통과해야 머지된다 (main 보호). 브랜치가 main 최신일 필요는 없다: main 을 받아오는 건 **충돌이 날 때만** (`git fetch origin && git merge origin/main` → 충돌 해결 → `npm run check` → push). 머지 뒤 main CI 가 합친 결과를 다시 검사한다.
- **작성자와 분리된 리뷰어**는 작성자의 추론을 이어받지 않는 리뷰(새 서브에이전트, `/code-review` 등)다. 실제 문제는 고치고, PR 에 리뷰 결과(찾은 것·고친 것·남긴 것)를 요약한다.
- 리뷰어는 반드시 **검증 약화**를 따로 확인하고 결과를 보고한다 (없으면 "없음"): 테스트·단언의 삭제나 완화, 기준치·시드 수 축소, 검사 건너뛰기, CI 단계·린트 규칙·검사 코드(ci.yml·contract.ts·lint.ts·deps.ts·baseline.ts·package.json scripts) 변경 (바뀌었으면 "약화 없음" 인지 근거와 함께), `continue-on-error`·`|| true` 같은 실패 숨기기. **억지 끼워 맞추기**(기존 API 를 돌아가는 어색한 우회, 같은 일을 하는 두 번째 길)도 따로 보고한다.
- **AI 가 머지한다 (자동 머지):** 독립 리뷰에서 실제 문제가 없거나 모두 고침 + 검증 약화 없음이 확인된 **뒤에만** 자동 머지를 켠다 (`gh pr merge <번호> --auto --merge`, 방식은 merge commit). CI 를 기다리며 폴링하지 않는다. 켠 뒤 **무엇이든** 다시 push 해야 하면 (리뷰 지적·CI 실패·충돌 해결 merge 포함) 먼저 끄고 (`--disable-auto`, GitHub 는 CI 실패·충돌에도 끄지 않는다) push → 새 diff 리뷰가 깨끗하면 다시 켠다. 사람이 "되돌려" 라고 하면 바로 되돌린다.
- 머지 뒤 main CI 가 깨지면 그 PR 작성자가 다른 작업보다 먼저 고치는 PR 을 낸다.
- **커뮤니티 게임 PR** (다른 사람이 `community/<id>/` 를 더하거나 고치는 PR, [CONTRIBUTING.md](../../CONTRIBUTING.md)): 독립 리뷰 없이 `community-merge.yml` 이 자동 머지한다. 조건(`tools/community-merge.ts`): 그 PR 최신 커밋의 CI 성공, 바뀐 파일이 모두 `community/<id>/` 하나 안, 새 게임은 author = PR 을 연 사람, 있던 게임은 main 의 author = PR 을 연 사람이고 author 를 안 바꿈. 어긋나면 머지하지 않고 실행 기록에 까닭을 남긴다 (관리자가 본다). AI 는 남의 커뮤니티 PR 에 자동 머지를 켜지 않는다. 남의 테스트·봇은 Node 에서 제한 없이 돌므로 사람의 PC 에서 `npm run check`·`sim` 을 돌리지 않는다 (클라우드 컨테이너나 CI 에서만). 엔진 변경이 커뮤니티 게임을 함께 고치는 것(migrate 등)은 보통 PR 이다. 엔진을 바꿀 때 커뮤니티 게임도 `npm run check` 를 통과해야 하고, 깨지면 그 PR 이 함께 고친다.
- 예외 (사람 확인 후 머지, 자동 머지도 확인 뒤에 켠다): `baseline-change` 라벨이 필요한 PR, 방향을 바꾸는 변경 (원칙·큰 구조). 확인을 요청할 때는 **어떤 규칙 때문인지**와 그 규칙에 걸린 변경을 함께 적는다. 로드맵([docs/roadmap.md](../roadmap.md))은 작업에 필요하면 AI 가 고치고 PR 과 알림에 무엇을 바꿨는지 적는다.

## 배포
main 에 머지되면 CI(`.github/workflows/ci.yml`)가 검사(`check`)를 통과한 커밋을 `site` 가 다시 빌드하고 `deploy` 가 GitHub Pages 에 배포한다 (`/` = 게임 목록, `/<game>.html`). `check` 는 커뮤니티 게임 코드를 실행하므로 `site` 는 게임 코드를 실행하지 않고, `check` 에서 썸네일 PNG·커뮤니티 게임 전용 이벤트 이름만 데이터로 받는다.
- **댓글** (`tools/comments.ts`, giscus): 페이지마다 이 저장소 Discussions 의 Announcements 분류에 토론 하나 (게임 id, 목록은 `gallery`). 저장소 이름·분류를 바꾸면 https://giscus.app 에서 번호를 다시 받아 `GISCUS` 를 고친다.
- **사람 플레이 기록 수집** (`tools/records-worker.ts`, Cloudflare Workers + D1): 저장소 변수 `ARONA_RECORDS_URL` 이 있을 때만 게임 페이지가 동의한 사람의 판을 보낸다 (없으면 묻지도 보내지도 않는다). 서버 배포 명령은 `tools/records-worker.ts` 첫머리 (사람의 `CLOUDFLARE_API_TOKEN` 필요). 기록 읽기: `ARONA_RECORDS_URL=… ARONA_RECORDS_TOKEN=… npm run records:get -- <game>` → 그 빌드 커밋에서 `npm run sim -- <game> --replay tmp/records/<game>-<build>.json`.
