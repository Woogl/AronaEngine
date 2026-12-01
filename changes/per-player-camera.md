minor
- `camera.perPlayer`: 플레이어마다 카메라. n번 카메라는 `pawn.player` 가 n 인 follow 엔티티를 따라가고, speed·zoom·focus·orbit 의 변수 이름이 `players.vars` 이름이면 그 플레이어의 값을 쓴다. 2번부터의 카메라는 `state.camera.players`. 온라인에서는 기기마다 제 플레이어의 카메라로 그린다.
- 화면 글·HUD 에서 플레이어별 값 이름만 쓰면 (`{hint}`) 보는 플레이어의 값이다 (온라인이면 그 기기의 플레이어, 아니면 1번). 같은 이름이 `vars` 에도 있으면 전역 값이다.
- `seenBy(state, n)`: n번 플레이어가 보는 State (그 카메라와 값), `playerView(state, n)`: 전역 값에 그 플레이어의 값을 얹은 것. `buildFrame` 옵션 `player`.
