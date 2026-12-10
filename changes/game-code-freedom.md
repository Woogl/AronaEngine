major
- 게임 코드 검사를 줄였다: 이름 규칙·클래스 상속 금지는 엔진·도구 코드에만, 게임 코드의 `any` 는 경고만. 게임 전용 시스템도 `data` 를 가질 수 있다 (game.json 안에 적는다).
- 프리팹 `extends` 깊이 한도를 없앴다 (`MAX_EXTENDS_DEPTH` 삭제).
- 경고 통로: 안 쓰이는 컴포넌트·UI 감사·썸네일이 결과 화면을 찍음·화면 글의 키 이름·스모크의 첫 화면 반응(keyTap·padA·mouseSteer)은 실패 대신 `dist/warnings/` 경고가 되고 `npm run verify` 가 끝에 보여 준다. 키 이름은 `defWarnings` 로 따로 받는다.
- `npm run verify` 가 games/ 의 JSON 서식을 먼저 맞춘다.
