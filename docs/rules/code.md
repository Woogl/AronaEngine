# 게임 코드 (systems.ts)

> 게임 규칙 `systems.ts`·봇·테스트 코드를 쓸 때 읽는다. 엔진·모듈 코드는 [engine.md](engine.md). 다른 게임의 `systems.ts` 가 가장 좋은 예다.

결정론은 `deps` 가 막고, 메시지가 대신 쓸 것을 알려 준다. 그 밖의 이름·타입·코드 구조는 게임이 정한다 (`any` 는 경고만). 짧은 쓰는 법(system·이름 상수·엔티티 순회·생성 시점·봇)은 `tools/new.ts` 의 `systems.ts`·`bots.ts` 템플릿 주석이다 (새 게임에는 그대로 들어간다). `ctx` 멤버·엔진 함수는 `schema/api.md` 에서 이름으로 찾는다.
