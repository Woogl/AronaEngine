# 씬과 화면 흐름

> 씬(타이틀·스테이지·결과 화면)·씬 겹치기(일시정지·인벤토리·대화창)·UI(버튼·글자)·터치 조작·키 재설정·대사·다국어 글을 쓸 때 읽는다. 필드는 `schema/game.schema.md`, 시스템(`sceneChange`·`focus`·`dialogue` 등)은 `schema/systems.md`. 그 밖의 기능은 [game-2d.md](game-2d.md).

## 씬
- `scenes` + `startScene`: 씬은 `world/tilemap/initial/systems/hud/camera/bgm` 등을 덮어쓰고, 들어갈 때 엔티티를 새로 만들고 `vars` 를 덮어쓴다 (나머지 vars 는 이어짐). 전환은 `sceneChange`, 게임 시스템의 `ctx.goto`, 씬의 `onWin`/`onLose` (전환 시 `scene` 이벤트). 씬에 들어온 뒤 `afterTicks`(기본 20) 동안은 `action` 도 받지 않으므로 테스트·봇은 그 뒤에 누른다. 봇은 `state.scene` 을 보고 시작 버튼을 누른다.
- 결과 화면: 씬에 `result: "won"|"lost"` 를 주면 헤드리스/봇/sim 은 그 씬에서 판을 끝내고 그 값을 status 로 보고한다.

## 씬 겹치기
- `scenePush`·`ctx.push(씬)` 이 지금 씬을 멈춰 둔 채 그 위에 씬을 올리고, `scenePop`·`ctx.pop()` 이 내려서 멈춘 자리에서 이어 간다 (`ctx.goto` 는 깔린 씬까지 모두 버린다). 올린 씬의 엔티티·시스템만 돌고, 아래 씬(`state.below`, 맨 아래부터)은 엔티티·카메라·`sceneTick` 이 멈춘 채 화면에 보인다. `vars` 는 씬끼리 함께 쓴다 (올린 씬이 고른 값을 아래 씬이 읽는다).
- 올린 씬도 `initial`·`systems` 를 직접 적고 (게임에 `tilemap` 이 있으면 `world` 를 적어 떼어 낸다), 화면에는 그 씬에 직접 적은 `backdrop`·`tilemap`·`hud` 만 덧그린다. `bgm` 이 없으면 아래 씬 음악이 이어진다. `onWin`·`onLose` 는 보지 않고 올린 씬에서 승패가 나면 그 자리에서 판이 끝나며, 그 틱의 올리기·내리기는 버린다. `scenePop`·`ctx.pop()` 을 `goto` 로 들어온 씬에서 부르면 오류. 씬 안의 주기·시각은 멈춘 동안 흐르지 않는 `sceneTick` 으로 센다 (`tick` 은 판 전체 시계). 예: `games/platformer/scenes/pause.json`.

## UI (스타일·키트·버튼·글자)
- **스타일은 game.json `ui`** (안 적은 값은 엔진 기본값). 엔진이 이 모양으로 **키트 프리팹** `ui_button`·`ui_panel`·`ui_slider` 를 만든다. 프리팹 이름처럼 쓰고, 조금 다른 버튼은 게임 프리팹이 `"extends": "ui_button"` 으로 이어받는다 (`ui_*` 이름으로는 만들지 못한다).
- **화면은 `widgets` 로 놓는다** (게임·씬에, `x`·`y` = 가운데). 씬에 들어갈 때 `initial` 다음에 적은 순서대로 키트 엔티티가 된다 (패널은 z 0, 버튼은 z 1, 같은 z 에서는 뒤에 적은 것이 위. 처음 포커스는 하나만). 슬라이더는 포커스된 동안 left/right 가 값을 바꾸므로 위아래로 놓는다. 화면을 어둡게 덮으려면 화면 크기 `panel` 에 반투명 `color`(`#rrggbbaa`).
- **버튼의 할 일은 버튼에 적는다**: `goto`·`push`·`pop` 중 하나, 게임만의 일은 `emit` 이벤트를 게임 시스템이 `ctx.events` 로 읽는다. 버튼이 있는 씬에는 시스템 `focus` 가 필요하다. 방향 액션 이름은 `inputMove` 와 같아 고정이고, 한 키는 한 액션이므로 `confirm` 에 쓰는 키(예: 점프의 ↑)로는 포커스를 옮기지 못한다. 마우스·터치 게임(`tap`)은 포인터가 새로 올라선 버튼으로도 포커스가 옮겨진다. 버튼에 `tip` 을 적으면 포커스된 동안 그 옆에 설명 상자(키트 `ui_tip`, 크기는 `ui.tip`)가 뜬다 (예: `games/last-lantern` 멈춤 메뉴).
- **목록(인벤토리·덱·상점)은 `list` 위젯** (키트 `ui_list`, 시스템 `list` 를 `focus` 뒤·`followParent` 앞에): 칸은 게임 TS 가 만들고 `ctx.setField(칸, "parent.id", 상자)` 로 넣는다 (칸 프리팹에 `parent: { "flip": false }`, 고르려면 `button`). 엔진이 번호 순으로 늘어놓고 휠·포커스를 따라 넘기며, 상자 밖 칸은 숨는다 (예: `games/inkbound` 덱 보기).
- **마우스 커서**는 game.json `cursor` (씬마다 덮어씀): 기본 그림과 `over`(컴포넌트 → 그림, 예: 버튼·카드 위에서 손 모양). 그림의 `anchor` 가 포인터 끝이다. 브라우저 화살표 대신 화면 맨 위에 그리고, 터치·마우스 잠금 중에는 없다. `over` 는 포인터를 월드 자리로 바꿔 맞히므로 3D 궤도 카메라 씬에서는 화면 층 UI 만 맞는다 (렌더 전용, 예: `games/bastion`).
- UI 는 엔티티다: 키트로 모자라면 프리팹에 빌트인 `button`·`label` 을 직접 붙인다 (자리·크기는 네모 `collider`, 바탕은 `color`·`sprite`, 글만 보이려면 `color` 를 `#0000`). 글이 화면에 붙으면 HUD `text`, 엔티티(버튼·말풍선)에 붙으면 `label`, 게이지는 HUD `bar`.
- 입력이 액션과 토큰뿐이라 봇·테스트·리플레이가 메뉴를 그대로 조작한다 (`["right"]`, `["tap", "@325,200"]`). 봇은 `button.goto` 같은 필드로 버튼을 찾는다.

