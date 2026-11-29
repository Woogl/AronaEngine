# 변경 로그

버전은 [semver](https://semver.org/lang/ko/) 를 따른다. 공개 API 는 `api.lock.json` 의 이름 목록이다 (`npm run api`):
ctx 멤버 · 게임이 import 하는 엔진 함수 · `__engine` · 시스템과 파라미터 · 빌트인 컴포넌트 · game.json 필드 · npm 명령.

- **major**: 공개 이름이 사라지거나 뜻이 바뀐다. game.json 형식이 바뀌면 `schemaVersion` 을 올리고 옛 게임은 `npm run migrate` 가 옮긴다.
- **minor**: 공개 이름이 생긴다 (옛 게임은 그대로 돈다).
- **patch**: 공개 이름은 그대로인 고침.

## 1.15.0
아이소메트릭 2D. 게임 로직은 위에서 본 바닥 좌표 그대로다.
- game.json `camera.iso` (`cell`·`tileW`·`tileH`): 바닥 cell×cell 칸을 tileW×tileH 마름모로 그린다. 같은 z 안의 순서는 `drawOrder: "y"` 로(필수) 투영한 발 자리, 포인터(`ctx.pointer`)는 바닥 좌표로 되돌려 들어온다. tilemap 과는 아직 함께 못 쓴다.
- game.json `sprites.<이름>.anchor`: 아이소 씬에서 엔티티 pos 자리에 놓을 그림 안의 점 (기본 아래 가운데).
- `isoProject` (`engine/sim/math.ts`): 바닥 좌표 → 아이소 평면 좌표.
- 샘플: 도시 건설 `riverhold`(리버홀드, Isometric Medieval Pack CC0).

## 1.14.0
마우스 휠 입력과 그림자 없는 글. 덱빌딩 샘플 잉크바운드. 옛 게임은 그대로 돈다.
- 액션 `mouse` 에 `wheelUp`·`wheelDown`: 휠 한 칸마다 한 번 새로 눌린다 (칸 사이에 빈 틱, 트랙패드도 칸으로 나눈다. 목록 넘기기).
- 빌트인 컴포넌트 `label.shadow`·HUD `text` 의 `shadow`: `false` 면 글 그림자를 끈다 (밝은 바탕의 어두운 글).

## 1.13.0
2D 어둠과 빛.
- game.json·씬 `dark` (색): 월드 층에 곱하는 어둠. HUD 는 그대로.
- 빌트인 컴포넌트 `glow` (`r`·`color`): 어두운 씬에서 엔티티 둘레를 밝히는 빛. `unlit`: 어둠 위에 그리는 엔티티 (키트 프리팹 `ui_*` 은 모두 가진다). 그리기 명령 `shade` (어둠 색 + 빛 목록)를 렌더러가 빛 지도로 그려 화면에 곱한다.

슬라이더: 숫자 변수를 바꾸는 UI.
- 빌트인 컴포넌트 `slider` (`var`·`min`·`max`·`step`·`fill`·`pad`·`held`, `button` 과 함께): `focus` 가 포커스된 슬라이더에서 left/right·누르기·끌기로 숫자 변수를 바꾸고, 값만큼 채워 그린다. 값이 바뀌면 `button.emit` 이벤트.
- game.json `ui.slider` (`fill`·`pad`): 슬라이더 채움 색과 여백.
- 키트 프리팹 `ui_slider`, 위젯 `{ "slider": { "var", "text", "min", "max", "step", "emit", "w" }, "x", "y" }`.

## 1.12.0
엔티티끼리 막는 충돌. 적지 않은 게임은 그대로 돈다.
- `moveAndCollide` 의 `obstacles`: 그 컴포넌트를 가진 엔티티가 solid 타일처럼 사방에서 막는다 (위에 서기·실려 가기, 움직이는 벽이 밀어내기, `tag` 와 같은 컴포넌트면 서로 막기). 누가 누구에게 막히는지는 줄마다 고른다.
- `moveAndCollide` 의 `pushables`·`pushAxes`: `tag` 엔티티가 밀 수 있는 막는 엔티티 (상자). 타일·다른 막는 엔티티에 닿으면 미는 쪽도 멈춘다. `pushAxes: "x"` 면 옆으로만 민다.
- 빌트인 컴포넌트 `pass` (`ticks`): 그동안은 막는 엔티티에 막히지도 막지도 않는다 (돌진·구르기).

## 1.11.0
- game.json `drawOrder: "y"`: 같은 프리팹 z 안에서 발 자리(pos.y + h/2)가 위쪽인 엔티티부터 그린다 (아래쪽이 앞을 가린다).

## 1.10.0
타일맵 여러 층·오토타일·애니메이션 타일. 옛 게임은 그대로 돈다.
- game.json `tilemap.layers` (`rows`·`z`·`parallax`): 그림만 그리는 타일 층. `z` < 0 은 본 층 뒤, 0 이상은 엔티티와 z 로 섞이는 전경. 충돌·마커는 지금처럼 본 층 `rows` 만.
- game.json `tilemap.legend.*.autotile` (`join`·`rules[].if`·`rules[].sprite`): 이웃 4칸·8칸 모양으로 그림을 고른다.
- 타일 `sprite` 에 애니메이션 이름을 쓸 수 있다 (그 씬의 시계로 돈다).
- Tiled 가져오기: 사용자 속성 `z` 가 있는 타일 층은 `layers` 한 층 (parallaxx → `parallax`). Tiled 타일 애니메이션은 이유와 함께 오류.

## 1.9.0
진행 저장: 판 전체(엔티티·깔린 씬·vars)를 슬롯에 저장하고 불러온다. 슬롯을 쓰지 않는 게임은 그대로 돈다.
- game.json `save.slots`(슬롯 수)·`save.version`(올리면 옛 저장을 빈 슬롯으로 본다).
- `ctx.save(슬롯)`: 이번 틱이 끝난 판(씬 전환도 끝난 뒤)을 슬롯에 담는다. `ctx.load(슬롯)`: 그 판으로 바꿔 이어 간다 (`save.vars` 변수는 지금 값이 남는다).
- `state.saves`(`ctx.game.saves`): 슬롯마다 저장된 판의 vars 사본, 빈 슬롯은 null. 고정 이벤트 `save`·`load`·`loaded`(불러온 판의 첫 틱에 시스템이 읽는다).
- 저장 데이터는 형식 버전(`SAVE_FORMAT`)을 갖고, 읽을 때 지금 게임 정의에 맞춘다 (없어진 컴포넌트·필드·변수는 버리고 새것은 기본값, `engine/sim/save.ts`). 브라우저는 localStorage, 헤드리스·시나리오 테스트는 그 판 안의 메모리 저장소를 쓴다.
- 브라우저에서 불러온 판은 시작 상태를 가진 새 판으로 기록된다 (리플레이 재현). 플레이 기록의 판에 시작할 때의 슬롯 요약 `slots` 가 더해졌다.
- `runHeadless` 의 `ticks` 는 돌린 틱 수다 (진행 저장을 불러오면 `state.tick` 은 저장한 때로 돌아간다).
- Ember Crypt: 타이틀의 이어하기, Esc 쉼터의 저장하기·불러오기.

## 1.8.0
오디오 파일 재생. 옛 게임은 그대로 돈다 (신스 소리·음표 곡은 그대로).
- 게임 폴더 `audio/<이름>.ogg·mp3·wav`: 조립이 game.json `audio` (생성물, data URI) 에 넣어 단일 HTML 에 들어간다.
- `sounds.<이름>` 에 파일 효과음 `{ file, volume? }`, `music.<이름>` 에 파일 곡 `{ file, bpm?, offset?, loop?, loopStart?, loopEnd?, volume? }` (반복 구간은 이음매 없이).
- game.json `musicVolume`·`sfxVolume`: 음악·효과음만의 소리 크기 vars 이름 (`volume` 과 곱한다).
- `ctx.music` (음악 시계): bgm 이 바뀐 틱부터 센 `seconds`, bpm 이 있으면 `beat`·`onBeat(every)`. 틱으로 세므로 결정론적이고, 브라우저가 파일 곡의 재생 위치를 이 시계에 맞춘다. 상태에 `music` (곡 이름·시작 틱) 이 생겨 음악이 있는 게임의 상태 해시가 바뀐다.
- `shoot` 에 `everyBeats` (곡 박자마다 자동 사격, `everyTicks` 대신).

## 1.7.0
새 샘플 Gloomspire (고딕 메트로배니아, Gothicvania CC0 에셋).
- 기능 모듈 `dash`: dash 액션으로 바라보는 쪽으로 잠깐 내달린다 (공중은 착지 전 한 번, 잔상·onlyIf/skipIf). Iron Rumble 의 게임 시스템을 모듈로 올렸다.
- `jump.airJumps`: 엔티티의 숫자 필드 값만큼 공중에서 더 뛴다 (이단 점프 능력).

## 1.6.0
9분할 그림: 패널·버튼 그림 하나로 어느 크기든.
- game.json `sprites.*.slice` `[왼, 위, 오른, 아래]` (PNG 조각·픽셀아트): 테두리는 그대로 두고 가운데만 늘린다. 이 그림을 쓴 엔티티는 collider 상자를 채운다.
- game.json `ui.button.sprite`·`ui.panel.sprite`: 키트 버튼·패널·대화창의 바탕 그림 (slice 그림). 색을 적은 패널 위젯은 그림 없이 색 상자다.

## 1.5.0
glTF 가져오기 (M8 셋째 단계).
- `games/<id>/models/<이름>.glb` (또는 `.gltf` 와 그 `.bin`·그림 파일): 조립이 정의의 `models` (생성물: `.glb` data URI·클립 길이·크기)로 넣는다.
- 스프라이트 `{ "model", "scale" }`: 가져온 모델을 3D 씬의 엔티티 그림으로 쓴다. 메시·재질(바탕색·바탕 텍스처)·뼈대(스킨)·모프 타깃을 읽는다.
- 애니메이션 `{ "model", "clip", "loop", "speed" }`: 모델을 glTF 에 든 클립으로 움직인다 (뼈대 애니메이션·모프). 그리기 명령 `mesh` 에 `pose` (클립과 시간).

## 1.4.0
3D 지형과 단순 3D 충돌 (M8 둘째 단계).
- game.json `terrain` (`cell`·`heights`·`color`·`bands`·`side`, 게임·씬별): 높이맵 지형. 그림과 충돌이 같은 면을 쓴다. `null` 이 낀 칸은 땅이 없다.
- 빌트인 시스템 `move3d`: `height` 엔티티를 높이까지 움직이며 지형과 상자(`blocks`)에 부딪힌다 (서기·벽·턱·천장·내리막 붙기).
- 빌트인 시스템 `standOnTerrain`: 엔티티의 발을 땅 높이에 둔다.
- `gravity`·`jump` 에 `axis: "z"` (3D 의 위아래, `height.vz`). 빌트인 컴포넌트 `height` 에 `vz`.
- `overlap`: 둘 다 `height` 가 있으면 높이 구간도 겹쳐야 닿는다.
- 문서: 타일맵·2D 물리 설명을 `docs/rules/game-tiles.md` 로 나눴다 (3D 게임을 만들 때는 읽지 않는다).

## 1.3.0
3D 그리기 (M8 첫 단계). 2D 게임은 그대로 돈다 (깊이 버퍼·멀티샘플은 3D 그림이 있는 게임에만 붙는다).
- game.json `sprites.<이름>.solids`: 도형(상자·공·원기둥·원뿔)을 쌓아 만든 3D 그림. 엔티티 `sprite` 로 쓴다.
- game.json `camera.orbit` (`distance`·`pitch`·`yaw`·`fov`): 있으면 그 씬을 3D 로 그린다. 값은 숫자나 숫자 vars 이름.
- game.json `light` (`from`·`ambient`·`fog`, 게임·씬별): 3D 빛과 안개.
- 빌트인 컴포넌트 `height` (`z`·`tall`): 높이는 붙인 엔티티만 갖는다. x·y 는 바닥 평면 그대로다.
- 그리기 명령 `mesh` 와 3D 카메라 계산 `orbitView`·`projectPoint`·`viewAxes` (`engine/sim/camera.ts`).
- 문서: `docs/rules/game-3d.md`, 생성 문서 `schema/systems-3d.md`·`schema/game-3d.schema.md`. 문서 예산은 작업 묶음(2D 게임·3D 게임)마다 3만 토큰으로 잰다.

## 1.2.0
온라인 멀티플레이 (M7). 게임 코드는 그대로이고 game.json 에 한 줄을 적으면 켜진다.
- game.json `online`: 이 이벤트가 나면 브라우저가 온라인 방 화면을 띄우고 두 기기를 WebRTC 로 직접 잇는다 (초대 코드·응답 코드, 공개 STUN 만 사용). 기기마다 한 플레이어.
- 넷플레이 세션: 입력 지연 + 예측 + 롤백 (rollback 0 이면 락스텝). 다시 돌린 틱의 같은 이벤트는 다시 내지 않는다.
- `__engine.online()`: 온라인 판의 상태 (내 번호·틱·확정 해시).
- `npm run smoke:online`: 브라우저 두 쪽을 이어 같은 State 인지 확인한다.

## 1.1.0
여러 플레이어 (M7 첫 단계). 플레이어가 하나인 게임은 그대로 돈다.
- game.json `players` (`count`·`vars`·`keys`)와 씬의 `players.vars`: 입력이 플레이어마다 따로 들어온다 (2번부터 토큰 앞에 `2:`).
- `ctx.player(n)`: 한 플레이어의 입력. `ctx.input`·`pressed`·`released` 는 누구든 누른 것이다.
- 빌트인 컴포넌트 `pawn`: 조작 모듈(`inputMove`·`jump`·`followPointer`·`shoot`)이 그 플레이어의 입력만 듣는다.
- 플레이어별 값 `state.players[n - 1].vars`: 게임 코드는 `playerVars(ctx.game, n)`, 글·HUD 는 `{p1.score}`.

## 1.0.0
첫 안정 버전. 여기부터 공개 API(`api.lock.json`)와 game.json 형식(`schemaVersion` 1)에 위 규칙을 지킨다. 공개 이름은 0.1.0 의 끝과 같다.

## 0.1.0
1.0 전의 개발 버전. 형식이 바뀌면 같은 PR 에서 저장소의 모든 게임을 옮겼고, 호환을 약속하지 않았다.
- game.json 형식 버전 `schemaVersion` (지금 1)과 `npm run migrate`.
- 공개 API 표면 잠금 `api.lock.json` 과 `npm run api`.
- 기능 모듈 `language`: 이벤트마다 화면 글을 다음 언어로 바꾼다.
- 사람 플레이 기록 수집 (동의한 사람의 입력 리플레이만): `npm run records:get`, 수집 서버 `tools/records-worker.ts`.
