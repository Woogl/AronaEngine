# 엔진·도구·기능 모듈 코드

> `engine/`(기능 모듈 `engine/modules/` 포함)·`tools/` 코드를 고칠 때 읽는다 (게임만 만들 때는 읽지 않는다). 게임 코드 필수 규칙은 [code.md](code.md).
> 찾아보기: 검사·sim·스모크 명령 전체와 스모크가 보는 것은 [testing.md](../reference/testing.md), 버그 재현·디버그 API·배포·릴리스·커뮤니티 PR 머지는 [debug-ops.md](../reference/debug-ops.md).

## 엔진 원칙
- **엔진 핵심 · 기능 모듈 · 게임 규칙.** 핵심 = 어느 장르든 쓰는 장치, 모듈 = 게임 행동 하나(`engine/modules/<이름>/`, game.json `{ "use": 이름 }` 으로 켬), 게임 규칙 = 그 게임만 (`systems.ts`). **처음엔 늘 게임에 쓰고, 두 번째 게임이 같은 기능을 쓸 때 모듈로 올린다.**
- **한 가지 일에는 한 가지 방법.** 별칭·두 번째 API 를 만들지 않는다. 새 방식이 옛 방식을 대신하면 같은 PR 에서 모든 사용처를 옮기고 옛 방식을 지운다. 기존 방식이 막으면 억지로 끼워 맞추지 말고 이슈로 대체안을 제안한다.
- 엔진 핵심·기능 모듈·게임 규칙을 나누는 기준은 쓰는 게임 수가 아니라 **장치냐 행동이냐**다. 핵심 = 어느 장르든 그 위에 짓는 장치(이동·충돌·중력·타일 충돌·애니메이션·부모 따라가기·`ctx.spawn`·그리기), 모듈 = 게임 행동 하나(점프 조작·순찰·밟기·스폰·탄막 패턴), 게임 규칙 = 점수·승패·맞으면 생기는 일. 장르 이름은 따지지 않는다.
- `engine/sim/draw.ts` 가 그리기 목록을 만들고 렌더러는 WebGPU 하나다 (폴백 없음). 새 그림은 draw.ts 의 기존 명령 조합으로, 3D 는 `mesh` 명령 하나로 낸다.
- game.json 은 순수 데이터다: 명령 목록·조건문·수식 언어를 두지 않고, 이벤트에 반응하는 빌트인(삭제·점수·생성·씬 전환·승패)을 만들지 않는다 (예외는 메뉴 버튼의 `goto`·`push`·`pop` 뿐). 반응은 게임 TS 시스템이다.

## 코드 구조
- **어디를 볼지 모르면 먼저 `npm run map`.**
- **문서:** 꼭 읽을 문서(AGENTS.md·`docs/rules/`)는 작게 둔다 (`npm run docs:size`). 기능 설명은 찾아보기(`docs/reference/`)나 코드·스키마 설명에 쓰고, `CLAUDE.md` 등 도구별 파일은 AGENTS.md 를 가리키기만 한다.
- 의존 방향·층(sim/browser/test)은 `npm run deps` 가 막는다 (규칙은 `tools/deps.ts` 첫머리). 허용 표(`GAME_API` 등)를 넓혀야 하면 그 표만 고치는 작은 PR 을 따로 연다.

## 레시피
- **빌트인 컴포넌트 (엔진 핵심이 쓰는 것만):** `engine/sim/components.ts` `BUILTIN_COMPONENTS` 에 fields·doc → 쓰는 시스템 → `npm run schema` → 테스트.
- **빌트인 시스템 (장치만, 위 엔진 원칙):** `engine/sim/systems.ts` `builtinSystems` → `gameplay.test.ts`·`features.test.ts` 에 단위 테스트 → `npm run schema`.
- **기능 모듈 (두 번째 게임이 같은 기능을 쓸 때 올리기):** `engine/modules/<케밥 이름>/index.ts` 첫 줄 `// 기능 모듈 <시스템 이름>: 하는 일 한 문장`, `export const systems: SystemRegistry = { 이름 }` + 옆에 `<이름>.test.ts`, 쓰던 게임의 옛 시스템은 지운다 (game.json `use` 는 그대로). 이벤트 이름은 고정하지 않고 `emits()` 파라미터로 받는다. 내부 상태는 모듈 컴포넌트(`system()` 의 `components`)에 두고 `vars` 에 숨기지 않는다. 그 밖의 선택(`pointer`·`playerVars`·모듈 데이터 `dataMap`)은 `engine/sim/params.ts`·`schema/api.md`.
- **game.json 필드:** `types.ts` → `schema.ts` → 필요하면 `validate.ts` → `npm run schema` → 테스트.
- **game.json 형식 바꾸기 (이름 바꾸기·지우기·뜻 바꾸기):** `engine/sim/migrate.ts` 의 `SCHEMA_VERSION` 을 1 올리고 `MIGRATIONS` 에 그 전 버전에서 올리는 함수를 더한다 → `npm run migrate` 로 저장소 게임을 고쳐 쓴다 → 옛 형식 조각을 올리는 테스트. 선택 필드를 더하기만 하면 버전을 올리지 않는다.

## 빌트인·모듈 시스템
- **실행 단계:** 엔티티의 속도·위치를 다루는 빌트인·모듈 시스템은 `{ stages: stageOf("move") }` 처럼 단계를 적는다: `steer`(속도) → `move`(위치) → `place`(옮긴 위치 고치기) → `sense`(옮긴 뒤 읽기). 검증기가 같은 프리팹을 다루는 시스템의 순서를 막으니 설명에 "X 뒤에 둔다" 를 쓰지 않는다. 게임 규칙 시스템은 단계 없이 어디든 둔다.
- 파라미터 꼴(`num()`·`ref("prefab")`·`entry()`·`text()`·`emits()` 등)은 `engine/sim/params.ts`·`schema/api.md`. 시스템이 내는 이벤트 이름은 게임 시스템도 `emits()` 로 받아 `with` 에 적는다 (그래야 `E` 상수가 생기고 듣는 쪽이 검증을 통과한다).

## ECS 저장소 (`engine/sim/ecs.ts`, 순회·생성 시점은 `tools/new.ts` 의 systems.ts 템플릿 주석)
- 같은 컴포넌트 조합의 엔티티는 같은 테이블(아키타입)에, 필드마다 배열 하나(SoA). 테이블 안은 번호 순, 테이블끼리는 아키타입 생성 순이라 순서가 결과를 바꾸면(충돌 쌍, "첫 번째" 대상) 번호 순 `ctx.rows(...)`. 쌍 검사는 `forEachCandidate(as, bs, visit)`(`engine/sim/spatial.ts`, 공간 해시, 순서는 모든 쌍 비교와 같다).
- 번호 하나의 값: `const l = ctx.locate(id); if (l) core(l.t).vx[l.row] = 0;`. 실행 중 그림 바꾸기도 `core(l.t).sprite[l.row]` (바뀐 그림·새로 태어난 엔티티의 애니메이션은 그 틱부터 돈다. 같은 그림을 처음부터는 `animStart[l.row] = ctx.game.sceneTick`). 엔티티 번호는 재사용하지 않는다.

## 이름 (검사가 못 보는 것만)
다룰 엔티티를 고르는 컴포넌트 파라미터는 `tag`, 두 엔티티의 짝이면 `a`·`b`.
