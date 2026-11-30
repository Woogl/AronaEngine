major
- 대사가 엔진 코어에서 기능 모듈 `dialogue` 로 내려갔다 (`{ "use": "dialogue" }` 는 그대로). 컴포넌트 `dialogue`·`speaker`·`choice` 는 모듈 전용 컴포넌트가 되어 조립이 그 모듈을 쓰는 게임에만 넣는다.
- 키트의 대화창(`ui_dialogue`·`ui_speaker`·`ui_choice` 프리팹, `widgets` 의 `dialogue`, `ui.dialogue` 스타일)을 지웠다. game.json 형식 버전 2: `npm run migrate` 가 옛 게임에 그때와 같은 모양의 게임 프리팹(`dialogue_box`·`dialogue_speaker`·`dialogue_choice`)을 만들고 대화창 위젯을 씬 `initial` 로 옮긴다.
- 기능 모듈이 game.json 에 자기 데이터(이름 → 항목 맵)를 둘 수 있다: `dataMap(키, 항목 꼴, 설명, check?)` 을 시스템의 `{ data: [...] }` 에 넣는다. 조립이 항목 폴더 `<키>/` 를 읽고, 검증·JSON Schema·문서가 항목 꼴에서 나온다. 그 모듈을 쓰는 게임만 그 항목을 쓴다.
- 파라미터 `entry(키)` (모듈 데이터의 항목 이름) 와 `text()` (`{변수}`·`{@키}` 를 검사하는 화면 글) 가 생기고, `ref("dialogue")` 는 `entry("dialogues")` 로 바뀌었다.
