major
- 문서: 꼭 읽을 규칙 문서를 줄였다. 새 게임 작업은 AGENTS.md + docs/rules/game.md·code.md 만 읽고 (약 4천 토큰), 기능마다 쓰는 법은 찾아보기 문서 docs/reference/ 로 옮겼다. 엔진 코드 규칙은 docs/rules/engine.md, docs/rules/naming.md 는 검사로 대신하고 지웠다.
- 이름 검사: 빌트인·기능 모듈 시스템이 내는 이벤트 파라미터(emits) 이름은 `event` 나 `xxxEvent` 여야 한다 (`npm run naming`).
- game.json schemaVersion 6: `shop` 모듈의 `buy` 파라미터가 `buyEvent` 로 바뀌었다 (`npm run migrate` 가 옮긴다, 옛 게임은 조립 때 자동으로 올린다).
