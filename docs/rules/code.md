# 엔진·도구 코드

> `engine/`·`tools/`·게임 `systems.ts` 코드를 고칠 때 읽는다. 이름은 [naming.md](naming.md), `ctx` 멤버와 엔진 함수는 `schema/api.md` 에서 이름으로 찾는다.

## 코드 구조
- **어디를 볼지 모르면 먼저 `npm run map`.** engine·tools 의 새 파일은 첫 줄에 `// 하는 일` 한 줄 주석 (없으면 CI 실패). 400줄을 넘으면 경고: 역할별로 쪼갠다.
- **의존 방향** (`tools/deps.ts`): 엔진 파일의 층(sim/browser/test)은 `engine/` 아래 폴더다. sim 은 sim 만 import 하고 DOM 전역을 쓰지 않는다. engine → modules·games·tools·npm 패키지 금지, `node:` 는 test 층만. 기능 모듈은 `GAME_API`(테스트는 `MODULE_TEST_API` 도)만 쓰고 다른 모듈·게임을 모른다 (npm 패키지는 `MODULE_PACKAGES` 표의 쌍만: `rigid` 의 Rapier). 게임은 `GAME_API`(main.ts 는 `MAIN_API`, 테스트는 `contract.ts` 도)만 import 한다. 넓혀야 하면 그 표만 고치는 작은 PR 을 따로 연다.
- **멀티플레이 대비:** 사람·봇·리플레이 입력이 모두 같은 길(액션·토큰 배열 = Controller)로 들어가고, 조종 대상은 조작 모듈의 `tag`(= Pawn)다. 시뮬레이션 안에서 DOM·시간·네트워크에 직접 닿지 않는다.

## 레시피
- **빌트인 컴포넌트 (엔진 핵심이 쓰는 것만):** `engine/sim/components.ts` `BUILTIN_COMPONENTS` 에 fields·doc → 쓰는 시스템 → `npm run schema` → 테스트.
- **빌트인 시스템 (장치만, AGENTS.md 원칙 4):** `engine/sim/systems.ts` `builtinSystems` → `gameplay.test.ts`·`features.test.ts` 에 단위 테스트 → `npm run schema` → `npm run docs:size`.
- **기능 모듈 (두 번째 게임이 같은 기능을 쓸 때 올리기):** `modules/<케밥 이름>/index.ts` 첫 줄 `// 기능 모듈 <시스템 이름>: 하는 일 한 문장` ("그리고" 없이), 시스템을 옮기고 `export const systems: SystemRegistry = { 이름 }` → 옆에 `<이름>.test.ts` → 쓰던 게임의 `systems.ts` 에서 옛 시스템을 지운다 (game.json `use` 는 그대로) → `npm run schema`. 이벤트 이름은 고정하지 않고 `emits()` 파라미터로 받는다. 내부 상태는 모듈 컴포넌트에만 둔다 (`vars` 에 숨기지 않는다. 엔티티 없이 도는 기능이면 스포너처럼 설정·상태를 가진 엔티티를 씬 `initial` 에 둔다. 엔티티는 씬마다 지워지므로 씬을 넘어 남아야 하는 상태만 게임이 선언한 저장하지 않는 변수를 `ref("var")` 파라미터로 받는다, 예: `achievements` 의 `seen`). 모듈만 쓰는 컴포넌트는 `system(shape, 설명, run, { components: { 이름: { fields, doc } } })` 로 시스템에 둔다 (조립이 쓰는 게임에 넣는다, 손으로 만든 정의는 `withSystemComponents`, 프리팹 이름 목록 필드는 `prefabFields` 로 검증). 포인터를 읽는 시스템은 `{ pointer: true }`. 모듈이 game.json 에 자기 데이터(이름 → 항목 맵, 예: `dialogue` 의 `dialogues`)를 두려면 `dataMap(키, 항목 꼴, 설명, check?)` 을 `{ data: [그것] }` 에 넣고 `read(ctx.def)` 로 읽는다 (조립이 항목 폴더 `<키>/` 를 읽고 검증·스키마·문서가 꼴에서 나온다. 그 모듈을 쓰는 게임만 그 항목을 쓴다).
- **game.json 필드:** `types.ts` → `schema.ts` → 필요하면 `validate.ts` → `npm run schema` → 테스트.
- **game.json 형식 바꾸기 (이름 바꾸기·지우기·뜻 바꾸기):** `engine/sim/migrate.ts` 의 `SCHEMA_VERSION` 을 1 올리고 `MIGRATIONS` 에 그 전 버전에서 올리는 함수를 더한다 (없으면 테스트 실패) → `npm run migrate` 로 저장소 게임을 고쳐 쓴다 → 옛 형식 조각을 올리는 테스트. 선택 필드를 더하기만 하면 버전을 올리지 않는다. 조립은 옛 `schemaVersion` 을 읽을 때마다 올리므로 저장소 밖 옛 게임도 그대로 돈다.

