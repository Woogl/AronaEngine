# RuonEngine — 에이전트 작업 규칙

> 이 파일이 작업 규칙의 원본이다. `CLAUDE.md` 등 도구별 파일은 이 파일을 가리키기만 한다. 규칙은 여기만 고친다.

이 저장소는 **AI가 100% 작성·검증하는** 브라우저 게임 엔진이다. 사람은 자연어로 요청하고, AI는 아래 루프로 작업한다.

## 핵심 원칙
1. **게임 정의는 `games/<id>/game.json` + 항목 폴더(`prefabs/` 등)가 단일 진실 원천(SSOT)이다** (조립 결과 `game.gen.json` 은 생성물). 수치·프리팹·시스템 순서·HUD는 전부 여기. TS 코드에 매직 넘버를 두지 않는다.
2. **시뮬레이션은 결정론적이다.** sim 층·게임 코드에서 `Math.random`, `Date`, `performance`, `setTimeout`/`setInterval`, DOM 금지 (`npm run deps` 가 막는다). 난수는 `ctx.rng`, 시간은 `ctx.dt`/`state.tick`.
3. **상태(State)는 JSON 직렬화 가능해야 한다.** 함수·클래스 인스턴스·Map/Set 금지. 엔티티는 `state.ecs` (아키타입 테이블 + 열 배열), 전역 값은 `state.vars`.
4. **빌트인 시스템으로 먼저 표현하고**, 불가능할 때만 `games/<id>/systems.ts` 에 게임 전용 시스템을 추가한다. 여러 게임에 쓸 만하면 `engine/systems.ts` 로 올리고 `npm run schema` 로 카탈로그를 다시 만든다.
5. **시뮬레이션과 렌더링을 분리한다.** 렌더러는 State 를 읽기만 하고, 시뮬레이션 코드는 Canvas/DOM 을 모른다. 그리기는 `engine/draw.ts` 가 State 를 그리기 목록(사각형·원·스프라이트·그라데이션·글자)으로 만들고, 렌더러는 **WebGPU 하나**다 (Canvas2D 폴백 없음, WebGPU 없는 브라우저는 안내 화면). 새 그림 요소는 먼저 draw.ts 의 기존 명령 조합으로 만든다. 3D 는 나중에 같은 WebGPU 위에 올린다. 스모크·썸네일은 WebGPU 로 돈다 (CI 리눅스는 소프트웨어 WebGPU, Windows 는 설치된 Edge).
6. **"재밌다/밸런스 맞다"는 봇 수치로 말한다.** 밸런스 변경 시 `npm run sim` 결과(승률·생존시간)를 전후로 보고한다.
7. **한 가지 일에는 한 가지 방법.** 엔진 공개 API 는 기본 동작(생성·삭제, 이벤트, 타이머, 입력 읽기 등)마다 길이 하나다. 별칭·편의 함수·같은 일을 하는 두 번째 API 를 만들지 않는다. 1.0 전에는 새 방식이 옛 방식을 대신하면 **같은 PR 에서 모든 사용처를 옮기고 옛 방식을 지운다** (호환 코드 없음). 게임 고유 로직은 자유다.
   - **기존 방식이 틀렸거나 확장을 막을 때:** 억지로 끼워 맞추지도, 나란히 새 길을 내지도 않는다. 막히는 구체적 사례와 함께 대체안을 이슈로 제안하고, 승인되면 대체 PR 이 사용처를 모두 옮기고 옛 방식을 지운다.
8. **검증을 약화해서 통과시키지 않는다.** 테스트 기준치(봇 승률·시드·한계값)는 `baseline.json` 에 두고 테스트는 `baseline(id)`(`contract.ts`)로 읽는다. 기존 값을 바꾸거나 지우거나 검증을 정하는 파일(`tools/baseline.ts` 의 `GUARDED`: ci.yml·contract.ts·lint.ts·deps.ts·package.json)을 고치면 CI 가 PR 의 `baseline-change` 라벨을 요구한다 (새 게임 값 추가는 그냥 통과). **라벨은 사람만 붙인다** (AI 는 붙이지도 떼지도 않는다. 강제 장치가 아닌 약속이며, 테스트 파일의 단언 변경과 함께 리뷰어와 사람의 머지 승인이 최종 방어선이다). 억제 주석(`@ts-…`, `eslint-disable`, `biome-ignore` 등)과 테스트 건너뛰기(`test.skip/only/todo`, `{ skip }`, `t.skip()`)는 `npm run lint` 가 막는다. 실패하면 코드를 고친다.

