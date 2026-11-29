# 변경 로그

버전은 [semver](https://semver.org/lang/ko/) 를 따른다. 공개 API 는 `api.lock.json` 의 이름 목록이다 (`npm run api`):
ctx 멤버 · 게임이 import 하는 엔진 함수 · `__engine` · 시스템과 파라미터 · 빌트인 컴포넌트 · game.json 필드 · npm 명령.

- **major**: 공개 이름이 사라지거나 뜻이 바뀐다. game.json 형식이 바뀌면 `schemaVersion` 을 올리고 옛 게임은 `npm run migrate` 가 옮긴다.
- **minor**: 공개 이름이 생긴다 (옛 게임은 그대로 돈다).
- **patch**: 공개 이름은 그대로인 고침.

## 1.4.0
진행 저장: 판 전체(엔티티·깔린 씬·vars)를 슬롯에 저장하고 불러온다. 슬롯을 쓰지 않는 게임은 그대로 돈다.
- game.json `save.slots`(슬롯 수)·`save.version`(올리면 옛 저장을 빈 슬롯으로 본다).
- `ctx.save(슬롯)`: 이번 틱이 끝난 판(씬 전환도 끝난 뒤)을 슬롯에 담는다. `ctx.load(슬롯)`: 그 판으로 바꿔 이어 간다 (`save.vars` 변수는 지금 값이 남는다).
- `state.saves`(`ctx.game.saves`): 슬롯마다 저장된 판의 vars 사본, 빈 슬롯은 null. 고정 이벤트 `save`·`load`·`loaded`(불러온 판의 첫 틱에 시스템이 읽는다).
- 저장 데이터는 형식 버전(`SAVE_FORMAT`)을 갖고, 읽을 때 지금 게임 정의에 맞춘다 (없어진 컴포넌트·필드·변수는 버리고 새것은 기본값, `engine/sim/save.ts`). 브라우저는 localStorage, 헤드리스·시나리오 테스트는 그 판 안의 메모리 저장소를 쓴다.
- 브라우저에서 불러온 판은 시작 상태를 가진 새 판으로 기록된다 (리플레이 재현). 플레이 기록의 판에 시작할 때의 슬롯 요약 `slots` 가 더해졌다.
- `runHeadless` 의 `ticks` 는 돌린 틱 수다 (진행 저장을 불러오면 `state.tick` 은 저장한 때로 돌아간다).
- Ember Crypt: 타이틀의 이어하기, Esc 쉼터의 저장하기·불러오기.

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