## 시스템 작성 (타입 강제)
- 시스템은 `system(shape, 설명, run)` 으로 만든다 (`engine/sim/params.ts`). shape 하나가 run 의 `p` 타입, game.json `with` 검증, 카탈로그 문서, JSON Schema 를 모두 만든다. 문서를 따로 적지 않는다.
- 파라미터: `num() str() bool() scalar() oneOf([...]) arr(p) pair(p) dict(p) either(a, b) obj({...}) opt(p, 기본값?)`. 다른 정의의 이름은 `ref("component"|"field"|"numberField"|"prefab"|"scene"|"action"|"picture"|"var"|"numberVar"|"event")`, 기능 모듈 데이터의 항목은 `entry("dialogues")` (없는 이름이면 실행 전에 거부). 화면 글은 `text()` ({변수}·{@키} 를 검사). 시스템이 내는 이벤트는 `emits()`: 게임 시스템도 `ctx.emit` 할 이름을 `emits()` 로 받아 `with` 에 적는다 (그래야 `E` 상수가 생기고 듣는 쪽이 검증을 통과한다).
- **실행 단계:** 엔티티의 속도·위치를 다루는 빌트인·모듈 시스템은 `{ stages: stageOf("move") }` 처럼 단계를 적는다: `steer`(속도) → `move`(위치) → `place`(옮긴 위치 고치기) → `sense`(옮긴 뒤 읽기). 검증기가 같은 프리팹을 다루는 시스템의 순서를 막으니 설명에 "X 뒤에 둔다" 를 쓰지 않는다. 게임 규칙 시스템은 단계 없이 어디든 둔다.
- **게임 코드의 이름·값:** 이름 상수 `C`·`F`·`V`·`E` 는 게임 폴더 `components.gen.ts` (`emits()` 로 받지 않고 `ctx.emit` 한 이름은 `E` 에 없다). 변수는 늘 `vars(ctx.game)[V.x] += 1` (값은 숫자·문자열·참거짓, 타입은 처음 값. 모듈·엔진은 이름으로 받은 숫자 변수를 `numVar`, 파라미터는 `ref("numberVar")`). N틱마다·시각 기록은 `ctx.game.sceneTick`, 승패는 `ctx.game.status`, `emit(종류, a?, b?)` 의 a·b 는 없으면 0. 빈 템플릿 `systems.ts` 에 예시가 있다.
- **game.json 은 순수 데이터다:** 명령 목록·조건문·수식 언어를 두지 않는다. 게임 규칙(이벤트에 대한 반응: 삭제·점수·목숨·필드 쓰기·생성·씬 전환·승패)은 간단해도 전부 게임 TS 시스템으로 쓴다 (반응용 빌트인은 두지 않는다. 예외는 메뉴 버튼의 `goto`·`push`·`pop` 뿐). 수치·프리팹 이름은 `with` 나 `vars` 로 뺀다. 이번 틱 이벤트는 `ctx.events(E.a, E.b…)` 로만 읽는다 (고른 종류만 난 순서대로, 부른 뒤 난 이벤트는 안 보임). `ctx.setField` 로 실행 중에만 붙이는 컴포넌트는 빌트인의 `tag` 로 고를 수 없으니 (검증기는 프리팹에 붙은 것만 안다) 프리팹에 기본값으로 붙여 둔다.
- **상태 머신:** 시간에 따라 바뀌는 단계·모드(보스 단계, 순찰→추격)는 빌트인 `fsm` 에 두고 `ctx.setFsm(id, 상태)` 로만 바꾼다 (같은 상태면 그대로라 매 틱 불러도 된다). 언제 바뀌는지는 게임 TS, 또는 값의 구간이면 `phases` 모듈. 다른 모듈은 `fsm.state` 를 읽기만 한다 (예: `shoot` 의 `states`), 그림은 `animate`. 무적 같은 단순 타이머는 `countdown`.
- **결정론 수학** (`npm run deps`): sim 층·게임 코드는 엔진마다 마지막 자리가 다른 `Math.sin`·`cos`·`atan2`·`exp`·`log`·`pow`·`hypot` 등과 `**` 를 쓰지 않는다. 사칙연산·`Math.sqrt`·`floor`·`round`·`abs`·`min`·`max` 로 풀고, 각도는 `engine/sim/math.ts` 의 `cosSin(도)`, 범위 자르기·벡터 길이는 같은 파일의 `clamp`·`len` (손으로 다시 짜지 않는다).
- 클래스 상속·`any` 금지의 대안: 컴포넌트는 순수 데이터, 시스템은 함수, 기본값 공유는 프리팹 `extends`. 모르는 값은 `unknown` 으로 받고 좁힌다.

