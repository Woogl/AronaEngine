# 게임 만들기와 game.json

> 게임을 만들거나 `game.json`·항목 파일을 고칠 때 읽는다. 핵심 원칙은 [AGENTS.md](../../AGENTS.md).

## 게임 폴더 구조 (고정, `npm run layout` 이 CI 에서 검사)
```
games/<id>/
  game.json      필수. "id" 는 폴더 이름과 같아야 한다
  index.ts       필수. 헤드리스/테스트 진입점: { def, systems, bots } export
  main.ts        필수. 브라우저 진입점: boot(def, systems)
  bots.ts        필수. 봇 하나 이상
  <id>.test.ts   필수. gameContract + 게임별 계약
  systems.ts     선택. 게임 전용 시스템
  thumbnail.png  선택. game.json 에 "thumbnail": { "image": "thumbnail.png" } 로 선언했을 때만
  prefabs/ scenes/ sprites/ components/ animations/ sounds/ music/ particles/
                 선택. <이름>.json 하나에 항목 하나 (예: prefabs/enemy.json = 프리팹 "enemy"). 첫 줄
                 "$schema": "../../../schema/parts/prefabs.schema.json" 로 자동완성
  game.gen.json  생성물 (커밋 안 함). npm run assemble 이 game.json + 항목 폴더를 합친 것. index.ts·main.ts 가 읽는다
  components.gen.ts 생성물 (커밋 안 함). 컴포넌트 이름 `C.player`·필드 경로 `F.health.hp`·변수 `V.lives`·빌트인 시스템이 내는 이벤트 `E.hit` 상수. 게임 코드(봇·시스템·테스트)는 문자열 대신 이것을 써서 오타·game.json 의 이름 바꾸기를 타입 오류로 잡는다 (게임 시스템이 직접 내는 이벤트는 E 에 없다)
```
같은 이름이 game.json 과 항목 파일 양쪽에 있으면 오류. 새 프리팹·씬·스프라이트는 항목 파일로 만든다 (다른 작업과 충돌하지 않게). `npm test`·`sim`·`build`·`dev` 는 먼저 자동으로 조립한다.
이 밖의 파일·폴더는 거부된다. 폴더 id 는 소문자·숫자·`-` 만.

## 새 게임 만들기
1. `npm run new -- <id> --title "제목"` 으로 만든다. 늘 **빈 템플릿**(타이틀 씬 + 움직이는 자리표시 플레이어, 분홍·검정 체커 그림과 삑 소리)이라 그림·배경·음악·효과음을 게임마다 새로 만든다 (샘플끼리 같아 보이지 않게). 만든 직후 `npm run check`·`smoke` 를 통과한다. 다른 게임을 복사해서 시작하지 않는다: 필요한 기능은 `schema/systems.md` 에서 골라 `systems.ts` 에서 모듈을 켜고 game.json 에 넣는다. 다른 게임은 참고로 읽기만 한다.
2. `game.json` 수정 → `npm run sim -- <id>` 가 정의 오류를 먼저 알려준다.
3. `bots.ts` 에 게임을 플레이하는 봇 작성.
4. `<id>.test.ts` 에 `gameContract(game, { bot })` (정의 검증·결정론·리플레이·썸네일 공통 계약) 한 줄과 그 게임만의 동작 계약을 작성.
5. 기본 데이터 `title`·`description`·`thumbnail` 은 필수다 (게임 목록 카드와 링크 미리보기 og:image). `thumbnail` 은 보통 자동 캡처: `{}` 면 idle 이 아닌 마지막 봇이 시드 1 로 3초 플레이한 화면, `{ "bot", "seed", "seconds" }` 로 조정. `npm run thumbs` 후 `dist/thumbs/<id>.png` 를 직접 열어 확인한다.

## 레시피
- **게임에 컴포넌트:** game.json `components` 에 `{ 필드: 기본값 }` → 프리팹 `components` 에 붙임 → 시스템 `tag`·`"이름.필드"` 로 사용 → `npm run sim -- <id>` (검증기가 오타를 잡는다).
- **기능 모듈 켜기:** `schema/systems.md` "기능 모듈" 절의 모듈(조작·순찰·밟기·스폰 등)은 게임 `systems.ts` 에서 import 해 켠다 (`import * as patrol from "../../modules/patrol/index.ts"` → `{ ...builtinSystems, ...patrol.systems, ... }`). 켠 뒤 game.json `systems` 에 `{ "use": "patrol", ... }`.
- **게임 전용 시스템:** `games/<id>/systems.ts` 에 `system(shape, 설명, run)` → `export const systems = { ...builtinSystems, 이름 }` → game.json `systems` 의 맞는 순서에 `{ "use", "with" }` → 게임 계약 테스트. 시스템 작성 규칙은 [code.md](code.md).

