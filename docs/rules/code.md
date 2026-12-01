# 게임 코드 (systems.ts)

> 게임 규칙 `systems.ts`·봇·테스트 코드를 쓸 때 읽는다. 엔진·모듈 코드는 [engine.md](engine.md). `ctx` 멤버·엔진 함수는 외우지 않고 `schema/api.md` 에서 이름으로 찾는다. 빈 템플릿 `systems.ts` 와 다른 게임의 `systems.ts` 가 가장 좋은 예다.

## 꼭 지킬 것
- **game.json 은 순수 데이터, 규칙은 TS:** 이벤트에 대한 반응(삭제·점수·목숨·생성·씬 전환·승패)은 간단해도 게임 시스템으로 쓴다. 수치·프리팹 이름은 game.json `with`·`vars` 로 빼고 코드에 매직 넘버를 두지 않는다.
- **결정론** (`npm run deps` 가 막는다): `Math.random`·`Date`·타이머·DOM 대신 `ctx.rng`·`ctx.game.sceneTick`. `Math.sin`·`cos`·`atan2`·`pow`·`hypot`·`**` 대신 `engine/sim/math.ts` 의 `cosSin(도)`·`len`·`clamp` 와 사칙연산·`Math.sqrt`.
- 클래스 상속·`any` 금지: 컴포넌트는 순수 데이터, 시스템은 함수, 기본값 공유는 프리팹 `extends`, 모르는 값은 `unknown` 으로 받고 좁힌다.

## 시스템 쓰는 법 (짧게)
- `system(shape, 설명, run)` (`engine/sim/params.ts`): shape 가 `with` 검증·타입·문서를 함께 만든다. 이름 파라미터는 `ref("prefab")` 처럼, 내는 이벤트는 `emits()` 로 받아 `with` 에 적는다 (그래야 `E` 상수가 생긴다). `export const systems: SystemRegistry = { 이름 }` 하고 game.json `systems` 의 맞는 자리에 `{ "use", "with" }`.
- 이름 상수 `C`·`F`·`V`·`E` 는 생성물 `components.gen.ts`. 변수 `vars(ctx.game)[V.x]`, 승패 `ctx.game.status`, 이번 틱 이벤트 `ctx.events(E.a, …)`.
- 엔티티 순회: `for (const t of ctx.tables(C.enemy)) { const c = core(t); for (let r = 0; r < t.ids.length; r++) … }` (번호 `t.ids[r]`, 숫자 필드 `numCol(t, F.health.hp)`). 순서가 결과를 바꾸면 번호 순 `ctx.rows(...)`. 번호 하나는 `ctx.locate(id)`, 읽기만 하면 `ctx.get(id)`.
- 생성·삭제·컴포넌트 추가(`ctx.spawn`·`ctx.destroy`·`ctx.addComponent`·`ctx.setField`)는 시스템이 끝날 때 반영된다 (같은 시스템에서 지운 행은 `ctx.alive` 로 거른다). 실행 중에만 붙이는 컴포넌트는 빌트인 `tag` 가 못 고르니 프리팹에 기본값으로 붙여 둔다.
- 단계·모드(보스 단계, 순찰→추격)는 빌트인 `fsm` + `ctx.setFsm`, 단순 타이머는 `countdown`.
- 봇·테스트는 `entities(state)`·`entitiesWith(state, 이름)`·`has(e, 이름)` 으로 읽는다.