## 코드 구조 규칙
- **어디를 볼지 모르면 먼저 `npm run map`.** engine·tools 의 새 파일은 첫 줄에 `// 하는 일` 한 줄 주석을 쓴다 (없으면 CI 실패). 400줄을 넘으면 경고: 역할별로 쪼갠다.
- **의존 방향** (`tools/deps.ts`, CI): 엔진 파일은 `ENGINE` 표에 층(sim/browser/test)으로 분류한다. sim 은 sim 만 import 하고 DOM 전역(window·document…)을 쓰지 않는다. engine → games·tools·npm 패키지 금지, `node:` 는 test 층만. 게임은 `GAME_API`(main.ts 는 `MAIN_API`, 테스트는 `contract.ts` 도)만 import 하고 다른 게임·tools 를 모른다. 넓혀야 하면 그 표만 고치는 작은 PR 을 따로 연다.
- **이름:** 파일은 소문자 케밥(`render-webgpu.ts`), 테스트는 대상 옆 `<대상>.test.ts`. 코드: 타입·인터페이스는 PascalCase(`GameDef`), 함수·변수·시스템·Op 은 camelCase(`moveAndCollide`), 모듈 최상위의 고정 표·한계값·정규식 const 만 UPPER_SNAKE(`MAX_EXTENDS_DEPTH`). game.json: 정의 항목(컴포넌트·프리팹·스프라이트·애니메이션·씬·사운드·음악·파티클, 항목 파일 이름도)은 snake_case(`rock_big`), 컴포넌트 필드·vars 는 코드에서 `"health.hp"` 처럼 쓰므로 camelCase(`jumpBuf`), 액션·이벤트는 소문자 한 단어. 데이터 이름을 snake_case 로 두는 건 코드 식별자와 눈으로 구분되고 에셋 이름의 흔한 관례라서다. 코드는 `npm run naming`, game.json 은 검증기가 검사한다. 같은 개념은 엔진·game.json·문서에서 같은 이름을 쓴다 (검색 한 번에 다 나오게).

## 자주 하는 작업 (레시피)
- **게임에 컴포넌트:** game.json `components` 에 `{ 필드: 기본값 }` → 프리팹 `components` 에 붙임 → 시스템 `tag`·`"이름.필드"` 로 사용 → `npm run sim -- <id>` (검증기가 오타를 잡는다).
- **빌트인 컴포넌트:** `engine/components.ts` `BUILTIN_COMPONENTS` 에 fields·doc → 쓰는 시스템 → `npm run schema` (카탈로그에 나온다) → 테스트.
- **게임 전용 시스템:** `games/<id>/systems.ts` 에 `system(shape, 설명, run)` → `export const systems = { ...builtinSystems, 이름 }` → game.json `systems` 의 맞는 순서에 `{ "use", "with" }` → 게임 계약 테스트.
- **빌트인 시스템(승격):** `engine/systems.ts` `builtinSystems` 에 추가 (shape 가 문서·스키마를 만든다) → `gameplay.test.ts`·`features.test.ts` 에 단위 테스트 → `npm run schema` → `npm run docs:size`.
- **game.json 필드:** `types.ts` → `schema.ts` → 필요하면 `validate.ts` → `npm run schema` → 테스트.
- **새 게임:** 아래 "새 게임 만들기".

