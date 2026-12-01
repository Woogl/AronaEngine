# 엔진·도구·기능 모듈 코드

> `engine/`·`modules/`·`tools/` 코드를 고칠 때 읽는다 (게임만 만들 때는 읽지 않는다). 게임 코드 필수 규칙은 [code.md](code.md).

## 원칙의 자세한 뜻 (AGENTS.md 원칙 4·5·6)
- 엔진 핵심·기능 모듈·게임 규칙을 나누는 기준은 쓰는 게임 수가 아니라 **장치냐 행동이냐**다. 핵심 = 어느 장르든 그 위에 짓는 장치(이동·충돌·중력·타일 충돌·애니메이션·부모 따라가기·`ctx.spawn`·그리기), 모듈 = 게임 행동 하나(점프 조작·순찰·밟기·스폰·탄막 패턴), 게임 규칙 = 점수·승패·맞으면 생기는 일. 장르 이름은 따지지 않는다.
- `engine/sim/draw.ts` 가 그리기 목록을 만들고 렌더러는 WebGPU 하나다 (폴백 없음). 새 그림은 draw.ts 의 기존 명령 조합으로, 3D 는 `mesh` 명령 하나로 낸다.
- game.json 은 순수 데이터다: 명령 목록·조건문·수식 언어를 두지 않고, 이벤트에 반응하는 빌트인(삭제·점수·생성·씬 전환·승패)을 만들지 않는다 (예외는 메뉴 버튼의 `goto`·`push`·`pop` 뿐). 반응은 게임 TS 시스템이다.
- 공개 이름이 사라지면 major, 생기면 minor (`npm run api` + `changes/` 조각, [merge.md](merge.md)).

## 코드 구조
- **어디를 볼지 모르면 먼저 `npm run map`.** engine·tools 의 새 파일은 첫 줄에 `// 하는 일` 한 줄 주석 (없으면 CI 실패). 400줄을 넘으면 경고: 역할별로 쪼갠다.
- **의존 방향** (`tools/deps.ts`): 엔진 파일의 층(sim/browser/test)은 `engine/` 아래 폴더다. sim 은 sim 만 import 하고 DOM 전역을 쓰지 않는다. engine → modules·games·tools·npm 패키지 금지, `node:` 는 test 층만. 기능 모듈은 `GAME_API`(테스트는 `MODULE_TEST_API` 도)만 쓰고 다른 모듈·게임을 모른다 (npm 패키지는 `MODULE_PACKAGES` 표의 쌍만: `rigid` 의 Rapier). 게임은 `GAME_API`(main.ts 는 `MAIN_API`, 테스트는 `contract.ts` 도)만 import 한다. 넓혀야 하면 그 표만 고치는 작은 PR 을 따로 연다.
- **멀티플레이 대비:** 사람·봇·리플레이 입력이 모두 같은 길(액션·토큰 배열 = Controller)로 들어가고, 조종 대상은 조작 모듈의 `tag`(= Pawn)다. 시뮬레이션 안에서 DOM·시간·네트워크에 직접 닿지 않는다.

## 레시피
- **빌트인 컴포넌트 (엔진 핵심이 쓰는 것만):** `engine/sim/components.ts` `BUILTIN_COMPONENTS` 에 fields·doc → 쓰는 시스템 → `npm run schema` → 테스트.
- **빌트인 시스템 (장치만, AGENTS.md 원칙 4):** `engine/sim/systems.ts` `builtinSystems` → `gameplay.test.ts`·`features.test.ts` 에 단위 테스트 → `npm run schema` → `npm run docs:size`.
- **기능 모듈 (두 번째 게임이 같은 기능을 쓸 때 올리기):** `modules/<케밥 이름>/index.ts` 첫 줄 `// 기능 모듈 <시스템 이름>: 하는 일 한 문장` ("그리고" 없이), 시스템을 옮기고 `export const systems: SystemRegistry = { 이름 }` → 옆에 `<이름>.test.ts` → 쓰던 게임의 `systems.ts` 에서 옛 시스템을 지운다 (game.json `use` 는 그대로) → `npm run schema`. 이벤트 이름은 고정하지 않고 `emits()` 파라미터로 받는다. 내부 상태는 모듈 컴포넌트에만 둔다 (`vars` 에 숨기지 않는다. 엔티티 없이 도는 기능이면 스포너처럼 설정·상태를 가진 엔티티를 씬 `initial` 에 둔다. 엔티티는 씬마다 지워지므로 씬을 넘어 남아야 하는 상태만 게임이 선언한 저장하지 않는 변수를 `ref("var")` 파라미터로 받는다, 예: `achievements` 의 `seen`). 모듈만 쓰는 컴포넌트는 `system(shape, 설명, run, { components: { 이름: { fields, doc } } })` 로 시스템에 둔다 (조립이 쓰는 게임에 넣는다, 손으로 만든 정의는 `withSystemComponents`, 프리팹 이름 목록 필드는 `prefabFields` 로 검증). 포인터를 읽는 시스템은 `{ pointer: true }`. 플레이어마다 도는 시스템은 `{ playerVars: true }` (var·numberVar 파라미터가 `players.vars` 이름이면 엔티티의 `pawn.player` 값을 `varsOf(ctx.game, 이름, n)` 로 읽고 쓴다). 모듈이 game.json 에 자기 데이터(이름 → 항목 맵, 예: `dialogue` 의 `dialogues`)를 두려면 `dataMap(키, 항목 꼴, 설명, check?)` 을 `{ data: [그것] }` 에 넣고 `read(ctx.def)` 로 읽는다 (조립이 항목 폴더 `<키>/` 를 읽고 검증·스키마·문서가 꼴에서 나온다. 그 모듈을 쓰는 게임만 그 항목을 쓴다).
- **game.json 필드:** `types.ts` → `schema.ts` → 필요하면 `validate.ts` → `npm run schema` → 테스트.
- **game.json 형식 바꾸기 (이름 바꾸기·지우기·뜻 바꾸기):** `engine/sim/migrate.ts` 의 `SCHEMA_VERSION` 을 1 올리고 `MIGRATIONS` 에 그 전 버전에서 올리는 함수를 더한다 (없으면 테스트 실패) → `npm run migrate` 로 저장소 게임을 고쳐 쓴다 → 옛 형식 조각을 올리는 테스트. 선택 필드를 더하기만 하면 버전을 올리지 않는다. 조립은 옛 `schemaVersion` 을 읽을 때마다 올리므로 저장소 밖 옛 게임도 그대로 돈다.

