# 씬과 화면 흐름

> game.json 의 씬(타이틀·스테이지·결과 화면)·씬 겹치기(일시정지·인벤토리·대화창)·다국어 글을 쓸 때 읽는다. 그 밖의 2D 기능은 [game-2d.md](game-2d.md), 핵심 원칙은 [AGENTS.md](../../AGENTS.md).

## 씬
- `scenes` + `startScene`: 씬은 `world/tilemap/initial/systems/hud/camera/bgm` 을 덮어쓰고, 들어갈 때 엔티티를 새로 만들고 `vars` 를 덮어쓴다(나머지 vars 는 이어짐). 전환: `sceneChange`(타이틀·메뉴는 `action`, 스플래시는 `action` 없이 `afterTicks`. 씬에 들어온 뒤 `afterTicks`(기본 20) 틱 동안은 `action` 도 받지 않으므로 테스트·봇은 그 뒤에 누른다), 게임 시스템의 `ctx.goto`, 씬의 `onWin`/`onLose`. 전환 시 `scene` 이벤트 발생. 봇은 `state.scene` 을 보고 시작 버튼을 누른다.
- 결과 화면: 씬에 `result: "won"|"lost"` 를 주면 헤드리스/봇/sim 은 그 씬에서 판을 끝내고 그 값을 status 로 보고한다 (게임오버·클리어 화면을 씬으로 만들 때).

## 씬 겹치기
- `scenePush`(action 을 새로 누르면)·`ctx.push(씬)` 이 지금 씬을 멈춰 둔 채 그 위에 씬을 올리고, `scenePop`·`ctx.pop()` 이 내려서 멈춘 자리에서 이어 간다 (`ctx.goto` 는 깔린 씬까지 모두 버린다). 올린 씬의 엔티티·시스템만 돌고, 아래 씬(`state.below`, 맨 아래부터)은 엔티티·카메라·`sceneTick` 이 멈춘 채 화면에 그대로 보인다. `vars` 는 씬끼리 함께 써서 올린 씬이 고른 값을 아래 씬이 읽는다. 올린 씬도 보통 씬처럼 `initial`·`systems` 를 직접 적고 (게임에 `tilemap` 이 있으면 `world` 를 적어 떼어 낸다), 화면에는 그 씬에 직접 적은 `backdrop`·`tilemap`·`hud` 만 덧그린다 (어둡게 깔려면 반투명 색 `#rrggbbaa` 프리팹). `bgm` 이 없으면 아래 씬 음악이 이어지고 `onWin`·`onLose` 는 보지 않는다 (올린 씬에서 승패가 나면 그 자리에서 판이 끝난다). 승패가 난 틱의 올리기·내리기는 버린다. `scenePop`·`ctx.pop()` 은 올린 씬에서만: `goto` 로 들어온 씬에서 부르면 오류. 씬 안의 주기·시각 기록은 멈춘 동안 흐르지 않는 `sceneTick` 으로 센다 (`tick` 은 판 전체 시계). 예: platformer `scenes/pause.json`.

## 다국어 글
- `locale: { "langs": ["ko", "en"], "var": "lang", "strings": { "paused": ["일시정지", "PAUSED"] } }`: 문자열마다 언어별 글을 `langs` 순서로 나란히 적는다 (빠진 번역은 검증 오류). 글(HUD `text`)에서 `{@paused}` 로 쓰면 지금 언어의 글이 나오고, 문자열 안에도 `{변수}` 를 쓸 수 있다 (`"best": ["최고 {best}", "BEST {best}"]`, 문자열 안에서 다른 `{@키}` 는 못 쓴다). 엔진이 직접 그리는 글(씬 없는 게임의 YOU WIN·GAME OVER 덮개, 터치 버튼 이름)은 아직 번역되지 않는다.
- 지금 언어는 숫자 변수 `vars[locale.var]` (`langs` 의 번호, 기본 0 = 첫 언어)다. 게임 시스템이 그 변수를 바꾸면 화면의 글이 바뀌고, `save.vars` 에 넣으면 다음에도 남는다. 씬 `vars` 로 덮어쓰지 않는다.
- **문자열은 `vars` 에 담지 않는다** (`vars` 는 숫자만): 고른 언어·선택지·인벤토리 칸은 번호나 개수로 두고, 엔티티에 딸린 문자열은 컴포넌트 필드에 둔다 (예: `fsm.state`).
