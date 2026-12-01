minor
- `camera.perPlayer`: 플레이어마다 카메라. n번 카메라는 `pawn.player` 가 n 인 follow 엔티티를 따라가고, speed·zoom·focus·orbit 의 변수 이름이 `players.vars` 이름이면 그 플레이어의 값을 쓴다. 2번부터의 카메라는 `state.camera.players`. 온라인에서는 기기마다 제 플레이어의 카메라로 그린다.
- 화면 글·HUD 에서 플레이어별 값 이름만 쓰면 (`{hint}`) 보는 플레이어의 값이다 (온라인이면 그 기기의 플레이어, 아니면 1번). 같은 이름이 `vars` 에도 있으면 전역 값이다.
- `seenBy(state, n)`: n번 플레이어가 보는 State (그 카메라와 값), `playerView(state, n)`: 전역 값에 그 플레이어의 값을 얹은 것. `buildFrame` 옵션 `player`.
- 시스템 옵션 `playerVars`: var·numberVar 파라미터에 `players.vars` 이름도 받고, 엔티티마다 그 `pawn.player` 의 값을 읽고 쓴다 (`varsOf(state, name, n)`). 모듈 chase·guide 가 플레이어마다 제 첫 엔티티·rig·arrow·변수로 돈다.
- 모듈 traffic: around 엔티티가 여럿이면 틱마다 돌아가며 그 둘레에 차를 세우고 (around 하나당 count 대), 모든 around 에서 leave 밖이면 지운다.
- 새 기능 모듈 `invite` (Barrage 게임 규칙에서 올림): action 을 새로 누르면 event (온라인 방 열기).
- Bayline 온라인 둘이 하기: 2번이 아무 키나 누르면 1번 자리에 나타나 기기마다 제 캐릭터를 따라가는 화면으로 따로 걷고 차를 몰며, 의뢰는 누구든 해내면 된다.
