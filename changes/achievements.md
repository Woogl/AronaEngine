minor
- 기능 모듈 `achievements`: game.json `achievements`(이름 → 제목·설명·아이콘·달성을 담은 저장 변수 `var`, 숫자면 `goal`)의 업적이 달성되면 이벤트를 내고 알림 칸을 띄우며 (승패가 난 틱의 달성은 다음 씬에서), 목록 상자(`ui_list` + `achievement_list`)에 업적 칸을 채운다 (달성 못 한 칸은 흐리게, 숫자는 진행, `hidden` 은 ???). 게임 규칙은 저장 변수만 바꾼다. Arona Run (타이틀의 업적 화면)·Coral Break (타이틀 목록)에 넣었다.
- 빌트인 컴포넌트 `screen`: 2D 씬에서 카메라·배율과 상관없이 view 좌표 그대로 HUD 위에 그린다 (스크롤하는 판 위의 알림). 아직 `button` 과 함께 못 쓴다.
