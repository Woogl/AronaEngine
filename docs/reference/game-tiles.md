# game.json 타일맵·2D 물리

> **찾아보기 문서 (필수 아님)**: 그 기능에서 막힐 때만 연다. 필드는 `schema/game.schema.md` 의 `tilemap`, 시스템 파라미터는 `schema/systems.md` (`moveAndCollide`·`rigid` 같은 2D 전용은 `schema/systems-2d.md`). 기본 기능은 [game-2d.md](game-2d.md).

- `tilemap`: `rows` 문자열 그리드 + `legend`, 한 칸 `tileSize` px. 열 수·줄 수 × `tileSize` = world 크기 (검증기가 확인). 경사(`slope`)는 solid 가 아니고, 오르막 꼭대기 옆에 solid 칸을 두면 걸리지 않고 올라선다. `tags` 는 게임 규칙이 `tileAt(ctx.def, tx, ty).tags` 로 읽는다. 시야 `raycast` (`engine/sim/tilemap.ts`). 벽을 돌아가는 길은 game.json(씬) `nav` + `ctx.path(from, to)`: solid 칸을 피하고, `nav.radius` 는 걷는 몸의 반지름 (`cell` 은 반지름보다 작게, 틈이 좁으면 2~4), 예: `games/sample/last-lantern` 의 seeker. 수천 엔티티가 한 목표로 갈 때는 `ctx.flow(from, to)` (향할 쪽), 겹침 풀기는 빌트인 `separate`, 둘레 찾기는 `nearGrid` (예: `games/sample/warhost`). `prefab` 문자는 시작 시 그 칸 **중심**에 엔티티를 스폰하는 마커 (`sprite`·`color` 를 함께 주면 바닥도 그린다). 타일 `sprite` 는 애니메이션 이름도 된다.
- 오토타일 `"autotile": { "join": "/", "rules": [{ "if": "0***", "sprite": "grass_top" }] }`: 처음 맞는 규칙의 그림 (없으면 `sprite`). `if` 는 이웃 위·오른쪽·아래·왼쪽 4글자나 위부터 시계 방향 8글자, `1` 같은 무리(같은 문자·`join`·맵 밖)·`0` 아님·`*` 무엇이든.
- 층: `rows` 는 본 층(충돌·마커, 늘 엔티티 아래), `layers` 는 그림만 그리는 층 (`z` < 0 은 본 층 뒤, 0 이상은 `z` 가 그 이하인 엔티티를 덮는다). Tiled 맵 `{"tiled": "<이름>"}` → `maps/<이름>.json` (타일 사용자 속성 = legend 한 칸, 오브젝트 type = 프리팹 마커, 층 속성 `z` 가 있는 타일 층 = `layers`, 자세히는 `tools/tiled.ts`). 길로 나뉜 도시는 레시피 `{"city": "<이름>"}` → `maps/<이름>.json` (블록 수·구역·길 문자·흩뿌릴 프리팹, seed 로 조립 때 만든다. `tools/city.ts`). 칸과 크기가 다른 격자(작은 벽돌)는 프리팹을 `initial`·게임 시스템으로 놓는다.
- 탑다운(중력 없음): `inputMove`(axes xy) + `moveAndCollide` 면 solid 타일에 막힌다. `patrol` 은 낭떠러지가 없으면 `turnAtLedge: false`. world 세로는 타일 크기의 배수로 (32px 타일이면 544).
- 물리: `inputMove`(axes x)·`jump` → `gravity` → `moveAndCollide` → `followParent` → `overlap` 순서 (검증기가 막는다). 타일 충돌이 필요하면 `move` 대신 `moveAndCollide`. 움직이는 발판은 `move` 로 움직이는 엔티티를 `platforms` 로 고른다 (예: platformer `lift`). 엔티티끼리 막기는 `obstacles`(벽·문, `tag` 와 같은 컴포넌트면 서로 막는 캐릭터)·`pushables`(미는 상자): 누가 누구에게 막히는지는 줄마다 따로 고르고 (층·마스크 대신), 중력이 있는 게임은 `pushAxes: "x"`, 돌진처럼 잠깐 지나가기는 `pass.ticks`. 가시(`hazard` 타일)는 `touchHazard`, 낙사는 `outside`(`sides: ["bottom"]`, `margin` = 키의 반).
- 플랫포머 조작감: `inputMove` 의 `accel/decel/airControl`, `jump` 의 `jumpCut` 과 내장 코요테 타임·점프 버퍼. 적은 `patrol` + `stomp`. 예: `games/sample/iron-lizard`. 저절로 달리는 러너(`jump` 의 `airJumps` 로 2단 점프, 미끄러지기는 collider 높이를 바꾼다)는 `games/sample/platformer`.

- **줄에 매달려 흔들리기:** 빌트인 `tether` 는 `height` 없는 2D 엔티티에도 된다 (`gravity` 뒤·이동 앞, 고정점과 `length` 는 게임이 정한다). 강체 줄(아래)보다 가볍다. 예: `games/sample/platformer` 첫 코스의 줄 구덩이 (게임 규칙 `rope` 가 고리를 잡고 놓는다).

## 강체 물리 (쌓기·구르기·튕기기)
- 직접 만든 충돌(`moveAndCollide`·`overlap`)로 안 되는 진짜 강체가 필요할 때만 기능 모듈 `rigid` 를 켠다 (Rapier 2D 결정론 빌드, 켠 게임만 WASM 2.4MB 를 싣는다). 씬에 `space` 엔티티 하나(중력)와 `body` 엔티티들을 두고 `systems` 에 `{ "use": "rigid", "with": { "hitEvent": "hit" } }`. `body` 필드는 `schema/systems-2d.md`.
- 게임 규칙은 평소처럼 엔티티 값으로: `pos`·`vel`·`body.angle`·`spin` 을 고치면 (순간 이동·밀어 주기·폭발) 물리가 그 값에서 이어 가고, 엔티티를 지우면 몸도 사라진다. 부딪힌 세기는 게임이 잰다 (`rigid` 앞에서 속도를 적어 두고 견준다, `games/sample/soft-landing` 의 `recall`·`wear`).
- 물리 세계는 통째로 State 에 들어 있다 (`space_state.snap`, base64): 되감기·저장·씬 겹치기·리플레이에서 같은 결과. 덤프에서는 긴 문자열이니 읽지 않는다. 다각형 모양·타일맵 벽은 아직 없다 (벽은 `fixed` 엔티티로). 예: `games/sample/soft-landing`.
- 이음은 `pin` 엔티티 하나: 그 자리(pos)에 겹쳐 있는 두 `body` 를 경첩으로 잇는다 (둘은 서로 부딪히지 않는다). 시소·뚜껑문 = 받침(`fixed`) + 널빤지, 줄 = 작은 원 고리(`solid: false`, `drag`)를 조금씩 겹쳐 늘어놓고 사이마다 핀. 핀이나 고리를 지우면 끊긴다.
