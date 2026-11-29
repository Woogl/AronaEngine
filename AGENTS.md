# AronaEngine — 에이전트 작업 규칙

> 작업 규칙의 원본은 이 파일과 [docs/rules/](docs/rules/) 다. `CLAUDE.md` 등 도구별 파일은 이 파일을 가리키기만 하고, 규칙은 여기와 주제 문서만 고친다.
> 이 파일에는 핵심 규칙과 목차만 둔다 (`npm run docs:size` 가 길이를 막는다). 자세한 내용은 아래 목차의 주제 문서에 쓰고, 그 작업을 할 때만 읽는다.

이 저장소는 **AI가 100% 작성·검증하는** 브라우저 게임 엔진이다. 사람은 자연어로 요청하고, AI는 아래 규칙으로 작업한다.

## 핵심 원칙
1. **게임 정의는 `games/<id>/game.json` + 항목 폴더(`prefabs/` 등)가 단일 진실 원천(SSOT)이다** (`game.gen.json` 은 생성물). 수치·프리팹·시스템 순서·HUD 는 전부 여기. TS 코드에 매직 넘버를 두지 않는다.
2. **시뮬레이션은 결정론적이다.** sim 층·게임 코드에서 `Math.random`·`Date`·`performance`·`setTimeout`/`setInterval`·DOM 금지 (`npm run deps`). 난수는 `ctx.rng`, 시간은 `ctx.dt`/`state.tick`·`sceneTick`. 입력은 액션 이름·정수 토큰(`@x,y`·`~x,y`) 배열로만 들어간다 (멀티플레이 대비, [code.md](docs/rules/code.md)).
3. **상태(State)는 JSON 직렬화·해시 가능해야 한다.** 함수·클래스 인스턴스·Map/Set 금지. 엔티티는 `state.ecs` (아키타입 테이블 + 열 배열), 전역 값은 `state.vars`.
4. **엔진 핵심 · 기능 모듈 · 게임 규칙 세 칸.** 나누는 기준은 쓰는 게임 수가 아니라 **장치냐 행동이냐**다. 엔진 핵심 = 어느 장르든 그 위에 짓는 장치(이동·충돌·중력·타일 충돌·애니메이션·부모 따라가기·`ctx.spawn`·그리기), 지금 쓰는 게임이 적어도 핵심에 둔다. 기능 모듈 = 게임 행동 하나씩(예: 점프 조작·순찰·밟기·스폰·탄막 패턴), `modules/<이름>/` 에 두고 게임은 game.json `systems` 에 `{ "use": 이름 }` 으로 적기만 해서 켜며(import 없음) 자유롭게 섞는다. 게임 규칙 = 그 게임만 쓰는 것(점수·승패·맞으면 생기는 일), `games/<id>/systems.ts` 에 쓴다 (수치는 game.json `with`·`vars`). 장르는 따지지 않는다. **처음엔 늘 게임에 쓰고, 두 번째 게임이 같은 기능을 쓸 때 모듈로 올린다** (미리 올리지 않는다, 올리면 `npm run schema`).
5. **시뮬레이션과 렌더링을 분리한다.** 렌더러는 State 를 읽기만 하고, 시뮬레이션 코드는 Canvas/DOM 을 모른다. `engine/sim/draw.ts` 가 그리기 목록을 만들고 렌더러는 **WebGPU 하나**다 (폴백 없음, 미지원 브라우저는 안내). 새 그림은 draw.ts 의 기존 명령 조합으로, 3D 는 `mesh` 명령 하나로 낸다.
6. **한 가지 일에는 한 가지 방법.** 엔진 공개 API 는 기본 동작(생성·삭제, 이벤트, 타이머, 입력 읽기 등)마다 길이 하나다. 별칭·편의 함수·같은 일을 하는 두 번째 API 를 만들지 않는다. 새 방식이 옛 방식을 대신하면 **같은 PR 에서 모든 사용처를 옮기고 옛 방식을 지운다** (호환 코드 없음. 공개 이름이 사라지면 major 버전을 올리고, game.json 형식이 바뀌면 `npm run migrate` 가 옛 게임을 옮긴다). 게임 고유 로직은 자유다.
   - **기존 방식이 틀렸거나 확장을 막을 때:** 억지로 끼워 맞추지도, 나란히 새 길을 내지도 않는다. 막히는 구체적 사례와 함께 대체안을 이슈로 제안하고, 승인되면 대체 PR 이 사용처를 모두 옮기고 옛 방식을 지운다.
7. **검증을 약화해서 통과시키지 않는다.** 실패하면 코드를 고친다. 기준치는 `baseline.json`, 기존 값을 바꾸거나 지우면 CI 가 `baseline-change` 라벨을 요구하고 **라벨은 사람만 붙인다** (AI 는 붙이지도 떼지도 않는다). 검사 코드(CI·lint·deps·baseline·계약 테스트·scripts)를 바꾸면 독립 리뷰가 검증 약화가 없음을 명시적으로 확인한다. 자세한 내용은 [testing.md](docs/rules/testing.md).