## ECS 저장소 (`engine/sim/ecs.ts`)
- 같은 컴포넌트 조합의 엔티티는 같은 테이블(아키타입)에, 필드마다 배열 하나(SoA). 시스템은 열을 행 번호로 순회한다: `for (const t of ctx.tables("enemy")) { const c = core(t); const hp = numCol(t, "health.hp"); for (let r = 0; r < t.ids.length; r++) ... }` (엔티티 번호는 `t.ids[r]`). 테이블 안은 번호 순, 테이블끼리는 아키타입 생성 순이라 순서가 결과를 바꾸면(충돌 쌍, "첫 번째" 대상) 번호 순 `ctx.rows(...)`. 쌍 검사는 `forEachCandidate(as, bs, visit)`(`engine/sim/spatial.ts`, 공간 해시, 순서는 모든 쌍 비교와 같다). 테이블·열은 구조가 읽기 전용이다 (값 쓰기만, push·splice 는 타입 오류).
- 생성(`ctx.spawn`)·삭제(`ctx.destroy`)·컴포넌트 추가(`ctx.addComponent`, 없는 컴포넌트에 `ctx.setField`)는 명령 버퍼에 쌓였다가 시스템이 끝날 때 반영된다. 그 전에도 `ctx.get(id)`·`ctx.alive(id)` 는 최신 상태다 (같은 시스템에서 destroy 한 행은 아직 테이블에 있으니 `ctx.alive` 로 거른다).
- **번호 하나의 값:** `const l = ctx.locate(id); if (l) core(l.t).vx[l.row] = 0;`, 숫자 필드는 `numCol(l.t, "health.hp")`. 실행 중 그림 바꾸기도 `core(l.t).sprite[l.row]` (그림이 바뀌거나 `ctx.spawn` 으로 태어난 엔티티의 애니메이션은 엔진이 그 틱부터 돌린다. 같은 그림을 다시 처음부터는 `animStart[l.row] = ctx.game.sceneTick`). 읽기만 하면 `ctx.get(id)` 복사본과 `fieldOf(e.components, "health.hp")`. 없을 수도 있는 컴포넌트에 쓰려면 `ctx.setField`.
- 엔티티 번호는 재사용하지 않는다. 봇·테스트는 `entities(state)`·`entitiesWith(state, 이름)`·`has(e, 이름)` 으로 읽는다 (읽기 전용 복사본).
