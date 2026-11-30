minor
- 업적: game.json `achievements` 에 제목·설명·아이콘과 달성을 담은 저장 변수(`save.vars` 의 참거짓, 또는 숫자 + `goal`)를 적는다. 게임 규칙이 그 변수를 바꾸면 엔진이 `achieved` 이벤트(a = 업적 번호)를 내고 브라우저가 화면 위에 달성 알림을 띄운다. 목록 화면은 HUD `achievements` (`w`·`columns`, 달성 못 한 것은 흐리게·숫자 업적은 진행·`hidden` 은 ???). Arona Run (타이틀의 업적 버튼)·Coral Break (타이틀) 에 업적을 넣었다.