## 빌트인·모듈 시스템
- **실행 단계:** 엔티티의 속도·위치를 다루는 빌트인·모듈 시스템은 `{ stages: stageOf("move") }` 처럼 단계를 적는다: `steer`(속도) → `move`(위치) → `place`(옮긴 위치 고치기) → `sense`(옮긴 뒤 읽기). 검증기가 같은 프리팹을 다루는 시스템의 순서를 막으니 설명에 "X 뒤에 둔다" 를 쓰지 않는다. 게임 규칙 시스템은 단계 없이 어디든 둔다.
- 파라미터: `num() str() bool() scalar() oneOf([...]) arr(p) pair(p) dict(p) either(a, b) obj({...}) opt(p, 기본값?)`. 다른 정의의 이름은 `ref("component"|"field"|"numberField"|"prefab"|"scene"|"action"|"picture"|"var"|"numberVar"|"event")`, 기능 모듈 데이터의 항목은 `entry("dialogues")` (없는 이름이면 실행 전에 거부). 화면 글은 `text()` ({변수}·{@키} 를 검사). 시스템이 내는 이벤트는 `emits()`: 게임 시스템도 `ctx.emit` 할 이름을 `emits()` 로 받아 `with` 에 적는다 (그래야 `E` 상수가 생기고 듣는 쪽이 검증을 통과한다).

## ECS 저장소 (`engine/sim/ecs.ts`)
- 같은 컴포넌트 조합의 엔티티는 같은 테이블(아키타입)에, 필드마다 배열 하나(SoA). 시스템은 열을 행 번호로 순회한다: `for (const t of ctx.tables("enemy")) { const c = core(t); const hp = numCol(t, "health.hp"); for (let r = 0; r < t.ids.length; r++) ... }` (엔티티 번호는 `t.ids[r]`). 테이블 안은 번호 순, 테이블끼리는 아키타입 생성 순이라 순서가 결과를 바꾸면(충돌 쌍, "첫 번째" 대상) 번호 순 `ctx.rows(...)`. 쌍 검사는 `forEachCandidate(as, bs, visit)`(`engine/sim/spatial.ts`, 공간 해시, 순서는 모든 쌍 비교와 같다). 테이블·열은 구조가 읽기 전용이다 (값 쓰기만, push·splice 는 타입 오류).
- 생성(`ctx.spawn`)·삭제(`ctx.destroy`)·컴포넌트 추가(`ctx.addComponent`, 없는 컴포넌트에 `ctx.setField`)는 명령 버퍼에 쌓였다가 시스템이 끝날 때 반영된다. 그 전에도 `ctx.get(id)`·`ctx.alive(id)` 는 최신 상태다 (같은 시스템에서 destroy 한 행은 아직 테이블에 있으니 `ctx.alive` 로 거른다).
- **번호 하나의 값:** `const l = ctx.locate(id); if (l) core(l.t).vx[l.row] = 0;`, 숫자 필드는 `numCol(l.t, "health.hp")`. 실행 중 그림 바꾸기도 `core(l.t).sprite[l.row]` (그림이 바뀌거나 `ctx.spawn` 으로 태어난 엔티티의 애니메이션은 엔진이 그 틱부터 돌린다. 같은 그림을 다시 처음부터는 `animStart[l.row] = ctx.game.sceneTick`). 읽기만 하면 `ctx.get(id)` 복사본과 `fieldOf(e.components, "health.hp")`. 없을 수도 있는 컴포넌트에 쓰려면 `ctx.setField`.
- 엔티티 번호는 재사용하지 않는다. 봇·테스트는 `entities(state)`·`entitiesWith(state, 이름)`·`has(e, 이름)` 으로 읽는다 (읽기 전용 복사본).

## 이름 (검사가 못 보는 것만)
파일·타입·함수·상수·game.json 이름과 빌트인·모듈 시스템이 내는 이벤트 파라미터(`event`·`xxxEvent`)는 `npm run naming`·검증기가 막는다. 그 밖의 시스템 파라미터: 틱 길이·주기는 `xxxTicks`(초가 아니라 틱), 다룰 엔티티를 고르는 컴포넌트는 `tag`(두 엔티티의 짝이면 `a`·`b`), 비율 `xxxRatio`, 각도(도)는 접미사 없이. 같은 개념은 엔진·game.json·문서에서 같은 이름.