## 업적
- 모듈 `achievements`: 목록은 game.json `achievements` (데이터), 달성은 **저장되는 변수**(`save.vars` 의 참거짓·숫자)다. 게임 규칙은 업적을 부르지 않고 그 변수만 바꾼다 (깬 코스·누적 수·최고 기록, 숨은 업적은 `true` 로 켜는 변수). 숫자 업적은 `goal` 이상이면 달성이고 값이 줄면 다시 잠기니 줄지 않는 기록 변수를 쓴다.
- 알림·목록 칸은 게임 프리팹이다 (`achievement` 바탕 + `achievement_part` 자식 title·text·icon). 스크롤하는 판 위에 뜨는 알림은 빌트인 `screen` 을 붙인다. 목록 화면은 `ui_list` 를 이어받은 상자에 `achievement_list` (예: `games/platformer/scenes/trophies.json`, 타이틀에 바로 놓은 `games/breakout`).

## 입력 화면 (터치 조작·키 재설정)
- 터치 조작: 터치 기기(`?touch=1`)에서 엔진이 `touch` 대로 띄운다 (씬마다 덮어쓰고, 버튼 위젯 씬은 기본 없음, 안 적으면 자동). 조이스틱 모양 `stick` 은 게임에 맞게 고른다: 마구 돌아다니는 게임은 `floating`(댄 자리에 생김, 예: `games/last-lantern`), 정확한 방향 입력·운전은 `fixed`(늘 같은 자리, 예: `games/knuckle-road`). 십자 키패드 `dpad` 는 방향이 또렷해야 하는 게임(고전 RPG 걷기·횡스크롤 액션, 예: `games/charmbound`·`games/iron-lizard`). 좌우만 움직이면 아래 양쪽 모퉁이 버튼 `sides`(`games/breakout`). 손가락 끌기로 충분한 게임은 `{ "move": "none", "buttons": [] }`(`games/barrage`).
- 1인칭 게임(`mouseLook`)의 메뉴·키패드처럼 커서로 누르는 씬은 씬에 `"mouseLook": false, "pointer": true` 를 적는다 (그 씬에 들어가면 잠근 마우스가 풀리고, 다시 mouseLook 씬을 누르면 잠긴다). 올린 씬도 아래 씬이 아니라 게임 값을 이어받으니 일시정지 화면도 직접 적는다.
- 키 재설정: `"keySettings": 이벤트` 를 설정 메뉴 버튼이 `emit` 하면 엔진이 키 설정 화면(DOM)을 띄운다 (이름은 액션 `label`, 바꾼 키는 이 브라우저에만, 그동안 시뮬레이션은 멈춤).

## 대사
- 기능 모듈 `dialogue` (`{ "use": "dialogue" }` 로 켠다). 대사 내용은 그 모듈의 데이터 `dialogues/<이름>.json` (글은 `{변수}`·`{@키}`). 대화창은 보통 올린 씬(`ctx.push`)의 `initial` 에 놓는 게임 프리팹이다: 대화창은 `"extends": "ui_panel"` 에 모듈 컴포넌트 `dialogue` 와 `label`(긴 글은 `"wrap": true, "align": "left"`), 말하는 이 이름표는 `speaker` 와 `label`, 선택지 버튼은 `"extends": "ui_button"` 을 시스템의 `choice` 에 (예: `games/charmbound/prefabs/dialogue_*.json`).
- 시스템 순서는 `focus` → `dialogue` → 게임 시스템. 글은 줄이 바뀐 다음 틱에 보인다.
- **분기는 게임 TS**: 게임 시스템이 씬 첫 틱에 `ctx.setField(대화창, "dialogue.id", 이름)`·`"dialogue.line", 0` 으로 대사를 걸고, `choiceEvent`·`endEvent` 를 보고 다른 대사로 바꾸거나 `ctx.pop()` 한다. "누구와 말하는지" 는 문자열 변수(예: `talk` = npc 의 `who`)로 넘기고, 대사 이름은 그 시스템의 `with` 에 `entry("dialogues")` 로 적는다.

## 다국어 글
- `locale.strings` 는 문자열마다 언어별 글을 `langs` 순서로 적는다 (빠진 번역은 검증 오류). 글(HUD `text`·`label.text`·대사)에서 `{@paused}` 로 쓰고, 문자열 안에도 `{변수}` 를 쓸 수 있다 (다른 `{@키}` 는 못 쓴다). 엔진이 직접 그리는 글(씬 없는 게임의 YOU WIN·GAME OVER 덮개, 터치 버튼 이름)은 아직 번역되지 않는다.
- 지금 언어는 문자열 변수 `vars[locale.var]` 다. 바꾸면 화면 글이 바뀌고 (언어 버튼은 `language` 모듈), `save.vars` 에 넣으면 다음에도 남는다. 씬 `vars` 로 덮어쓰지 않는다.
