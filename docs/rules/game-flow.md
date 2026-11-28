# 씬과 화면 흐름

> game.json 의 씬(타이틀·스테이지·결과 화면)·씬 겹치기(일시정지·인벤토리·대화창)·UI(버튼·글자)·다국어 글을 쓸 때 읽는다. 그 밖의 2D 기능은 [game-2d.md](game-2d.md), 핵심 원칙은 [AGENTS.md](../../AGENTS.md).

## 씬
- `scenes` + `startScene`: 씬은 `world/tilemap/initial/systems/hud/camera/bgm` 을 덮어쓰고, 들어갈 때 엔티티를 새로 만들고 `vars` 를 덮어쓴다(나머지 vars 는 이어짐). 전환: `sceneChange`(타이틀·메뉴는 `action`, 스플래시는 `action` 없이 `afterTicks`. 씬에 들어온 뒤 `afterTicks`(기본 20) 틱 동안은 `action` 도 받지 않으므로 테스트·봇은 그 뒤에 누른다), 게임 시스템의 `ctx.goto`, 씬의 `onWin`/`onLose`. 전환 시 `scene` 이벤트 발생. 봇은 `state.scene` 을 보고 시작 버튼을 누른다.
- 결과 화면: 씬에 `result: "won"|"lost"` 를 주면 헤드리스/봇/sim 은 그 씬에서 판을 끝내고 그 값을 status 로 보고한다 (게임오버·클리어 화면을 씬으로 만들 때).

## 씬 겹치기
- `scenePush`(action 을 새로 누르면)·`ctx.push(씬)` 이 지금 씬을 멈춰 둔 채 그 위에 씬을 올리고, `scenePop`·`ctx.pop()` 이 내려서 멈춘 자리에서 이어 간다 (`ctx.goto` 는 깔린 씬까지 모두 버린다). 올린 씬의 엔티티·시스템만 돌고, 아래 씬(`state.below`, 맨 아래부터)은 엔티티·카메라·`sceneTick` 이 멈춘 채 화면에 그대로 보인다. `vars` 는 씬끼리 함께 써서 올린 씬이 고른 값을 아래 씬이 읽는다. 올린 씬도 보통 씬처럼 `initial`·`systems` 를 직접 적고 (게임에 `tilemap` 이 있으면 `world` 를 적어 떼어 낸다), 화면에는 그 씬에 직접 적은 `backdrop`·`tilemap`·`hud` 만 덧그린다 (어둡게 깔려면 반투명 색 `#rrggbbaa` 프리팹). `bgm` 이 없으면 아래 씬 음악이 이어지고 `onWin`·`onLose` 는 보지 않는다 (올린 씬에서 승패가 나면 그 자리에서 판이 끝난다). 승패가 난 틱의 올리기·내리기는 버린다. `scenePop`·`ctx.pop()` 은 올린 씬에서만: `goto` 로 들어온 씬에서 부르면 오류. 씬 안의 주기·시각 기록은 멈춘 동안 흐르지 않는 `sceneTick` 으로 센다 (`tick` 은 판 전체 시계). 예: platformer `scenes/pause.json`.

## UI (버튼·글자)
- UI 는 엔티티다: 프리팹에 빌트인 컴포넌트를 붙여 씬 `initial` 에 놓거나 게임 시스템이 `ctx.spawn` 한다 (메뉴 화면은 보통 올린 씬). 패널·버튼 바탕은 프리팹의 `collider`·`color`(또는 `sprite`), 게이지는 HUD `bar`, 목록은 버튼 여러 개다.
- `label: { "text": "{@resume}", "size": 18 }`: 엔티티 자리에 글을 쓴다 (HUD `text` 처럼 `{변수}`·`{@키}`, `color`, `align` 은 center·left·right 로 collider 의 그 변에 맞춤). 글만 보이려면 프리팹 `color` 를 `#0000` 으로.
- `button: {}` + 시스템 `focus { confirm, event, tap?, moveEvent? }`: 버튼 하나에 포커스(`button.focused`, 화면에 `outline` 색 테두리)가 있고, 방향 액션(`left`·`right`·`up`·`down`)을 새로 누르면 그쪽으로 가장 가까운 버튼으로 옮긴다. `confirm` 액션을 새로 누르면 `event`(a=포커스된 버튼), `tap` 액션(`"mouse": ["left"]` 로만 매핑하고 `confirm` 과 다른 액션, 게임에 `"pointer": true`)으로 버튼을 누르면(마우스·터치) 그 버튼으로 옮기고 바로 `event`. 처음 포커스는 프리팹에 `"focused": true` 를 준 버튼 (없으면 첫 틱에 번호가 가장 작은 버튼). 버튼 자리·크기는 네모 `collider` 다 (그림을 쓰면 collider 를 그림 크기에 맞춘다). 방향 액션 이름은 `inputMove` 와 같아 고정이다: 한 키는 한 액션이므로 `confirm` 에 쓰는 키(예: 점프의 ↑)로는 포커스를 옮기지 못한다. 글이 화면에 붙으면 HUD `text`, 엔티티(버튼·말풍선)에 붙으면 `label`.
- 버튼이 하는 일은 게임 시스템이 정한다: 버튼 프리팹에 게임 컴포넌트를 붙여 구분하고(`menu_resume: {}`), `event` 를 읽어 `ctx.get(a)` 의 컴포넌트를 보고 `ctx.pop()`·`ctx.goto(...)`·변수 바꾸기를 한다. 입력이 액션과 포인터뿐이라 봇·테스트·리플레이가 메뉴를 그대로 조작한다 (`["right"]`, `["jump"]`, `["tap", "@325,200"]`). 예: platformer `scenes/pause.json`·`pauseMenu`.

## 다국어 글
- `locale: { "langs": ["ko", "en"], "var": "lang", "strings": { "paused": ["일시정지", "PAUSED"] } }`: 문자열마다 언어별 글을 `langs` 순서로 나란히 적는다 (빠진 번역은 검증 오류). 글(HUD `text`·`label.text`)에서 `{@paused}` 로 쓰면 지금 언어의 글이 나오고, 문자열 안에도 `{변수}` 를 쓸 수 있다 (`"best": ["최고 {best}", "BEST {best}"]`, 문자열 안에서 다른 `{@키}` 는 못 쓴다). 엔진이 직접 그리는 글(씬 없는 게임의 YOU WIN·GAME OVER 덮개, 터치 버튼 이름)은 아직 번역되지 않는다.
- 지금 언어는 숫자 변수 `vars[locale.var]` (`langs` 의 번호, 기본 0 = 첫 언어)다. 게임 시스템이 그 변수를 바꾸면 화면의 글이 바뀌고, `save.vars` 에 넣으면 다음에도 남는다. 씬 `vars` 로 덮어쓰지 않는다.
- **문자열은 `vars` 에 담지 않는다** (`vars` 는 숫자만): 고른 언어·선택지·인벤토리 칸은 번호나 개수로 두고, 엔티티에 딸린 문자열은 컴포넌트 필드에 둔다 (예: `fsm.state`).