## 작업 루프 (매 변경마다)
```
npm run typecheck          # 타입
npm test                   # 정의 검증 + 결정론 + 리플레이 + 밸런스 계약
npm run sim -- <game> --bot greedy --seeds 1-20   # 봇 플레이 통계
npm run build              # dist/<game>.html 단일 파일
npm run smoke -- <game>                           # 실제 브라우저에서 실행 + 스크린샷 (dist/<game>-smoke.png)
npm run thumbs             # 게임 썸네일 dist/thumbs/<id>.png (봇 플레이를 브라우저에서 재생, 해시 일치 확인)
npm run layout             # games/<id>/ 폴더 구조 검사
npm run docs:size          # 에이전트 문서 크기 예산 검사
npm run lint               # any·억제 주석·테스트 건너뛰기 금지
npm run baseline -- --base origin/main            # 검증 기준(baseline.json·가드) 변경 확인 (CI 는 PR 마다)
npm run naming             # 코드 이름 규칙 (타입 PascalCase, 함수·변수 camelCase, 파일 케밥)
npm run deps               # 의존 방향 (sim 은 browser 를 모름, 게임은 엔진 공개 API 만)
npm run map                # 코드 지도: 파일마다 하는 일 한 줄 (--check: 첫 줄 주석 검사, 큰 파일 경고)
npm run format             # games/ 아래 JSON 을 정규 포맷으로 (검사만: npm run format:check)
```
한 번에: `npm run check` (`npm run schema` 로 생성물을 먼저 만든다). 사람이 볼 때는 `npm run dev` (http://localhost:8000, 저장하면 자동 새로고침).
브라우저 스모크는 가짜 게임패드·마우스 입력과 시작 화면 통과까지 확인한다. 처음 한 번 `npx playwright install chromium` 이 필요하다. PR 마다 GitHub Actions CI 가 같은 검사를 돌리고 스크린샷을 아티팩트로 올린다. 스크린샷은 직접 열어 화면을 눈으로 확인한다.

## PR 과 머지
- PR 은 작게, 한 단계에 하나. CI(`check` 잡)가 통과하고 브랜치가 main 최신을 포함해야 머지할 수 있다 (main 브랜치 보호).
- 머지 직전에 main 위로 다시 올린다: `git fetch origin && git rebase origin/main` → `npm run check` → `git push --force-with-lease` (자기 작업 브랜치에만).
- 머지를 요청하기 전에 **작성자와 분리된 리뷰어**(새 서브에이전트, `/code-review` 등 작성자의 추론을 이어받지 않는 리뷰)가 diff 를 리뷰한다. 실제 문제는 고치고, 머지 요청에 리뷰 결과(찾은 것·고친 것·남긴 것)를 요약한다.
- 리뷰어는 반드시 **검증 약화**를 따로 확인하고 결과를 보고한다 (없으면 "없음"): 테스트·단언의 삭제나 완화, 기준치·시드 수 축소, 검사 건너뛰기, CI 단계·린트 규칙·가드 파일 변경, `continue-on-error`·`|| true` 같은 실패 숨기기. 또 **억지 끼워 맞추기**(기존 API 를 돌아가는 어색한 우회, 같은 일을 하는 두 번째 길)도 찾은 것으로 보고한다.
- **AI 가 머지한다 (2026-11-28 결정):** CI 통과 + 독립 리뷰에서 실제 문제가 없거나 모두 고침 + 검증 약화 없음이면 작성한 AI 가 머지하고, 사람에게 무엇이 들어갔는지 한 줄로 알린다. 문제가 보이면 사람이 "되돌려" 라고 하면 바로 되돌린다.
- 예외 (사람 확인 후 머지): 검증 기준 파일이 바뀌어 `baseline-change` 라벨이 필요한 PR (라벨은 사람만 붙인다), 방향을 바꾸는 변경 (ROADMAP·원칙·큰 구조). 사람에게 확인을 요청할 때는 **어떤 규칙 때문인지**와 그 규칙에 걸린 변경 내용을 함께 적는다.

## 동시 작업 (여러 AI·사람이 한 저장소에서)
- **작업 하나 = 이슈 하나 = 브랜치 하나 = worktree 하나.** 다른 작업이 쓰는 폴더에서 브랜치를 바꾸거나 커밋하지 않는다. 최신 main 에서 새 폴더를 만든다: `git fetch origin && git worktree add ../RuonEngine-<짧은이름> -b <브랜치> origin/main` → 그 폴더에서 `npm ci`. 머지되면 `git worktree remove ../RuonEngine-<짧은이름>`.
- **선점(claim):** 시작 전에 `gh issue list --label in-progress` 로 진행 중인 작업을 본다. 건드릴 영역이 겹치는 이슈가 열려 있으면 시작하지 말고 그 이슈에 댓글로 조율한다. 겹치지 않으면 이슈를 만든다: `gh issue create --label in-progress --title "[영역] 할 일" --body "브랜치: …, 건드릴 파일: …"`. 영역: `engine`(engine 코어·types·schema), `systems`(engine/systems.ts), `render`(렌더·소리·입력·브라우저), `tools`, `ci`, `docs`(AGENTS·README·ROADMAP), `game:<id>`. PR 본문에 `Closes #<번호>` 를 넣어 머지 때 선점이 풀리게 한다. 그만두면 `in-progress` 라벨을 떼고 이유를 댓글로 남긴다.
- **충돌 줄이기:** 공용 파일(`types.ts`·`schema.ts`·`systems.ts`·AGENTS.md)은 작게 따로 고친다. 생성물(`schema/`, `dist/`)은 커밋하지 않으니 충돌하지 않는다 (`npm ci`/`npm run schema` 가 만든다. pull·rebase 뒤에는 `npm run schema` 로 다시 만든다). JSON 충돌은 내용만 맞추고 `npm run format` 을 다시 돌린다.
- **JSON 정규 포맷:** 키 순서는 쓴 그대로(정수 모양 키만 맨 앞), 한 줄(공백 없는 JSON)이 120자 안이면 한 줄 아니면 원소마다 한 줄, 스프라이트 `pixels`·타일맵 `rows` 는 항상 한 행씩. 손으로 맞추지 말고 `npm run format`. CI 가 `format:check` 로 막는다.

## 게임 폴더 구조 (고정, `npm run layout` 이 CI 에서 검사)
```
games/<id>/
  game.json      필수. "id" 는 폴더 이름과 같아야 한다
  index.ts       필수. 헤드리스/테스트 진입점: { def, systems, bots } export
  main.ts        필수. 브라우저 진입점: boot(def, systems)
  bots.ts        필수. 최소 idle + 숙련 봇
  <id>.test.ts   필수. gameContract + 게임별 계약
  systems.ts     선택. 게임 전용 시스템
  thumbnail.png  선택. game.json 에 "thumbnail": { "image": "thumbnail.png" } 로 선언했을 때만
  prefabs/ scenes/ sprites/ components/ animations/ sounds/ music/ particles/
                 선택. <이름>.json 하나에 항목 하나 (예: prefabs/enemy.json = 프리팹 "enemy"). 첫 줄
                 "$schema": "../../../schema/parts/prefabs.schema.json" 로 자동완성
  game.gen.json  생성물 (커밋 안 함). npm run assemble 이 game.json + 항목 폴더를 합친 것. index.ts·main.ts 가 읽는다
```
같은 이름이 game.json 과 항목 파일 양쪽에 있으면 오류. 새 프리팹·씬·스프라이트는 항목 파일로 만든다 (다른 작업과 충돌하지 않게). `npm test`·`sim`·`build`·`dev` 는 먼저 자동으로 조립한다.
이 밖의 파일·폴더는 거부된다. 폴더 id 는 소문자·숫자·`-` 만.

## 문서 크기 예산
새 세션이 적은 컨텍스트로 일할 수 있게 `AGENTS.md` + 시스템 카탈로그(`schema/systems.md`) + 스키마 요약(`schema/game.schema.md`)을 합쳐 약 3만 토큰 이하로 유지한다. `npm run docs:size` 가 넘으면 실패한다. 문서를 늘릴 때는 중복을 먼저 줄인다.

## 테스트 뒤 정리
테스트용으로 띄운 브라우저·탭·개발 서버·백그라운드 프로세스는 테스트가 끝나면 닫는다 (남으면 CPU·메모리를 쓰고 소리가 난다). 스크립트는 실패해도 `finally` 에서 브라우저를 닫고, 자동 실행은 소리를 끈다 (`__engine.mute()`).

## 새 게임 만들기
1. 비슷한 샘플을 복사해 `games/<id>` 생성, `game.json` 의 `id` 변경. (`dodge`: 탑다운/랜덤 스폰, `platformer`: 타일맵/중력/카메라)
2. `game.json` 수정 → `npm run sim -- <id>` 가 정의 오류를 먼저 알려준다.
3. `bots.ts` 에 최소 `idle`(하한) 과 숙련 봇(상한) 작성.
4. `<id>.test.ts` 에 `gameContract(game, { bot })` (정의 검증·결정론·리플레이·썸네일 공통 계약) 한 줄과 게임별 계약(이겨야 하는 조건, 져야 하는 조건) 작성.
5. 기본 데이터 `title`·`description`·`thumbnail` 은 필수다 (게임 목록 카드와 링크 미리보기 og:image). `thumbnail` 은 보통 자동 캡처: `{}` 면 idle 이 아닌 마지막 봇이 시드 1 로 3초 플레이한 화면, `{ "bot", "seed", "seconds" }` 로 조정. `npm run thumbs` 후 `dist/thumbs/<id>.png` 를 직접 열어 확인한다.

## game.json 2D 기능 요약
- 컴포넌트: `components: { "health": { "hp": 3 }, "player": {} }` 로 선언 (값 = 기본값, 그 타입이 필드 타입, `{}` 는 태그). 프리팹은 `"components": { "player": {}, "health": { "hp": 5 } }` 처럼 붙이고 일부 필드만 덮어쓴다. 시스템의 `tag`·`a`·`b` 파라미터는 컴포넌트 이름, 필드는 `"health.hp"` 처럼 쓴다 (`countdown.field`, `skipIf`, Op `setField`). 선언 안 된 컴포넌트·필드, 타입이 틀린 값은 검증기가 거부한다. 빌트인 컴포넌트(선언 불필요)는 `schema/systems.md` 참고. 엔티티 고정 필드: `pos vel size shape color sprite drawSize facing onGround animStart`. 엔티티 고정 필드는 저장소에서 코어 열 `x y vx vy w h shape color sprite dw dh facing onGround animStart prefab` 이다.
- 프리팹 상속·자식: `"tank": { "extends": "enemy", "components": { "hp": { "v": 9 } } }` 처럼 이어받아 일부만 덮어쓴다 (components 는 필드별로 합침). `"children": [{ "prefab": "gun", "offset": { "x": 8, "y": 0 } }]` 은 부모와 함께 생성되어 빌트인 `parent` 컴포넌트를 받고, `followParent` 시스템(이동·충돌 뒤)이 부모 위치·facing 을 따라가게 하며 부모가 사라지면 함께 지운다.
- 스키마: 필드 한눈에 보기는 `schema/game.schema.md`(자동 생성 요약). 각 game.json 첫 줄 `"$schema"` 로 에디터 자동완성 (`schema/` 는 생성물, 커밋 안 함). 타입(`types.ts`)을 바꾸면 `engine/schema.ts` 도 고치고 `npm run schema`.
- 입력: `actions` 하나로 키보드와 모바일 터치 패드가 함께 만들어진다 (left/right/up/down 은 방향 패드, 나머지는 버튼). `?touch=1` 로 데스크톱에서도 강제 표시.
- `sprites`: 문자 픽셀아트. `pixels` 의 각 문자는 `palette` 색, `.` 은 투명. 프리팹/타일의 `sprite` 로 참조하며 엔티티 `size` 로 확대된다. 왼쪽으로 움직이면 자동 좌우 반전.
- `tilemap`: `rows` 문자열 그리드 + `legend`. 타일 속성 `solid`, `hazard`, `sprite`/`color`. `prefab` 이 있는 문자는 시작 시 그 칸에 엔티티를 스폰하는 마커(코인, 플레이어 시작점 등). 타일맵 크기 = world 크기.
- `view` + `camera.follow`: 화면이 월드보다 작으면 그 컴포넌트를 가진 엔티티를 따라 스크롤.
- `sounds` + `sfx`: 이벤트 타입 → 신스 효과음. 브라우저에서만 재생되고 시뮬레이션·해시에 영향 없음.
- 물리: `gravity` → `platformerControl` → `moveAndCollide` 순서. 타일 충돌이 필요한 엔티티는 `move` 대신 `moveAndCollide` 로 움직인다.
- `animations`: `{ frames: [스프라이트...], fps, loop? }`. 엔티티 `sprite` 에 스프라이트 대신 애니메이션 이름을 넣으면 재생된다. `animate` 시스템이 움직임(idle/run/jump/fall)에 따라 자동으로 바꾸고 엔티티 `facing`(-1|1) 으로 좌우 반전. 프레임은 `state.tick` 으로 정해지므로 결정론적.
- `scenes` + `startScene`: 씬은 `world/tilemap/initial/systems/hud/camera/bgm` 을 덮어쓰고, 들어갈 때 엔티티를 새로 만들고 `vars` 를 덮어쓴다(나머지 vars 는 이어짐). 전환: `gotoOnAction`(타이틀/메뉴), `gotoAfter`(스플래시), Op `goto`, 씬의 `onWin`/`onLose`. 전환 시 `scene` 이벤트 발생. 봇은 `state.scene` 을 보고 시작 버튼을 누른다.
- `particles` + `fx`: 이벤트 타입 → 파티클 버스트. 이벤트는 a 엔티티 위치(`x,y`)를 갖는다. 브라우저 전용, 시뮬레이션·해시와 무관.
- `music` + `bgm`(게임/씬별): 음표 문자열 `"C4 E4 G4 - _"` (`-` 쉼표, `_` 늘임) 다성 루프. 브라우저 전용.
- `save.vars`: 브라우저 localStorage 에 저장되어 다음 판 시작값이 된다(최고 기록 등, Op `max` 와 함께). 시뮬레이션은 `createState(def, seed, saved)` 로 받고 리플레이에 `saved` 가 기록된다.
- 연출(렌더 전용): `backdrop`(게임/씬별 하늘 그라데이션 `sky`, 시차 스크롤 `layers`, 흐르는 `stars`), `shake`(이벤트 → 화면 흔들림 px), `camera.lookahead`, 프리팹 `drawSize`(충돌 박스보다 큰 그림, 발 기준 정렬), HUD `icon`·`repeat`(하트 목숨), 빌트인 컴포넌트 `blink.ticks > 0` 이면 깜빡임. 카메라는 브라우저에서 부드럽게 따라간다.
- 플랫포머 조작감: `platformerControl` 의 `accel/decel/jumpCut` 과 내장 코요테 타임·점프 버퍼. 적은 `patrol` + `stomp`(밟기/피격), 무적은 `collide.skipIf` + `countdown`, 사망 연출은 유령 프리팹 + `loseWhen.unlessTag` + Op `restart`. 샘플 `games/platformer` 가 전부 사용한다.
- 결과 화면: 씬에 `result: "won"|"lost"` 를 주면 헤드리스/봇/sim 은 그 씬에서 판을 끝내고 그 값을 status 로 보고한다 (게임오버·클리어 화면을 씬으로 만들 때).
- 아트 품질: 스프라이트는 16x16 이상, 외곽선(어두운 색) + 2~3단 명암, 타일 32px 에 2배. 배경은 단색 대신 backdrop. 새 게임은 스크린샷으로 확인한다.
- 입력: 액션마다 `keys`, `pad`(게임패드 A B X Y LB RB LT RT Back Start LS RS Up Down Left Right LStick*), `mouse`(left|middle|right). left/right/up/down 은 D-패드+왼쪽 스틱 자동. `"pointer": true` 면 마우스/터치 위치가 입력 토큰 `"@x,y"`(월드 좌표)로 들어와 `ctx.pointer` 가 된다 (`followPointer`). `__engine.step(n, ["steer", "@100,200"])` 처럼 테스트.
## 버그 재현
브라우저 콘솔에서 `copy(JSON.stringify(__engine.exportReplay()))` → 파일 저장 → `npm run sim -- <game> --replay file.json`.
같은 해시가 나오면 재현 성공. 이 리플레이를 테스트로 박제한 뒤 고친다.

## 배포
main 에 머지되면 `.github/workflows/pages.yml` 이 모든 게임을 GitHub Pages 로 배포한다 (`/` = 게임 목록, `/<game>.html`).

## 멀티플레이 대비
멀티플레이(락스텝/롤백)를 염두에 두고 있다. 그래서 입력은 반드시 액션 이름 배열로만 시뮬레이션에 들어가고, State 는 해시 가능해야 한다. 이 경계를 깨는 변경(시뮬레이션 안에서 DOM/시간/네트워크 직접 접근)은 금지.

## 브라우저 디버그 API (`window.__engine`)
`pause() resume() reset(seed) step(n, actions) dump(id?) getState() hash() exportReplay() mute() music() particles() clearSave()`. 상태를 볼 때는 `dump()` (엔티티별 JSON), 헤드리스는 `npm run sim -- <game> --dump`.
브라우저와 헤드리스는 같은 입력이면 같은 해시를 낸다 (검증됨).

## 빌트인 시스템 카탈로그
`schema/systems.md` (자동 생성, 커밋 안 함. 없으면 `npm run schema`). 시스템 파라미터·Op 이 전부 여기 있다.

## ECS 저장소 (정통 ECS)
- 같은 컴포넌트 조합의 엔티티는 같은 테이블(아키타입)에, 필드마다 배열 하나(SoA). 코드는 `engine/ecs.ts`.
- 시스템은 열을 행 번호로 순회한다: `for (const t of ctx.tables("enemy")) { const c = core(t); const hp = numCol(t, "health.hp"); for (let r = 0; r < t.ids.length; r++) ... }`. 엔티티 번호는 `t.ids[r]`. 테이블 안은 번호 순, 테이블끼리는 아키타입 생성 순이다. 순서가 결과를 바꾸면(충돌 쌍, "첫 번째" 대상) `ctx.rows(...)` 로 번호 순 `{ t, row }` 를 받는다. 같은 시스템에서 destroy 한 행은 아직 테이블에 있으니 필요하면 `ctx.alive(id)` 로 거른다.
- 생성(`ctx.spawn` → 번호)·삭제(`ctx.destroy`)·컴포넌트 추가(`ctx.addComponent`, 없는 컴포넌트에 `ctx.setField`)는 명령 버퍼에 쌓였다가 시스템이 끝날 때 반영된다. 그 전에도 `ctx.get(id)`·`ctx.alive(id)` 는 최신 상태를 보여 준다. 순회 중에 테이블 구조가 바뀌지 않는다.
- 엔티티 번호는 재사용하지 않는다. 테이블 안 순서는 생성 순서. 봇·테스트는 `entities(state)`, `entitiesWith(state, 이름)`, `has(e, 이름)` 로 읽는다 (읽기 전용 복사본).

## 시스템 작성 (타입 강제)
- 시스템은 `system(shape, 설명, run)` 으로 만든다 (`engine/params.ts`). shape 하나가 run 의 `p` 타입, game.json `with` 검증, 카탈로그 문서, JSON Schema 를 모두 만든다. 문서를 따로 적지 않는다.
- 파라미터: `num() str() bool() scalar() oneOf([...]) arr(p) pair(p) either(a, b) obj({...}) opt(p, 기본값?)`. 다른 정의의 이름은 `ref("tag"|"prefab"|"scene"|"action"|"picture"|"var"|"event")` (없는 이름이면 실행 전에 거부), 시스템이 내는 이벤트는 `emits()`.
- 게임 규칙의 조건·계산은 TypeScript 시스템으로 쓴다. game.json 의 Op 는 짧은 연결(삭제·변수 더하기·필드 쓰기·생성·씬 전환)만 맡고, 조건문·수식 언어는 두지 않는다 (2026-11-28 결정).
- 클래스 상속(`class X extends Y`) 금지 (`npm run lint`): 컴포넌트는 순수 데이터, 시스템은 함수. 데이터 기본값 공유는 프리팹 `extends` (최대 2단계, 덤프의 `prefabs` 에 풀린 최종 값).
- `any` 금지 (`npm run lint`, CI). 억제 주석(`@ts-…`·`eslint-disable` 등)도 금지. 모르는 값은 `unknown` 으로 받고 좁힌다.
