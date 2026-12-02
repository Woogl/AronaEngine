# 게임 코드 (systems.ts)

> 게임 규칙 `systems.ts`·봇·테스트 코드를 쓸 때 읽는다. 엔진·모듈 코드는 [engine.md](engine.md). 다른 게임의 `systems.ts` 가 가장 좋은 예다.

## 꼭 지킬 것 (결정론·`any`·클래스 상속은 `deps`·`lint` 가 막고, 메시지가 대신 쓸 것을 알려 준다)
- **game.json 은 순수 데이터, 규칙은 TS:** 이벤트에 대한 반응(삭제·점수·목숨·생성·씬 전환·승패)은 간단해도 게임 시스템으로 쓴다. 수치·프리팹 이름은 game.json `with`·`vars` 로 빼고 코드에 매직 넘버를 두지 않는다.

## 쓰는 법
짧은 쓰는 법(system·이름 상수·엔티티 순회·생성 시점·봇)은 `tools/new.ts` 의 `systems.ts`·`bots.ts` 템플릿 주석이다 (새 게임에는 그대로 들어간다). `ctx` 멤버·엔진 함수는 `schema/api.md` 에서 이름으로 찾는다.
