# 엔진·도구 코드

> `engine/`·`tools/`·게임 `systems.ts` 코드를 고칠 때 읽는다. 핵심 원칙은 [AGENTS.md](../../AGENTS.md), 이름은 [naming.md](naming.md).

## 코드 구조
- **어디를 볼지 모르면 먼저 `npm run map`.** engine·tools 의 새 파일은 첫 줄에 `// 하는 일` 한 줄 주석을 쓴다 (없으면 CI 실패). 400줄을 넘으면 경고: 역할별로 쪼갠다.
- **의존 방향** (`tools/deps.ts`, CI): 엔진 파일의 층(sim/browser/test)은 `engine/` 아래 폴더다. sim 은 sim 만 import 하고 DOM 전역(window·document…)을 쓰지 않는다. engine → modules·games·tools·npm 패키지 금지, `node:` 는 test 층만. 기능 모듈(`modules/<이름>/`)은 `GAME_API`(테스트는 `MODULE_TEST_API` 도)만 쓰고 다른 모듈·게임을 모른다. 게임은 `GAME_API`(main.ts 는 `MAIN_API`, 테스트는 `contract.ts` 도)만 import 하고 다른 게임·tools·모듈을 모른다. 넓혀야 하면 그 표만 고치는 작은 PR 을 따로 연다.
- **멀티플레이 대비:** 락스텝/롤백을 염두에 둔다. 입력은 반드시 액션 이름·정수 토큰(`@x,y`·`~x,y`) 배열로만 시뮬레이션에 들어가고 (사람·봇·리플레이 모두 같은 길 = Controller, 조종 대상 = 조작 모듈의 `tag` = Pawn), State 는 해시 가능해야 한다. 시뮬레이션 안에서 DOM·시간·네트워크에 직접 닿지 않는다.

## 레시피
- **빌트인 컴포넌트 (엔진 핵심이 쓰는 것만):** `engine/sim/components.ts` `BUILTIN_COMPONENTS` 에 fields·doc → 쓰는 시스템 → `npm run schema` (카탈로그에 나온다) → 테스트.
- **기능 모듈(두 번째 게임이 같은 기능을 쓸 때 올리기):** `modules/<케밥 이름>/index.ts` 첫 줄 `// 기능 모듈 <시스템 이름>: 하는 일 한 문장` ("그리고" 없이), 시스템을 옮기고 `export const systems: SystemRegistry = { 이름 }` → 옆에 `<이름>.test.ts` 단위 테스트 → 쓰는 게임의 `systems.ts` 에서 옛 시스템을 지운다 (game.json `use` 는 그대로) → `npm run schema`. 이벤트 이름은 고정하지 않고 `emits()` 파라미터로 받는다. 모듈의 내부 상태는 모듈 컴포넌트에만 둔다 (`vars` 에 숨기지 않는다. 엔티티 없이 도는 기능이면 스포너처럼 설정·상태를 가진 엔티티를 씬 `initial` 에 둔다). 모듈 시스템만 쓰는 내부 상태 컴포넌트는 `system(shape, 설명, run, { components: { 이름: { fields, doc } } })` 로 시스템에 둔다 (조립이 그 시스템을 쓰는 게임의 `components` 에 넣는다, 손으로 만든 정의는 `withSystemComponents`, 프리팹 이름 목록 필드는 `prefabFields` 로 검증). 포인터를 읽는 시스템은 `{ pointer: true }`.
- **빌트인 시스템 (엔진 핵심, 기준은 AGENTS.md 원칙 4):** 장치(이동·충돌·중력·`moveAndCollide`·`animate`·`followParent`·씬 전환)만 `engine/sim/systems.ts` `builtinSystems` 에 둔다 (shape 가 문서·스키마를 만든다) → `gameplay.test.ts`·`features.test.ts` 에 단위 테스트 → `npm run schema` → `npm run docs:size`.
- **game.json 필드:** `types.ts` → `schema.ts` → 필요하면 `validate.ts` → `npm run schema` → 테스트. 게임 쪽 레시피는 [game.md](game.md).