## game.json 2D 기능 요약
- 컴포넌트: `components: { "health": { "hp": 3 }, "player": {} }` 로 선언 (값 = 기본값, 그 타입이 필드 타입, `{}` 는 태그). 프리팹은 `"components": { "player": {}, "health": { "hp": 5 } }` 처럼 붙이고 일부 필드만 덮어쓴다. 시스템의 `tag`·`a`·`b` 파라미터는 컴포넌트 이름, 필드는 `"health.hp"` 처럼 쓴다 (`countdown.field`, shoot 의 `onlyIf`). 선언 안 된 컴포넌트·필드, 타입이 틀린 값은 검증기가 거부한다. 빌트인 컴포넌트(선언 불필요)는 `schema/systems.md` 참고. 엔티티 고정 필드: `pos vel size shape color sprite drawSize facing onGround animStart`. 엔티티 고정 필드는 저장소에서 코어 열 `x y vx vy w h shape color sprite dw dh facing onGround animStart prefab` 이다.
- 프리팹 상속·자식: `"tank": { "extends": "enemy", "components": { "hp": { "v": 9 } } }` 처럼 이어받아 일부만 덮어쓴다 (components 는 필드별로 합침, 최대 2단계, 덤프의 `prefabs` 에 풀린 최종 값). `"children": [{ "prefab": "gun", "offset": { "x": 8, "y": 0 } }]` 은 부모와 함께 생성되어 빌트인 `parent` 컴포넌트를 받고, `followParent` 시스템(이동·충돌 뒤)이 부모 위치·facing 을 따라가게 하며 부모가 사라지면 함께 지운다.
- 스키마: 필드 한눈에 보기는 `schema/game.schema.md`(자동 생성 요약). 각 game.json 첫 줄 `"$schema"` 로 에디터 자동완성 (`schema/` 는 생성물, 커밋 안 함). 타입(`types.ts`)을 바꾸면 `engine/sim/schema.ts` 도 고치고 `npm run schema`.
- 입력: `actions` 하나로 키보드와 모바일 터치 패드가 함께 만들어진다 (left/right/up/down 은 방향 패드, 나머지는 버튼). `?touch=1` 로 데스크톱에서도 강제 표시. 액션마다 `keys`, `pad`(게임패드 A B X Y LB RB LT RT Back Start LS RS Up Down Left Right LStick*), `mouse`(left|middle|right). left/right/up/down 은 D-패드+왼쪽 스틱 자동. `"pointer": true` 면 마우스/터치 위치가 입력 토큰 `"@x,y"`(화면 좌표)로 들어오고 sim 이 `state.camera` 를 더해 `ctx.pointer`(월드 좌표)가 된다 (`followPointer`). `__engine.step(n, ["steer", "@100,200"])` 처럼 테스트.
- `sprites`: 문자 픽셀아트(`pixels` 의 각 문자는 `palette` 색, `.` 은 투명) 또는 벡터(`size` 상자 + `shapes`: `{ "line": [x1,y1,x2,y2,...], "closed", "color", "width" }`·`{ "circle": [cx,cy,r], "color", "width"(있으면 고리) }`, 네온·와이어프레임용, `games/barrage`). 프리팹/타일의 `sprite` 로 참조하며 엔티티 `size`(`drawSize`) 로 확대된다. 왼쪽으로 움직이면 자동 좌우 반전.
- `tilemap`: `rows` 문자열 그리드 + `legend`, 한 칸 `tileSize` px. 타일 속성 `solid`, `slope`(`up`/`down` 45° 경사, solid 아님: 오르막 꼭대기 옆에 solid 칸을 두면 걸리지 않고 올라선다), `hazard`, `sprite`/`color`. `prefab` 이 있는 문자는 시작 시 그 칸 **중심**에 엔티티를 스폰하는 마커(코인, 플레이어 시작점 등, 엔티티 `pos` 는 중심). 열 수·줄 수 × `tileSize` = world 크기 (검증기가 확인). 칸과 크기가 다른 격자(작은 벽돌 등)는 타일맵 대신 프리팹을 `initial` 이나 게임 시스템으로 놓는다.
- 화면 크기: `view`(없으면 `world`) 가 게임 좌표 크기다. 브라우저는 비율을 지키며 창에 꽉 차게 키우므로 작게 잡을 이유가 없다. 새 게임은 960×540(16:9, `npm run new` 기본) 정도로 넉넉히 잡고, 세로 게임은 540×960. `view` + `camera.follow`(+`lookahead`): 화면이 월드보다 작으면 그 컴포넌트를 가진 엔티티를 부드럽게 따라 스크롤. 카메라 위치는 sim 이 매 틱 계산하는 `state.camera`(화면 좌상단 월드 좌표)라 화면 밖 판정(`despawnOutside` view)·포인터·그리기가 같은 값을 쓴다.
- `sounds` + `sfx`: 이벤트 타입 → 신스 효과음. 브라우저에서만 재생되고 시뮬레이션·해시에 영향 없음.
- 물리: `inputMove`(axes: x)·`jump` → `gravity` → `moveAndCollide` 순서. 타일 충돌이 필요한 엔티티는 `move` 대신 `moveAndCollide` 로 움직인다. 움직이는 발판은 `move` 로 움직이는 엔티티에 컴포넌트를 붙이고 `moveAndCollide` 의 `platforms` 로 고른다 (위에서만 밟히고 올라탄 엔티티를 싣는다, 예: platformer `lift`).
- `animations`: `{ frames: [스프라이트...], fps, loop? }`. 엔티티 `sprite` 에 스프라이트 대신 애니메이션 이름을 넣으면 재생된다. `animate` 시스템이 움직임(idle/run/jump/fall)에 따라 자동으로 바꾸고 엔티티 `facing`(-1|1) 으로 좌우 반전. 프레임은 `state.tick` 으로 정해지므로 결정론적.
- `scenes` + `startScene`: 씬은 `world/tilemap/initial/systems/hud/camera/bgm` 을 덮어쓰고, 들어갈 때 엔티티를 새로 만들고 `vars` 를 덮어쓴다(나머지 vars 는 이어짐). 전환: `sceneChange`(타이틀·메뉴는 `action`, 스플래시는 `action` 없이 `afterTicks`), 게임 시스템의 `ctx.goto`, 씬의 `onWin`/`onLose`. 전환 시 `scene` 이벤트 발생. 봇은 `state.scene` 을 보고 시작 버튼을 누른다.
- 결과 화면: 씬에 `result: "won"|"lost"` 를 주면 헤드리스/봇/sim 은 그 씬에서 판을 끝내고 그 값을 status 로 보고한다 (게임오버·클리어 화면을 씬으로 만들 때).
- `particles` + `fx`: 이벤트 타입 → 파티클 버스트. 이벤트는 a 엔티티 위치(`x,y`)를 갖는다. 브라우저 전용, 시뮬레이션·해시와 무관.
- `music` + `bgm`(게임/씬별): 음표 문자열 `"C4 E4 G4 - _"` (`-` 쉼표, `_` 늘임) 다성 루프. 브라우저 전용.
- `save.vars`: 브라우저 localStorage 에 저장되어 다음 판 시작값이 된다(최고 기록 등, 게임 시스템이 `best = max(best, score)` 로 갱신). 시뮬레이션은 `createState(def, seed, saved)` 로 받고 리플레이에 `saved` 가 기록된다.
- 연출(렌더 전용): `backdrop`(게임/씬별 하늘 그라데이션 `sky`, 시차 스크롤 `layers`, 흐르는 `stars`), `shake`(이벤트 → 화면 흔들림 px, `state.camera` 위에 더함), 프리팹 `drawSize`(충돌 박스보다 큰 그림, 발 기준 정렬), HUD `icon`·`repeat`(하트 목숨), 빌트인 컴포넌트 `blink.ticks > 0` 이면 깜빡임. 화면 후처리 `post`: `bloom`(밝은 부분 번짐 `strength`·`threshold`·`radius`), `vignette`, `scanlines`, `aberration`(색수차 px), `ripple`(이벤트 → 파문 세기 px) (`games/breakout`·`barrage`).
- 플랫포머 조작감: `inputMove` 의 `accel/decel/airControl`, `jump` 의 `jumpCut` 과 내장 코요테 타임·점프 버퍼. 적은 `patrol` + `stomp`(밟기/피격), 피격 무적·깜빡임은 `hurt` (무적 판정은 hurt 하나, 깜빡임 `blink.ticks` 는 `countdown` 으로 줄인다), 사망 연출은 유령 프리팹 + 게임 시스템(유령이 남아 있으면 패배를 미루고, 사라지면 `ctx.goto(ctx.game.scene)` 로 다시 시작). 승패도 게임 시스템이 `ctx.game.status` 로 정한다 (그 틱의 나머지 시스템은 돌지 않는다). 사라지는 엔티티 자리에 무언가를 만들려면 `ctx.destroy` 보다 먼저 `ctx.spawn(프리팹, { at: id })` (그 자리·방향), 잠깐 남는 것은 빌트인 `life.ticks` + `countdown` destroyAtZero. 샘플 `games/platformer` 가 전부 사용한다 (규칙은 `systems.ts`).
- 아트 품질: 캐릭터 스프라이트는 16x16 이상(탄·파편 같은 작은 것 제외), 외곽선(어두운 색) + 2~3단 명암. 그림 크기(drawSize·타일·HUD 아이콘 size)는 스프라이트의 정수배로 (1배가 가장 선명, 예: 타일 32px 에 16px 스프라이트 2배 또는 32px 1배). 먼 배경은 더 큰 배율도 된다. 배경은 단색 대신 backdrop. 새 게임은 스크린샷으로 확인한다.