## 목차 (그 작업을 할 때 읽는다)
| 언제 | 문서 |
|---|---|
| 게임을 만들거나 game.json·항목 파일을 고칠 때 (폴더 구조·새 게임·레시피) | [docs/rules/game.md](docs/rules/game.md) |
| game.json 기본 기능(컴포넌트·입력·화면·소리)을 쓸 때 | [docs/rules/game-2d.md](docs/rules/game-2d.md) |
| 타일맵·2D 물리(플랫포머·탑다운)를 쓸 때 | [docs/rules/game-tiles.md](docs/rules/game-tiles.md) |
| 3D 씬(입체·카메라·빛·지형)을 쓸 때만 | [docs/rules/game-3d.md](docs/rules/game-3d.md) |
| 그림(스프라이트·벡터·look·트윈·뼈대)·애니메이션·파티클·배경 연출을 쓸 때 | [docs/rules/game-art.md](docs/rules/game-art.md) |
| 씬(타이틀·스테이지·결과 화면)·씬 겹치기(일시정지·인벤토리)·UI(스타일·키트·버튼·글자)·모바일 터치 조작·대사·다국어 글을 쓸 때 | [docs/rules/game-flow.md](docs/rules/game-flow.md) |
| engine·tools·systems.ts 코드를 고칠 때 (의존 방향·레시피·시스템 작성·ECS) | [docs/rules/code.md](docs/rules/code.md) |
| 파일·타입·함수·game.json 항목 이름을 지을 때 | [docs/rules/naming.md](docs/rules/naming.md) |
| 검사 명령·검증 기준·브라우저 스모크·버그 재현·디버그 API | [docs/rules/testing.md](docs/rules/testing.md) |
| 작업 시작(선점·worktree)·PR·리뷰·머지·배포 | [docs/rules/merge.md](docs/rules/merge.md) |
| 빌트인 시스템 파라미터·빌트인 컴포넌트 | `schema/systems.md` (생성물, 없으면 `npm run schema`) |
| game.json 필드 한눈에 보기 | `schema/game.schema.md` (생성물) |
| `ctx`·import 하는 엔진 함수·`__engine` 을 이름으로 찾을 때 | `schema/api.md` (생성물, 필요한 줄만) |

## 매번 지킬 것
- **시작 전:** `gh issue list --label in-progress` 로 겹치는 작업을 보고, 이슈로 선점하고, 최신 main 에서 브랜치 하나 + 새 폴더(worktree) 하나로 일한다. 다른 작업이 쓰는 폴더에서 브랜치를 바꾸거나 커밋하지 않는다.
- **바꿀 때마다:** [testing.md](docs/rules/testing.md) 의 작업 루프를 돈다 (`npm run check` + `sim`·`smoke`·`thumbs`). 스크린샷은 직접 열어 화면을 눈으로 확인한다. 어디를 볼지 모르면 `npm run map`.
- **머지 전:** 작성자와 분리된 리뷰어가 diff 를 리뷰하고 **검증 약화**와 **억지 끼워 맞추기**를 따로 보고한다. 리뷰가 깨끗하면 AI 가 자동 머지를 켜고(CI 통과 시 GitHub 가 머지, 폴링 안 함) 머지되면 한 줄로 알린다 (예외는 [merge.md](docs/rules/merge.md)).
- **테스트 뒤:** 테스트용으로 띄운 브라우저·탭·개발 서버는 끝나면 닫는다.
- **같은 개념은 엔진·game.json·문서에서 같은 이름**을 쓴다.
- **문서 크기:** 작업별 문서 묶음(`tools/docs-size.ts`)마다 4만 토큰, 이 파일은 한 화면. 늘릴 때는 중복부터 줄이고 자세한 내용은 주제 문서로.

## CI 가 막는 규칙 (메시지를 보고 고친다)
- `npm run lint`: `any`·억제 주석(`@ts-…`·`eslint-disable`·`biome-ignore` 등)·테스트 건너뛰기(`test.skip/only/todo`·`{ skip }`·`t.skip()`)·클래스 상속 금지.
- `npm run deps`: 의존 방향 (sim 은 sim 만, 게임은 엔진 공개 API 만). `npm run naming`: 코드 이름 규칙.
- `npm run map -- --check`: engine·tools 새 파일 첫 줄 `// 하는 일` 주석. `npm run layout`: 게임 폴더 구조.
- `npm run format:check`: games/ JSON 정규 포맷 (고칠 때는 `npm run format`). `npm run docs:size`: 문서 크기·이 파일 길이·목차 링크.
- `npm run api`: 공개 이름이 바뀌면 `--update` + 조각 `changes/<이름>.md` (사라지면 major, 생기면 minor). PR 은 버전·CHANGELOG 를 안 고친다 ([merge.md](docs/rules/merge.md)).
- `npm run baseline`: `baseline.json` 기존 값 변경·삭제 시 `baseline-change` 라벨 요구.