## 시스템 작성 (타입 강제)
- 시스템은 `system(shape, 설명, run)` 으로 만든다 (`engine/sim/params.ts`). shape 하나가 run 의 `p` 타입, game.json `with` 검증, 카탈로그 문서, JSON Schema 를 모두 만든다. 문서를 따로 적지 않는다.
- 파라미터: `num() str() bool() scalar() oneOf([...]) arr(p) pair(p) dict(p)(이름 → 값 표) either(a, b) obj({...}) opt(p, 기본값?)`. 다른 정의의 이름은 `ref("component"|"field"|"numberField"|"prefab"|"scene"|"action"|"picture"|"var"|"numberVar"|"event"|"dialogue")` (없는 이름이면 실행 전에 거부), 시스템이 내는 이벤트는 `emits()`: 게임 시스템도 `ctx.emit` 할 이름은 `emits()` 로 받아 `with` 에 적는다 (그래야 `E` 상수가 생기고 듣는 쪽이 검증을 통과한다).
- **실행 단계:** 엔티티의 속도·위치를 다루는 빌트인·모듈 시스템은 `system(..., { stages: stageOf("move") })` 처럼 단계를 적는다: `steer`(속도를 정함) → `move`(위치를 옮김) → `place`(옮긴 위치를 고침) → `sense`(옮긴 뒤를 읽음) (`STAGES`, `params.ts`). 검증기가 같은 프리팹을 다루는 시스템이 이 순서와 어긋나게 적히면 막으니 그런 시스템 설명에는 "X 뒤에 둔다" 를 쓰지 않는다. 게임 규칙 시스템은 단계 없이 어디든 둔다.
- **`ctx`** (`Ctx`, `engine/sim/types.ts`): 멤버와 import 하는 엔진 함수 목록은 `schema/api.md` 에서 이름으로 찾는다 (생성물). 변수는 게임 코드에서 늘 타입이 붙은 `vars(ctx.game)[V.x] += 1` 로만 쓴다 (`components.gen.ts`, 값은 숫자·문자열·참거짓이고 타입은 game.json 의 처음 값. 모듈·엔진은 이름으로 받은 숫자 변수를 `numVar`(`engine/sim/vars.ts`), 파라미터는 `ref("numberVar")`). N틱마다·시각 기록은 씬의 시계 `ctx.game.sceneTick`, 승패는 `ctx.game.status = "won"|"lost"`, `emit(종류, a?, b?)` 의 a·b 는 없으면 0, 씬 겹치기 `push`·`pop` 은 [game-flow.md](game-flow.md). 이름 상수 `C`·`F`·`V`·`E` 는 게임 폴더 `components.gen.ts`. 빈 템플릿 `systems.ts` 에 예시가 있다.
- game.json 은 순수 데이터다: 명령 목록(Op)·조건문·수식 언어를 두지 않는다. 게임 규칙(이벤트에 대한 반응: 삭제·점수·목숨·필드 쓰기·생성·씬 전환·승패)은 간단해도 전부 `games/<id>/systems.ts` 의 TS 시스템으로 쓴다 (반응용 빌트인은 두지 않는다. 예외는 메뉴 버튼의 씬 전환뿐: 버튼에 적은 `goto`·`push`·`pop` 을 `focus` 가 실행하고, 그 밖의 일은 버튼의 `emit` 이벤트를 게임 시스템이 읽는다). 수치·프리팹 이름은 그 시스템의 `with` 파라미터나 `vars` 로 빼서 game.json 에서 고친다. 게임 코드는 이벤트·변수 이름을 `components.gen.ts` 의 `E`·`V` 로 쓴다. 이번 틱 이벤트는 `ctx.events(E.a, E.b…)` 로만 읽는다 (고른 종류만 난 순서대로, 부른 뒤 난 이벤트는 안 보임). 게임 시스템이 `ctx.setField` 로 실행 중에만 붙이는 게임 컴포넌트는 빌트인의 `tag` 로 고를 수 없다 (검증기는 프리팹에 붙은 컴포넌트만 안다). 그럴 땐 프리팹에 기본값으로 붙여 둔다.
- **상태 머신:** 시간에 따라 바뀌는 단계·모드(보스 단계, 적 순찰→추격 등)는 빌트인 `fsm` 컴포넌트(`state`·`ticks`)에 두고 `ctx.setFsm(id, 상태)` 로만 바꾼다 (ticks 0·`fsm` 이벤트, 같은 상태면 그대로라 매 틱 불러도 된다). 어떤 상태가 있고 언제 바뀌는지는 게임이 정한다: 게임 TS 코드, 또는 값(변수·필드)의 구간이면 `phases` 모듈의 `with`. 다른 모듈은 `fsm.state` 를 읽기만 한다 (예: `shoot` 의 `states`). 상태에 따른 그림은 `animate` 의 `state`(예: `fsm.state`)·`pictures`(값 → 그림) 로 잇는다. 무적 같은 단순 타이머는 `countdown` 그대로.
- **결정론 수학** (`npm run deps`): sim 층·게임 코드는 엔진마다 마지막 자리가 다른 `Math.sin`·`cos`·`atan2`·`exp`·`log`·`pow`·`hypot` 등과 `**` 를 쓰지 않는다 (리플레이 해시가 갈린다). 사칙연산·`Math.sqrt`·`floor`·`round`·`abs`·`min`·`max` 로 풀고, 각도는 `engine/sim/math.ts` 의 `cosSin(도)` 를 쓴다.
- 클래스 상속·`any` 금지(lint)의 대안: 컴포넌트는 순수 데이터, 시스템은 함수, 기본값 공유는 프리팹 `extends`. 모르는 값은 `unknown` 으로 받고 좁힌다.

