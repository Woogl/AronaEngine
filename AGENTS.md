# AronaEngine — 에이전트 작업 규칙

> 작업 규칙의 원본은 이 파일과 [docs/rules/](docs/rules/) 다 (`CLAUDE.md` 등 도구별 파일은 여기를 가리키기만 한다). 꼭 읽을 문서는 작게 두고 (`npm run docs:size` 가 막는다), 기능마다 쓰는 법은 [docs/reference/](docs/reference/)·생성 문서 `schema/` 에서 필요할 때만 찾는다.

이 저장소는 **AI가 100% 작성·검증하는** 브라우저 게임 엔진이다. 사람은 자연어로 요청하고, AI는 아래 규칙으로 작업한다.

## 핵심 원칙
1. **게임 정의는 `games/<분류>/<id>/game.json` + 항목 폴더가 단일 진실 원천이다.** 수치·프리팹·시스템 순서·HUD 는 여기, TS 에 매직 넘버를 두지 않는다.
2. **시뮬레이션은 결정론적이다.** sim·게임 코드에서 `Math.random`·`Date`·타이머·DOM 금지 (`npm run deps`). 난수는 `ctx.rng`, 시간은 틱. 입력은 액션 이름·토큰 배열로만.
3. **State 는 JSON 직렬화·해시 가능하다.** 함수·클래스·Map/Set 금지. 엔티티는 `state.ecs`, 전역 값은 `state.vars`.
4. **엔진 핵심 · 기능 모듈 · 게임 규칙.** 핵심 = 어느 장르든 쓰는 장치, 모듈 = 게임 행동 하나(`modules/<이름>/`, game.json `{ "use": 이름 }` 으로 켬), 게임 규칙 = 그 게임만 (`systems.ts`). **처음엔 늘 게임에 쓰고, 두 번째 게임이 같은 기능을 쓸 때 모듈로 올린다.**
5. **시뮬레이션과 렌더링을 분리한다.** 렌더러는 State 를 읽기만 한다. 렌더러는 WebGPU 하나.
6. **한 가지 일에는 한 가지 방법.** 별칭·두 번째 API 를 만들지 않는다. 새 방식이 옛 방식을 대신하면 같은 PR 에서 모든 사용처를 옮기고 옛 방식을 지운다 (game.json 형식이 바뀌면 `npm run migrate`). 기존 방식이 막으면 억지로 끼워 맞추지 말고 이슈로 대체안을 제안한다.
7. **검증을 약화해서 통과시키지 않는다.** 실패하면 코드를 고친다. `baseline.json` 기존 값 변경은 사람만 붙이는 `baseline-change` 라벨이 필요하다. 검사 코드를 바꾸면 독립 리뷰가 약화 없음을 확인한다.

## 꼭 읽을 문서 (그 작업을 할 때만)
| 언제 | 문서 |
|---|---|
| 게임을 만들거나 고칠 때 | [docs/rules/game.md](docs/rules/game.md) + [docs/rules/code.md](docs/rules/code.md) |
| engine·modules·tools 코드를 고칠 때 | [docs/rules/engine.md](docs/rules/engine.md) + [docs/rules/code.md](docs/rules/code.md) |
| 검사 명령·브라우저 스모크·버그 재현·디버그 API | [docs/rules/testing.md](docs/rules/testing.md) |
| 작업 시작(선점·worktree)·PR·리뷰·머지·배포 | [docs/rules/merge.md](docs/rules/merge.md) |

기능 쓰는 법(그림·씬·UI·타일·3D 등)과 시스템·필드·`ctx` 목록은 **찾아보기**다: [game.md](docs/rules/game.md) 끝의 표에서 필요한 것만 연다.

## 매번 지킬 것
- **시작 전:** `gh issue list --label in-progress` 로 겹치는 작업을 보고, 이슈로 선점하고, 최신 main 에서 브랜치 하나 + 새 폴더(worktree) 하나로 일한다.
- **바꿀 때마다:** `npm run check` + `sim`·`smoke`·`thumbs`. 스크린샷은 직접 열어 본다. 어디를 볼지 모르면 `npm run map`.
- **머지 전:** 작성자와 분리된 리뷰어가 **검증 약화**와 **억지 끼워 맞추기**를 따로 보고한다. 깨끗하면 자동 머지를 켜고 머지되면 한 줄로 알린다 (예외는 merge.md).
- **테스트 뒤:** 띄운 브라우저·탭·개발 서버는 닫는다.
- **이름·형식은 검사가 맡는다:** `npm run naming`·검증기·`npm run format` 이 막는 것은 오류 메시지를 보고 고친다. 같은 개념은 엔진·game.json·문서에서 같은 이름.
- **문서:** 꼭 읽을 문서에 기능 하나하나의 설명을 더하지 않는다 (찾아보기 문서나 코드·스키마 설명에 쓴다). 생성 문서에 있는 설명은 다시 쓰지 않는다.

## CI 가 막는 것 (메시지를 보고 고친다)
`lint`(any·억제 주석·테스트 건너뛰기·클래스 상속) · `deps`(의존 방향·결정론) · `naming` · `map -- --check`(새 파일 첫 줄 `// 하는 일`) · `layout`(게임 폴더 구조) · `format:check` · `docs:size` · `api`(공개 이름이 바뀌면 `--update` + `changes/<이름>.md`, PR 은 버전·CHANGELOG 를 안 고친다) · `baseline`.