## ECS 저장소 (정통 ECS)
- 같은 컴포넌트 조합의 엔티티는 같은 테이블(아키타입)에, 필드마다 배열 하나(SoA). 코드는 `engine/sim/ecs.ts`.
- 시스템은 열을 행 번호로 순회한다: `for (const t of ctx.tables("enemy")) { const c = core(t); const hp = numCol(t, "health.hp"); for (let r = 0; r < t.ids.length; r++) ... }`. 엔티티 번호는 `t.ids[r]`. 테이블 안은 번호 순, 테이블끼리는 아키타입 생성 순이다. 순서가 결과를 바꾸면(충돌 쌍, "첫 번째" 대상) `ctx.rows(...)` 로 번호 순 `{ t, row }` 를 받는다. 같은 시스템에서 destroy 한 행은 아직 테이블에 있으니 필요하면 `ctx.alive(id)` 로 거른다. 시스템이 받는 테이블·열은 구조가 읽기 전용이다 (`SystemTable`·`Column`: 값 쓰기만, push·splice·length 바꾸기는 타입 오류, `ctx.game` 에 `ecs` 없음). 쌍 검사(충돌 등)는 `forEachCandidate(as, bs, visit)`(`engine/sim/spatial.ts`, 공간 해시)로 후보만 받는다. 순서는 모든 쌍 비교와 같다.
- 생성(`ctx.spawn` → 번호)·삭제(`ctx.destroy`)·컴포넌트 추가(`ctx.addComponent`, 없는 컴포넌트에 `ctx.setField`)는 명령 버퍼에 쌓였다가 시스템이 끝날 때 반영된다. 그 전에도 `ctx.get(id)`·`ctx.alive(id)` 는 최신 상태를 보여 준다. 순회 중에 테이블 구조가 바뀌지 않는다.
- **번호 하나의 값:** 코어 열(pos·vel 등)은 `const l = ctx.locate(id); if (l) core(l.t).vx[l.row] = 0;`, 숫자 필드는 `const hp = numCol(l.t, "health.hp"); if (hp) hp[l.row] -= 1;` 로 읽고 쓴다. 실행 중 그림 바꾸기도 코어 열 `core(l.t).sprite[l.row] = "스프라이트 이름"` (애니메이션 이름이면 처음부터 돌게 `animStart[l.row] = ctx.game.sceneTick` 도, 상태에 따른 그림은 `animate`). 읽기만 하면 `ctx.get(id)` 복사본과 `fieldOf(e.components, "health.hp")` (`components.ts`). 없을 수도 있는 컴포넌트에 쓰려면 `ctx.setField`. 엔티티 `pos` 는 중심이다.
- 엔티티 번호는 재사용하지 않는다. 봇·테스트는 `entities(state)`, `entitiesWith(state, 이름)`, `has(e, 이름)` 로 읽는다 (읽기 전용 복사본).
